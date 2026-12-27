import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type {
  Agency,
  ConstraintDetail,
  ConstraintInput,
  ImportRowError,
  Project,
  RoadSegment,
} from '../shared/types.js';
import { hasErrors, normalizeProjectInput, REQUIRED_CSV_FIELDS, toProject, validateProjectFields, type ProjectDraft } from '../shared/validation.js';
import { parseCsv } from './csv.js';
import { backupBeforeMigrations, runMigrations } from './migrations.js';
import { demoExcavationFor, parseSeedProjects, type SeedFiles } from './seed.js';
import { L } from '../shared/i18n.js';

export { readSeedFiles, type SeedFiles } from './seed.js';

export class ValidationError extends Error {
  constructor(
    message: string,
    public readonly fields?: Record<string, string>,
    public readonly rows?: ImportRowError[],
  ) {
    super(message);
  }
}
export class NotFoundError extends Error {}
export class ForbiddenError extends Error {}
export class ConflictError extends Error {
  constructor(
    message: string,
    public readonly fields?: Record<string, string>,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export interface OpenResult {
  db: Database.Database;
  backupPath: string | null;
  applied: number[];
}

/**
 * Opens the database: foreign_keys on every connection, a consistent backup before migrating an existing database,
 * then numbered migrations. Never reseeds or resets automatically.
 */
export async function openDatabase(dbPath: string, seed: SeedFiles): Promise<OpenResult> {
  if (dbPath !== ':memory:') mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  if (dbPath !== ':memory:') db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 3000');
  const backupPath = await backupBeforeMigrations(db, dbPath);
  const applied = runMigrations(db, seed);
  return { db, backupPath, applied };
}

const PROJECT_SELECT = `
  SELECT p.project_id, p.project_name, a.name AS agency, p.agency_id, p.work_type, p.requires_excavation, p.road_segment_id,
         p.start_date, p.end_date, p.notes
  FROM projects p JOIN agencies a ON a.agency_id = p.agency_id`;

export type Repository = ReturnType<typeof createRepository>;

export function createRepository(db: Database.Database, seed: SeedFiles) {
  const stmts = {
    listProjects: db.prepare(`${PROJECT_SELECT} ORDER BY p.project_id`),
    getProject: db.prepare(`${PROJECT_SELECT} WHERE p.project_id = ?`),
    listSegments: db.prepare('SELECT * FROM road_segments ORDER BY road_segment_id'),
    segmentExists: db.prepare('SELECT 1 FROM road_segments WHERE road_segment_id = ?'),
    listAgencies: db.prepare('SELECT agency_id, name FROM agencies ORDER BY name'),
    agencyByName: db.prepare('SELECT agency_id, name FROM agencies WHERE name = ?'),
    agencyById: db.prepare('SELECT agency_id, name FROM agencies WHERE agency_id = ?'),
    insertAgency: db.prepare('INSERT INTO agencies (name) VALUES (?)'),
    insertProject: db.prepare(
      `INSERT INTO projects (project_id, project_name, agency_id, work_type, requires_excavation, road_segment_id, start_date, end_date, notes)
       VALUES (@project_id, @project_name, @agency_id, @work_type, @requires_excavation, @road_segment_id, @start_date, @end_date, @notes)`,
    ),
    updateProject: db.prepare(
      `UPDATE projects SET project_name=@project_name, agency_id=@agency_id, work_type=@work_type,
         requires_excavation=@requires_excavation, road_segment_id=@road_segment_id, start_date=@start_date, end_date=@end_date, notes=@notes
       WHERE project_id=@project_id`,
    ),
    updateDates: db.prepare('UPDATE projects SET start_date=?, end_date=? WHERE project_id=?'),
    deleteProject: db.prepare('DELETE FROM projects WHERE project_id = ?'),
    deleteAllProjects: db.prepare('DELETE FROM projects'),
    getRevision: db.prepare(`SELECT CAST(value AS INTEGER) AS v FROM metadata WHERE key='data_revision'`),
    bumpRevision: db.prepare(`UPDATE metadata SET value = CAST(value AS INTEGER) + 1 WHERE key='data_revision'`),
    listConstraints: db.prepare('SELECT * FROM project_constraints ORDER BY project_id, constraint_id'),
    constraintsFor: db.prepare('SELECT * FROM project_constraints WHERE project_id = ? ORDER BY constraint_id'),
    getConstraint: db.prepare('SELECT * FROM project_constraints WHERE constraint_id = ?'),
    insertConstraint: db.prepare(
      `INSERT INTO project_constraints (project_id, type, date_value, depends_on_project_id, reason, source_document_id, source_excerpt, source_page, created_by)
       VALUES (@project_id, @type, @date_value, @depends_on_project_id, @reason, @source_document_id, @source_excerpt, @source_page, @created_by)`,
    ),
    deleteConstraint: db.prepare('DELETE FROM project_constraints WHERE constraint_id = ?'),
  };

  const repo = {
    db,
    transaction: <T>(fn: () => T): T => db.transaction(fn)(),

    revision: () => (stmts.getRevision.get() as { v: number }).v,
    /** Increments the data revision; called inside the same transaction as the change */
    bumpRevision: () => {
      stmts.bumpRevision.run();
    },

    listSegments: () => stmts.listSegments.all() as RoadSegment[],
    segmentExists: (id: string) => Boolean(stmts.segmentExists.get(id)),

    listAgencies: () => stmts.listAgencies.all() as Agency[],
    agencyById: (id: number) => (stmts.agencyById.get(id) as Agency | undefined) ?? null,
    agencyByName: (name: string) => (stmts.agencyByName.get(name.trim()) as Agency | undefined) ?? null,
    findOrCreateAgency(name: string): Agency {
      const existing = repo.agencyByName(name);
      if (existing) return existing;
      const info = stmts.insertAgency.run(name.trim());
      return { agency_id: Number(info.lastInsertRowid), name: name.trim() };
    },

    listProjects: () => stmts.listProjects.all() as Project[],
    getProject: (id: string) => (stmts.getProject.get(id) as Project | undefined) ?? null,

    /** Validates project fields (not permissions) and returns field errors */
    checkDraft(draft: ProjectDraft): Record<string, string> {
      const errors: Record<string, string> = { ...validateProjectFields(draft) };
      if (!errors.road_segment_id && !repo.segmentExists(draft.road_segment_id)) {
        errors.road_segment_id = L(`مقطع الطريق ${draft.road_segment_id} غير موجود.`, `Road segment ${draft.road_segment_id} not found.`);
      }
      return errors;
    },

    insertProject(p: Omit<Project, 'agency'> & { agency?: string }) {
      const { agency: _a, ...row } = p;
      stmts.insertProject.run(row);
    },
    updateProject(p: Omit<Project, 'agency'> & { agency?: string }) {
      const { agency: _a, ...row } = p;
      stmts.updateProject.run(row);
    },
    updateDates(id: string, start: string, end: string) {
      stmts.updateDates.run(start, end, id);
    },
    deleteProject(id: string) {
      const info = stmts.deleteProject.run(id);
      if (info.changes === 0) throw new NotFoundError(L(`المشروع ${id} غير موجود.`, `Project ${id} not found.`));
    },

    listConstraints: () => stmts.listConstraints.all() as ConstraintDetail[],
    constraintsFor: (projectId: string) => stmts.constraintsFor.all(projectId) as ConstraintDetail[],
    getConstraint: (id: number) => (stmts.getConstraint.get(id) as ConstraintDetail | undefined) ?? null,
    insertConstraint(
      projectId: string,
      c: ConstraintInput & { source_document_id?: string | null; source_excerpt?: string | null; source_page?: number | null },
      userId: number | null,
    ): number {
      const info = stmts.insertConstraint.run({
        project_id: projectId,
        type: c.type,
        date_value: c.type === 'earliest_start' || c.type === 'latest_finish' ? c.date_value : null,
        depends_on_project_id: c.type === 'depends_on' ? c.depends_on_project_id : null,
        reason: c.reason ?? '',
        source_document_id: c.source_document_id ?? null,
        source_excerpt: c.source_excerpt ?? null,
        source_page: c.source_page ?? null,
        created_by: userId,
      });
      return Number(info.lastInsertRowid);
    },
    deleteConstraint(id: number) {
      stmts.deleteConstraint.run(id);
    },

    /**
     * Parses CSV and validates every row. resolveAgency determines the agency of each row or rejects it
     * (the caller decides the agency policy). Writes nothing.
     */
    parseImport(
      csv: string,
      resolveAgency: (name: string) => { agency_id: number | null; error?: string; create?: string },
    ): { rows: { draft: ProjectDraft; agency: ReturnType<typeof resolveAgency> }[] } {
      const parsed = parseCsv(csv, REQUIRED_CSV_FIELDS, ['requires_excavation']);
      if (parsed.fatal) throw new ValidationError(parsed.fatal);
      if (parsed.records.length === 0) throw new ValidationError(L('لا توجد صفوف بيانات في الملف.', 'The file has no data rows.'));

      const rowErrors = new Map<number, ImportRowError>();
      const addError = (row: number, id: string | null, message: string) => {
        const entry = rowErrors.get(row) ?? { row, project_id: id, messages: [] };
        entry.messages.push(message);
        rowErrors.set(row, entry);
      };
      for (const e of parsed.rowErrors) addError(e.row, null, e.message);

      const seen = new Map<string, number>();
      const rows: { draft: ProjectDraft; agency: ReturnType<typeof resolveAgency> }[] = [];
      for (const { row, values } of parsed.records) {
        const draft = normalizeProjectInput(values);
        const errors = repo.checkDraft(draft);
        const id = draft.project_id || null;
        for (const message of Object.values(errors)) addError(row, id, message);
        let agency: ReturnType<typeof resolveAgency> = { agency_id: null };
        if (draft.agency) {
          agency = resolveAgency(draft.agency);
          if (agency.error) addError(row, id, agency.error);
        }
        if (draft.project_id) {
          const first = seen.get(draft.project_id);
          if (first !== undefined) addError(row, id, L(`المعرّف مكرر داخل الملف (ظهر أولًا في الصف ${first}).`, `Duplicate ID in the file (first seen in row ${first}).`));
          else seen.set(draft.project_id, row);
          if (repo.getProject(draft.project_id)) addError(row, id, L('المعرّف موجود مسبقًا في البيانات الحالية.', 'This ID already exists in the current data.'));
        }
        if (!hasErrors(errors)) rows.push({ draft, agency });
      }
      if (rowErrors.size > 0) {
        const list = [...rowErrors.values()].sort((a, b) => a.row - b.row);
        throw new ValidationError(L(`رُفض الملف كاملًا: ${list.length} صف فيه أخطاء. لم يُستورد أي مشروع.`, `The whole file was rejected: ${list.length} rows have errors. No project was imported.`), undefined, list);
      }
      return { rows };
    },

    /** Deletes all projects (and their constraints) and restores the original demo projects. */
    resetToDemo(): number {
      const seedRows = parseSeedProjects(seed.projectsCsv);
      return repo.transaction(() => {
        stmts.deleteAllProjects.run();
        for (const d of seedRows) {
          const agency = repo.findOrCreateAgency(d.agency);
          const p = toProject(d);
          const { agency: _a, ...row } = { ...p, agency_id: agency.agency_id, requires_excavation: demoExcavationFor(p) };
          stmts.insertProject.run(row);
        }
        repo.bumpRevision();
        return seedRows.length;
      });
    },
  };
  return repo;
}
