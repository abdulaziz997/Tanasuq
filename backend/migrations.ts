import type Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_FIELDS_V1 } from './seed.js';
import type { SeedFiles } from './seed.js';
import { DEMO_EXCAVATION, DEMO_RENAMES, parseSeedProjects, parseSeedSegments } from './seed.js';

export interface Migration {
  version: number;
  name: string;
  up: (db: Database.Database, seed: SeedFiles) => void;
}

/**
 * Numbered migrations. Each runs inside a transaction and sets PRAGMA user_version,
 * so a restart skips what was applied and loses no data. Seeding happens only in a new database (version 1).
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'المخطط الأولي وزراعة بيانات العرض',
    up(db, seed) {
      db.exec(`
        CREATE TABLE road_segments (
          road_segment_id TEXT PRIMARY KEY,
          segment_name    TEXT NOT NULL,
          start_lat REAL NOT NULL, start_lon REAL NOT NULL,
          end_lat   REAL NOT NULL, end_lon   REAL NOT NULL
        );
        CREATE TABLE projects (
          project_id      TEXT PRIMARY KEY,
          project_name    TEXT NOT NULL,
          agency          TEXT NOT NULL,
          work_type       TEXT NOT NULL CHECK (work_type IN ('asphalt','water','sewer','electricity','telecom','lighting')),
          road_segment_id TEXT NOT NULL REFERENCES road_segments(road_segment_id),
          start_date      TEXT NOT NULL,
          end_date        TEXT NOT NULL,
          notes           TEXT NOT NULL DEFAULT '',
          CHECK (end_date >= start_date)
        );
        CREATE INDEX idx_projects_segment ON projects(road_segment_id);
      `);
      const insertSegment = db.prepare(
        `INSERT INTO road_segments VALUES (@road_segment_id, @segment_name, @start_lat, @start_lon, @end_lat, @end_lon)`,
      );
      for (const s of parseSeedSegments(seed.segmentsCsv)) insertSegment.run(s);
      const insertProject = db.prepare(
        `INSERT INTO projects (${PROJECT_FIELDS_V1.join(',')}) VALUES (${PROJECT_FIELDS_V1.map((f) => '@' + f).join(',')})`,
      );
      for (const p of parseSeedProjects(seed.projectsCsv)) insertProject.run(p);
    },
  },
  {
    version: 2,
    name: 'الجهات والحسابات والجلسات والقيود والمستندات والمتابعة والسجل',
    up(db) {
      db.exec(`
        CREATE TABLE agencies (
          agency_id  INTEGER PRIMARY KEY,
          name       TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        INSERT INTO agencies (name) SELECT DISTINCT agency FROM projects ORDER BY agency;

        CREATE TABLE projects_v2 (
          project_id      TEXT PRIMARY KEY,
          project_name    TEXT NOT NULL,
          agency_id       INTEGER NOT NULL REFERENCES agencies(agency_id),
          work_type       TEXT NOT NULL CHECK (work_type IN ('asphalt','water','sewer','electricity','telecom','lighting')),
          road_segment_id TEXT NOT NULL REFERENCES road_segments(road_segment_id),
          start_date      TEXT NOT NULL,
          end_date        TEXT NOT NULL,
          notes           TEXT NOT NULL DEFAULT '',
          CHECK (end_date >= start_date)
        );
        INSERT INTO projects_v2
          SELECT p.project_id, p.project_name, a.agency_id, p.work_type, p.road_segment_id, p.start_date, p.end_date, p.notes
          FROM projects p JOIN agencies a ON a.name = p.agency;
        DROP TABLE projects;
        ALTER TABLE projects_v2 RENAME TO projects;
        CREATE INDEX idx_projects_segment ON projects(road_segment_id);
        CREATE INDEX idx_projects_agency ON projects(agency_id);

        CREATE TABLE users (
          user_id         INTEGER PRIMARY KEY,
          username        TEXT NOT NULL UNIQUE COLLATE NOCASE,
          display_name    TEXT NOT NULL,
          password_hash   TEXT NOT NULL,
          role            TEXT NOT NULL CHECK (role IN ('admin','user')),
          agency_id       INTEGER REFERENCES agencies(agency_id),
          active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
          session_epoch   INTEGER NOT NULL DEFAULT 0,
          created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          CHECK (role = 'admin' OR agency_id IS NOT NULL)
        );

        CREATE TABLE sessions (
          sid     TEXT PRIMARY KEY,
          sess    TEXT NOT NULL,
          expires INTEGER NOT NULL
        );
        CREATE INDEX idx_sessions_expires ON sessions(expires);

        CREATE TABLE project_constraints (
          constraint_id         INTEGER PRIMARY KEY,
          project_id            TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
          type                  TEXT NOT NULL CHECK (type IN ('fixed_schedule','earliest_start','latest_finish','depends_on')),
          date_value            TEXT,
          depends_on_project_id TEXT REFERENCES projects(project_id) ON DELETE CASCADE,
          reason                TEXT NOT NULL DEFAULT '',
          source_document_id    TEXT,
          source_excerpt        TEXT,
          source_page           INTEGER,
          created_by            INTEGER REFERENCES users(user_id),
          created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          CHECK ((type = 'depends_on') = (depends_on_project_id IS NOT NULL)),
          CHECK ((type IN ('earliest_start','latest_finish')) = (date_value IS NOT NULL))
        );
        CREATE INDEX idx_constraints_project ON project_constraints(project_id);

        CREATE TABLE documents (
          document_id  TEXT PRIMARY KEY,
          agency_id    INTEGER REFERENCES agencies(agency_id),
          uploaded_by  INTEGER NOT NULL REFERENCES users(user_id),
          filename     TEXT NOT NULL,
          mime         TEXT NOT NULL,
          size_bytes   INTEGER NOT NULL,
          page_count   INTEGER NOT NULL,
          char_count   INTEGER NOT NULL,
          stored_name  TEXT NOT NULL,
          created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        CREATE TABLE drafts (
          draft_id             TEXT PRIMARY KEY,
          document_id          TEXT NOT NULL REFERENCES documents(document_id),
          agency_id            INTEGER REFERENCES agencies(agency_id),
          created_by           INTEGER NOT NULL REFERENCES users(user_id),
          status               TEXT NOT NULL CHECK (status IN ('draft','committed','discarded')),
          extraction_json      TEXT NOT NULL,
          edited_json          TEXT,
          committed_project_id TEXT,
          created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        CREATE TABLE alert_reviews (
          alert_key   TEXT PRIMARY KEY,
          status      TEXT NOT NULL CHECK (status IN ('new','in_review','coordinated')),
          fingerprint TEXT NOT NULL,
          active      INTEGER NOT NULL DEFAULT 1,
          updated_by  INTEGER REFERENCES users(user_id),
          updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        CREATE TABLE alert_review_history (
          id          INTEGER PRIMARY KEY,
          alert_key   TEXT NOT NULL,
          status      TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          event       TEXT NOT NULL,
          user_id     INTEGER REFERENCES users(user_id),
          at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        CREATE TABLE alert_notes (
          note_id    INTEGER PRIMARY KEY,
          alert_key  TEXT NOT NULL,
          user_id    INTEGER NOT NULL REFERENCES users(user_id),
          agency_id  INTEGER REFERENCES agencies(agency_id),
          text       TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        CREATE INDEX idx_alert_notes_key ON alert_notes(alert_key);

        CREATE TABLE audit_log (
          id                 INTEGER PRIMARY KEY,
          at                 TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          user_id            INTEGER REFERENCES users(user_id),
          actor_name         TEXT,
          action             TEXT NOT NULL,
          entity_type        TEXT NOT NULL,
          entity_id          TEXT,
          related_agency_ids TEXT NOT NULL DEFAULT '[]',
          changes_json       TEXT NOT NULL DEFAULT '{}'
        );

        CREATE TABLE scenarios (
          scenario_id   TEXT PRIMARY KEY,
          created_by    INTEGER NOT NULL REFERENCES users(user_id),
          project_id    TEXT NOT NULL,
          start_date    TEXT NOT NULL,
          end_date      TEXT NOT NULL,
          data_revision INTEGER NOT NULL,
          applied       INTEGER NOT NULL DEFAULT 0,
          created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        CREATE TABLE conversations (
          conversation_id TEXT PRIMARY KEY,
          user_id         INTEGER NOT NULL REFERENCES users(user_id),
          messages_json   TEXT NOT NULL DEFAULT '[]',
          created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );

        CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO metadata (key, value) VALUES ('data_revision', '1');
      `);
      const problems = db.pragma('foreign_key_check') as unknown[];
      if (problems.length) throw new Error('فشل التحقق من المفاتيح الأجنبية بعد الترحيل.');
    },
  },
  {
    version: 3,
    name: 'حقل «يتطلب حفرًا» منفصل عن نوع المشروع',
    up(db) {
      db.exec(`ALTER TABLE projects ADD COLUMN requires_excavation TEXT NOT NULL DEFAULT 'unknown'
        CHECK (requires_excavation IN ('yes','no','unknown'))`);
      // Known demo projects only, and only if they match the original data; all others stay "not specified"
      const set = db.prepare(`UPDATE projects SET requires_excavation = ? WHERE project_id = ? AND project_name = ? AND work_type = ?`);
      for (const [id, d] of Object.entries(DEMO_EXCAVATION)) {
        set.run(d.value, id, d.project_name, d.work_type);
        if (d.legacy_name) set.run(d.value, id, d.legacy_name, d.work_type);
      }
    },
  },
  {
    version: 4,
    name: 'أسماء طبيعية لبيانات العرض دون لاحقة «تجريبي»',
    up(db) {
      // Exact match only: any name the user edited stays as is
      const agency = db.prepare(`UPDATE agencies SET name = @to WHERE name = @from AND NOT EXISTS (SELECT 1 FROM agencies WHERE name = @to)`);
      for (const [from, to] of DEMO_RENAMES.agencies) agency.run({ from, to });
      const segment = db.prepare(`UPDATE road_segments SET segment_name = ? WHERE road_segment_id = ? AND segment_name = ?`);
      for (const [id, from, to] of DEMO_RENAMES.segments) segment.run(to, id, from);
      const project = db.prepare(`UPDATE projects SET project_name = ? WHERE project_id = ? AND project_name = ?`);
      for (const [id, from, to] of DEMO_RENAMES.projects) project.run(to, id, from);
      const user = db.prepare(`UPDATE users SET display_name = ? WHERE username = ? AND display_name = ?`);
      for (const [username, from, to] of DEMO_RENAMES.users) user.run(to, username, from);
    },
  },
];

export const LATEST_VERSION = MIGRATIONS.at(-1)!.version;

/**
 * Takes a consistent copy via the SQLite backup API before migrating an existing database.
 * Returns the backup path, or null for new or in-memory databases.
 */
export async function backupBeforeMigrations(db: Database.Database, dbPath: string): Promise<string | null> {
  const version = db.pragma('user_version', { simple: true }) as number;
  if (dbPath === ':memory:' || version === 0 || version >= LATEST_VERSION) return null;
  const dir = path.join(path.dirname(dbPath), 'backups');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(dir, `${path.basename(dbPath, '.db')}-v${version}-${stamp}.db`);
  await db.backup(target);
  return target;
}

export function runMigrations(db: Database.Database, seed: SeedFiles, upTo = LATEST_VERSION): number[] {
  const applied: number[] = [];
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current > LATEST_VERSION) throw new Error(`إصدار قاعدة البيانات ${current} أحدث من هذا التطبيق.`);
  for (const m of MIGRATIONS) {
    if (m.version <= current || m.version > upTo) continue;
    db.transaction(() => {
      m.up(db, seed);
      db.pragma(`user_version = ${m.version}`);
    })();
    applied.push(m.version);
  }
  return applied;
}
