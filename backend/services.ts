import { randomUUID } from 'node:crypto';
import type {
  AlertNote,
  AlertView,
  AuditEntry,
  Conflict,
  ConstraintDetail,
  ConstraintInput,
  ConstraintSummary,
  Project,
  ProjectSummary,
  ReviewStatus,
  ScheduleChange,
  ScheduleOptionsResult,
  VisibleProject,
} from '../shared/types.js';
import { validateDateRange, normalizeProjectInput, hasErrors, toProject, type ProjectDraft } from '../shared/validation.js';
import type { Actor } from './auth.js';
import { analyzeConflicts, findDataGaps } from './conflict-engine.js';
import { checkSchedule, currentViolations, validateConstraintInput, type ScenarioConstraint } from './constraints.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError, type Repository } from './db.js';
import { computeChange, findScheduleOptions, type ChangeCore } from './schedule-options.js';
import { L } from '../shared/i18n.js';

export const SUMMARY_FIELDS = [
  'project_id',
  'project_name',
  'agency',
  'agency_id',
  'work_type',
  'requires_excavation',
  'road_segment_id',
  'start_date',
  'end_date',
] as const;

export const isAdmin = (a: Actor) => a.role === 'admin';
/** Does the user own this agency's private data (documents, notes, detailed constraints, editing)? */
export const ownsAgency = (a: Actor, agencyId: number) => isAdmin(a) || a.agency_id === agencyId;
const alertVisible = (a: Actor, c: Conflict) => isAdmin(a) || c.projects.some((p) => p.agency_id === a.agency_id);

export function toSummary(p: Project | ProjectSummary): ProjectSummary {
  const out = {} as Record<string, unknown>;
  for (const f of SUMMARY_FIELDS) out[f] = (p as unknown as Record<string, unknown>)[f];
  return out as unknown as ProjectSummary;
}
const toConstraintSummary = (c: ConstraintDetail): ConstraintSummary => ({
  constraint_id: c.constraint_id,
  project_id: c.project_id,
  type: c.type,
  date_value: c.date_value,
  depends_on_project_id: c.depends_on_project_id,
});

export type Services = ReturnType<typeof createServices>;

export function createServices(repo: Repository) {
  const db = repo.db;
  const stmts = {
    audit: db.prepare(
      `INSERT INTO audit_log (user_id, actor_name, action, entity_type, entity_id, related_agency_ids, changes_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
    auditList: db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?'),
    reviews: db.prepare('SELECT * FROM alert_reviews'),
    reviewGet: db.prepare('SELECT * FROM alert_reviews WHERE alert_key = ?'),
    reviewInsert: db.prepare('INSERT INTO alert_reviews (alert_key, status, fingerprint, active) VALUES (?, ?, ?, 1)'),
    reviewUpdate: db.prepare(
      `UPDATE alert_reviews SET status=?, fingerprint=?, active=?, updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE alert_key=?`,
    ),
    historyInsert: db.prepare('INSERT INTO alert_review_history (alert_key, status, fingerprint, event, user_id) VALUES (?, ?, ?, ?, ?)'),
    lastHistory: db.prepare('SELECT event FROM alert_review_history WHERE alert_key = ? ORDER BY id DESC LIMIT 1'),
    notes: db.prepare(
      `SELECT n.note_id, u.display_name AS author, a.name AS agency_name, n.text, n.created_at
       FROM alert_notes n JOIN users u ON u.user_id = n.user_id LEFT JOIN agencies a ON a.agency_id = n.agency_id
       WHERE n.alert_key = ? ORDER BY n.note_id`,
    ),
    noteInsert: db.prepare('INSERT INTO alert_notes (alert_key, user_id, agency_id, text) VALUES (?, ?, ?, ?)'),
    scenarioInsert: db.prepare(
      'INSERT INTO scenarios (scenario_id, created_by, project_id, start_date, end_date, data_revision) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    scenarioGet: db.prepare('SELECT * FROM scenarios WHERE scenario_id = ?'),
    scenarioApplied: db.prepare('UPDATE scenarios SET applied = 1 WHERE scenario_id = ?'),
  };

  /* ---------------- Audit log ---------------- */
  function audit(
    actor: Actor | null,
    action: string,
    entityType: string,
    entityId: string | null,
    relatedAgencies: (number | null | undefined)[],
    changes: Record<string, { before?: unknown; after?: unknown }> = {},
  ) {
    const agencies = [...new Set(relatedAgencies.filter((x): x is number => typeof x === 'number'))];
    stmts.audit.run(actor?.user_id ?? null, actor?.display_name ?? 'النظام', action, entityType, entityId, JSON.stringify(agencies), JSON.stringify(changes));
  }

  function diffFields(before: object | null, after: object | null, fields: readonly string[]) {
    const out: Record<string, { before?: unknown; after?: unknown }> = {};
    for (const f of fields) {
      const b = before ? (before as Record<string, unknown>)[f] : undefined;
      const a = after ? (after as Record<string, unknown>)[f] : undefined;
      if (b !== a) out[f] = { before: b, after: a };
    }
    return out;
  }
  const PROJECT_AUDIT_FIELDS = ['project_name', 'agency', 'work_type', 'requires_excavation', 'road_segment_id', 'start_date', 'end_date', 'notes'] as const;

  /* ---------------- Analysis and follow-up ---------------- */
  const constraintsAll = (): ScenarioConstraint[] => repo.listConstraints().map(toConstraintSummary);
  const analyzeAll = () => analyzeConflicts(repo.listProjects(), repo.listSegments());

  /**
   * Syncs follow-up states with the current alerts: a changed basis returns the alert to review while keeping the previous decision
   * in the history, and an alert that disappeared is marked inactive and its trace is recorded.
   */
  function syncReviews(conflicts: Conflict[], actor: Actor | null = null) {
    const rows = new Map((stmts.reviews.all() as { alert_key: string; status: ReviewStatus; fingerprint: string; active: number }[]).map((r) => [r.alert_key, r]));
    const current = new Set<string>();
    repo.transaction(() => {
      for (const c of conflicts) {
        current.add(c.key);
        const row = rows.get(c.key);
        if (!row) {
          stmts.reviewInsert.run(c.key, 'new', c.fingerprint);
          continue;
        }
        if (row.active === 0) {
          stmts.reviewUpdate.run('new', c.fingerprint, 1, null, c.key);
          stmts.historyInsert.run(c.key, 'new', c.fingerprint, 'reappeared', null);
        } else if (row.fingerprint !== c.fingerprint) {
          if (row.status !== 'new') {
            stmts.historyInsert.run(c.key, row.status, row.fingerprint, 'reset', null);
          }
          stmts.reviewUpdate.run('new', c.fingerprint, 1, null, c.key);
        }
      }
      for (const [key, row] of rows) {
        if (row.active === 1 && !current.has(key)) {
          stmts.reviewUpdate.run(row.status, row.fingerprint, 0, null, key);
          stmts.historyInsert.run(key, row.status, row.fingerprint, 'resolved', null);
          const [a, b] = key.split('|');
          const agencies = [a, b].map((id) => (id ? repo.getProject(id)?.agency_id : undefined));
          audit(actor, 'alert_cleared', 'alert', key, agencies, { status: { before: row.status, after: 'لم يعد التنبيه قائمًا' } });
        }
      }
    });
  }

  function toAlertView(actor: Actor, c: Conflict): AlertView {
    const row = stmts.reviewGet.get(c.key) as { status: ReviewStatus } | undefined;
    const last = stmts.lastHistory.get(c.key) as { event: string } | undefined;
    return {
      ...c,
      review_status: row?.status ?? 'new',
      review_reset: (row?.status ?? 'new') === 'new' && last?.event === 'reset',
      notes: stmts.notes.all(c.key) as AlertNote[],
      can_change_status: isAdmin(actor),
      can_add_note: true,
    };
  }

  function afterDataChange(actor: Actor | null) {
    syncReviews(analyzeAll(), actor);
  }

  /* ---------------- Projects ---------------- */
  function requireProject(id: string): Project {
    const p = repo.getProject(id);
    if (!p) throw new NotFoundError(L(`المشروع ${id} غير موجود.`, `Project ${id} not found.`));
    return p;
  }
  function requireEditable(actor: Actor, p: Project) {
    if (!ownsAgency(actor, p.agency_id)) throw new ForbiddenError(L('لا تملك صلاحية تعديل مشروع جهة أخرى.', 'You cannot edit another agency\'s project.'));
  }

  /** Determines the project's owning agency by role. A user cannot choose another agency. */
  function resolveAgencyFor(actor: Actor, body: Record<string, unknown>, existing?: Project): number {
    const reqId = body.agency_id === undefined || body.agency_id === null || body.agency_id === '' ? null : Number(body.agency_id);
    const reqName = typeof body.agency === 'string' ? body.agency.trim() : '';
    if (!isAdmin(actor)) {
      const own = actor.agency_id!;
      if ((reqId !== null && reqId !== own) || (reqName && reqName !== actor.agency_name)) {
        throw new ForbiddenError(L('لا يمكنك إسناد المشروع إلى جهة أخرى.', 'You cannot assign the project to another agency.'));
      }
      if (existing && existing.agency_id !== own) throw new ForbiddenError(L('لا تملك صلاحية تعديل مشروع جهة أخرى.', 'You cannot edit another agency\'s project.'));
      return own;
    }
    if (reqId !== null) {
      if (!Number.isInteger(reqId) || !repo.agencyById(reqId)) throw new ValidationError(L('الجهة غير موجودة.', 'Agency not found.'), { agency: L('اختر جهة موجودة.', 'Choose an existing agency.') });
      return reqId;
    }
    if (reqName) return repo.findOrCreateAgency(reqName).agency_id;
    if (existing) return existing.agency_id;
    throw new ValidationError(L('تحقق من الحقول المعلّمة.', 'Check the highlighted fields.'), { agency: L('اسم الجهة مطلوب.', 'Agency name is required.') });
  }

  function buildDraft(body: Record<string, unknown>, agencyName: string, id?: string): ProjectDraft {
    return normalizeProjectInput({ ...body, agency: agencyName, ...(id ? { project_id: id } : {}) });
  }

  const services = {
    repo,
    audit,
    analyzeAll,
    syncReviews,
    afterDataChange,

    revision: () => repo.revision(),
    listSegments: () => repo.listSegments(),
    listAgencies: () => repo.listAgencies(),

    listProjects(actor: Actor): VisibleProject[] {
      const types = new Map<string, ConstraintSummary['type'][]>();
      for (const c of repo.listConstraints()) types.set(c.project_id, [...(types.get(c.project_id) ?? []), c.type]);
      return repo.listProjects().map((p) => {
        const own = ownsAgency(actor, p.agency_id);
        return { ...toSummary(p), ...(own ? { notes: p.notes } : {}), editable: own, constraint_types: types.get(p.project_id) ?? [] };
      });
    },

    getProjectDetails(actor: Actor, id: string) {
      const p = requireProject(id);
      const own = ownsAgency(actor, p.agency_id);
      const constraints = repo.constraintsFor(id);
      const dependents = repo
        .listConstraints()
        .filter((c) => c.type === 'depends_on' && c.depends_on_project_id === id)
        .map(toConstraintSummary);
      const all = repo.listProjects();
      const violations = currentViolations(all, constraintsAll()).filter((v) => v.project_id === id);
      return {
        project: { ...toSummary(p), ...(own ? { notes: p.notes } : {}), editable: own, constraint_types: constraints.map((c) => c.type) } as VisibleProject,
        constraints: own ? constraints : constraints.map(toConstraintSummary),
        constraints_detailed: own,
        dependents,
        violations,
      };
    },

    /**
     * The only add-project path (manual form and document): agency permission, validation, duplicate prevention, audit log and recalculation.
     * within: a related write executed inside the same insert transaction (such as marking the document draft).
     */
    createProject(actor: Actor, body: Record<string, unknown>, hooks: { within?: (project: Project) => void } = {}): Project {
      const agencyId = resolveAgencyFor(actor, body);
      const agency = repo.agencyById(agencyId)!;
      const draft = buildDraft(body, agency.name);
      const errors = repo.checkDraft(draft);
      if (hasErrors(errors)) throw new ValidationError(L('تحقق من الحقول المعلّمة.', 'Check the highlighted fields.'), errors);
      if (repo.getProject(draft.project_id)) {
        throw new ConflictError(L(`المعرّف ${draft.project_id} مستخدم لمشروع آخر.`, `ID ${draft.project_id} is used by another project.`), { project_id: L('هذا المعرّف مستخدم لمشروع آخر.', 'This ID is used by another project.') });
      }
      const project = { ...toProject(draft), agency_id: agencyId };
      repo.transaction(() => {
        repo.insertProject(project);
        repo.bumpRevision();
        audit(actor, 'project_created', 'project', project.project_id, [agencyId], diffFields(null, project, PROJECT_AUDIT_FIELDS));
        hooks.within?.({ ...project, agency: agency.name });
      });
      afterDataChange(actor);
      return repo.getProject(project.project_id)!;
    },

    updateProject(actor: Actor, id: string, body: Record<string, unknown>): Project {
      const existing = requireProject(id);
      requireEditable(actor, existing);
      const agencyId = resolveAgencyFor(actor, body, existing);
      if (agencyId !== existing.agency_id && !isAdmin(actor)) throw new ForbiddenError(L('تغيير الجهة المالكة متاح للمسؤول فقط.', 'Only an administrator can change the owning agency.'));
      const agency = repo.agencyById(agencyId)!;
      const draft = buildDraft(body, agency.name, id);
      const errors = repo.checkDraft(draft);
      if (hasErrors(errors)) throw new ValidationError(L('تحقق من الحقول المعلّمة.', 'Check the highlighted fields.'), errors);
      const updated = { ...toProject(draft), agency_id: agencyId };
      if (updated.start_date !== existing.start_date || updated.end_date !== existing.end_date) {
        const { violations } = checkSchedule(repo.listProjects(), constraintsAll(), id, updated.start_date, updated.end_date);
        if (violations.length) {
          throw new ConflictError(L('الموعد الجديد يخالف قيودًا مؤكدة. عدّل القيد صراحة أو اختر موعدًا آخر.', 'The new schedule violates confirmed constraints. Edit the constraint explicitly or choose another schedule.'), undefined, { violations });
        }
      }
      repo.transaction(() => {
        repo.updateProject(updated);
        repo.bumpRevision();
        audit(actor, 'project_updated', 'project', id, [existing.agency_id, agencyId], diffFields(existing, { ...updated, agency: agency.name }, PROJECT_AUDIT_FIELDS));
      });
      afterDataChange(actor);
      return repo.getProject(id)!;
    },

    /** Previews the impact of adding or editing a project before saving (writes nothing; only confirmed constraints block saving) */
    previewProject(actor: Actor, body: Record<string, unknown>, existingId: string | null) {
      const existing = existingId ? requireProject(existingId) : undefined;
      if (existing) requireEditable(actor, existing);
      const agencyId = resolveAgencyFor(actor, body, existing);
      const agency = repo.agencyById(agencyId) ?? { agency_id: agencyId, name: typeof body.agency === 'string' ? body.agency : '' };
      const draft = buildDraft(body, agency.name, existingId ?? undefined);
      const errors = repo.checkDraft(draft);
      if (hasErrors(errors)) throw new ValidationError(L('أكمل الحقول لعرض المعاينة.', 'Complete the fields to see the preview.'), errors);
      const project = { ...toProject(draft), agency_id: agencyId };
      const all = repo.listProjects();
      const segments = repo.listSegments();
      const before = analyzeConflicts(all, segments);
      const after = analyzeConflicts([...all.filter((p) => p.project_id !== project.project_id), project], segments);
      const beforeKeys = new Set(before.map((c) => c.key));
      const afterKeys = new Set(after.map((c) => c.key));
      const violations = existing ? checkSchedule(all, constraintsAll(), project.project_id, project.start_date, project.end_date).violations : [];
      return {
        added: after.filter((c) => !beforeKeys.has(c.key) && alertVisible(actor, c)),
        removed: before.filter((c) => !afterKeys.has(c.key) && alertVisible(actor, c)),
        violations,
      };
    },

    deleteProject(actor: Actor, id: string) {
      const existing = requireProject(id);
      requireEditable(actor, existing);
      const dependents = repo.listConstraints().filter((c) => c.depends_on_project_id === id);
      repo.transaction(() => {
        repo.deleteProject(id);
        repo.bumpRevision();
        audit(actor, 'project_deleted', 'project', id, [existing.agency_id], diffFields(existing, null, PROJECT_AUDIT_FIELDS));
        for (const c of dependents) {
          const owner = repo.getProject(c.project_id);
          audit(actor, 'constraint_removed_by_cascade', 'constraint', String(c.constraint_id), [owner?.agency_id], {
            depends_on: { before: id, after: null },
          });
        }
      });
      afterDataChange(actor);
    },

    importCsv(actor: Actor, csv: string): { imported: number } {
      const created = new Set<string>();
      const { rows } = repo.parseImport(csv, (name) => {
        const found = repo.agencyByName(name);
        if (!isAdmin(actor)) {
          if (name !== actor.agency_name) return { agency_id: null, error: L(`الصف باسم جهة أخرى (${name}). يمكنك استيراد مشاريع جهتك فقط.`, `The row belongs to another agency (${name}). You can only import your agency's projects.`) };
          return { agency_id: actor.agency_id };
        }
        if (found) return { agency_id: found.agency_id };
        created.add(name);
        return { agency_id: null, create: name };
      });
      repo.transaction(() => {
        for (const { draft, agency } of rows) {
          const agencyId = agency.agency_id ?? repo.findOrCreateAgency(agency.create ?? draft.agency).agency_id;
          repo.insertProject({ ...toProject(draft), agency_id: agencyId });
        }
        repo.bumpRevision();
        const agencies = rows.map((r) => repo.agencyByName(r.draft.agency)?.agency_id);
        audit(actor, 'projects_imported', 'project', null, agencies, {
          project_ids: { after: rows.map((r) => r.draft.project_id) },
          ...(created.size ? { new_agencies: { after: [...created] } } : {}),
        });
      });
      afterDataChange(actor);
      return { imported: rows.length };
    },

    exportProjects(actor: Actor): Project[] {
      return repo.listProjects().filter((p) => ownsAgency(actor, p.agency_id));
    },

    resetDemo(actor: Actor) {
      const n = repo.resetToDemo();
      audit(actor, 'demo_reset', 'project', null, repo.listAgencies().map((a) => a.agency_id), { projects: { after: n } });
      afterDataChange(actor);
      return n;
    },

    /* ---------------- Constraints ---------------- */
    addConstraint(actor: Actor, projectId: string, input: Partial<ConstraintInput>, source?: { document_id: string; excerpt: string | null; page: number | null }) {
      const p = requireProject(projectId);
      requireEditable(actor, p);
      const all = repo.listProjects();
      const { value, errors } = validateConstraintInput(projectId, input, all, constraintsAll());
      if (!value) throw new ValidationError(L('تحقق من بيانات القيد.', 'Check the constraint details.'), errors);
      if (value.type === 'depends_on' && repo.constraintsFor(projectId).some((c) => c.type === 'depends_on' && c.depends_on_project_id === value.depends_on_project_id)) {
        throw new ConflictError(L('هذا القيد مسجل مسبقًا.', 'This constraint already exists.'));
      }
      if (value.type !== 'depends_on' && repo.constraintsFor(projectId).some((c) => c.type === value.type)) {
        throw new ConflictError(L('للمشروع قيد من النوع نفسه. احذفه أولًا مع ذكر السبب.', 'The project already has a constraint of this type. Delete it first and give a reason.'));
      }
      let id = 0;
      repo.transaction(() => {
        id = repo.insertConstraint(
          projectId,
          { ...value, source_document_id: source?.document_id ?? null, source_excerpt: source?.excerpt ?? null, source_page: source?.page ?? null },
          actor.user_id,
        );
        repo.bumpRevision();
        audit(actor, 'constraint_confirmed', 'constraint', String(id), [p.agency_id], {
          project_id: { after: projectId },
          type: { after: value.type },
          ...(value.date_value ? { date_value: { after: value.date_value } } : {}),
          ...(value.depends_on_project_id ? { depends_on: { after: value.depends_on_project_id } } : {}),
          ...(value.reason ? { reason: { after: value.reason } } : {}),
        });
      });
      return { constraint_id: id, violations: currentViolations(repo.listProjects(), constraintsAll()).filter((v) => v.project_id === projectId) };
    },

    removeConstraint(actor: Actor, constraintId: number, reason: unknown) {
      const c = repo.getConstraint(constraintId);
      if (!c) throw new NotFoundError(L('القيد غير موجود.', 'Constraint not found.'));
      const p = requireProject(c.project_id);
      requireEditable(actor, p);
      const why = typeof reason === 'string' ? reason.trim() : '';
      if (why.length < 3) throw new ValidationError(L('اذكر سبب تعديل القيد.', 'Give a reason for changing the constraint.'), { reason: L('سبب التعديل مطلوب.', 'A reason is required.') });
      repo.transaction(() => {
        repo.deleteConstraint(constraintId);
        repo.bumpRevision();
        audit(actor, 'constraint_removed', 'constraint', String(constraintId), [p.agency_id], {
          project_id: { before: c.project_id },
          type: { before: c.type },
          reason: { after: why.slice(0, 500) },
        });
      });
    },

    constraintsSummaryFor(projectId: string): ConstraintSummary[] {
      return repo.constraintsFor(projectId).map(toConstraintSummary);
    },
    allConstraintSummaries: constraintsAll,

    /* ---------------- Alerts ---------------- */
    listAlerts(actor: Actor): AlertView[] {
      const conflicts = analyzeAll();
      syncReviews(conflicts);
      return conflicts.filter((c) => alertVisible(actor, c)).map((c) => toAlertView(actor, c));
    },

    getAlert(actor: Actor, key: string): AlertView {
      const c = analyzeAll().find((x) => x.key === key);
      if (!c) throw new NotFoundError(L('التنبيه غير موجود أو لم يعد قائمًا.', 'The alert does not exist or is no longer active.'));
      if (!alertVisible(actor, c)) throw new NotFoundError(L('التنبيه غير موجود أو لم يعد قائمًا.', 'The alert does not exist or is no longer active.'));
      return toAlertView(actor, c);
    },

    setReviewStatus(actor: Actor, key: string, status: unknown) {
      if (!isAdmin(actor)) throw new ForbiddenError(L('تغيير حالة المتابعة متاح للمسؤول فقط.', 'Only an administrator can change the follow-up status.'));
      if (status !== 'new' && status !== 'in_review' && status !== 'coordinated') throw new ValidationError(L('حالة غير معروفة.', 'Unknown status.'));
      const alert = services.getAlert(actor, key);
      const row = stmts.reviewGet.get(key) as { status: ReviewStatus } | undefined;
      repo.transaction(() => {
        stmts.reviewUpdate.run(status, alert.fingerprint, 1, actor.user_id, key);
        stmts.historyInsert.run(key, status, alert.fingerprint, 'status', actor.user_id);
        audit(actor, 'alert_status_changed', 'alert', key, alert.projects.map((p) => p.agency_id), {
          status: { before: row?.status ?? 'new', after: status },
        });
      });
      return services.getAlert(actor, key);
    },

    addAlertNote(actor: Actor, key: string, text: unknown) {
      const alert = services.getAlert(actor, key);
      const t = typeof text === 'string' ? text.trim() : '';
      if (!t) throw new ValidationError(L('اكتب نص الملاحظة.', 'Write the note text.'), { text: L('نص الملاحظة مطلوب.', 'Note text is required.') });
      if (t.length > 1000) throw new ValidationError(L('الملاحظة أطول من 1000 حرف.', 'The note is longer than 1000 characters.'), { text: L('الملاحظة أطول من 1000 حرف.', 'The note is longer than 1000 characters.') });
      repo.transaction(() => {
        stmts.noteInsert.run(key, actor.user_id, actor.agency_id, t);
        audit(actor, 'alert_note_added', 'alert', key, alert.projects.map((p) => p.agency_id), { note: { after: t } });
      });
      return services.getAlert(actor, key);
    },

    /* ---------------- Scenarios and alternatives ---------------- */
    simulate(actor: Actor, projectId: string, start: string, end: string, tempConstraints: Partial<ConstraintInput>[] = []): ScheduleChange {
      const p = requireProject(projectId);
      if (!ownsAgency(actor, p.agency_id)) throw new ForbiddenError(L('يمكنك محاكاة مشاريع جهتك فقط.', 'You can only simulate your agency\'s projects.'));
      const dateErrors = validateDateRange(start, end);
      if (hasErrors(dateErrors)) throw new ValidationError(L('تحقق من التواريخ.', 'Check the dates.'), dateErrors);
      const projects = repo.listProjects();
      const confirmed = constraintsAll();
      const temp: ScenarioConstraint[] = [];
      for (const t of tempConstraints.slice(0, 5)) {
        const { value, errors } = validateConstraintInput(projectId, t, projects, confirmed);
        if (!value) throw new ValidationError(L('قيد السيناريو غير صالح.', 'Invalid scenario constraint.'), errors);
        temp.push({ ...value, project_id: projectId });
      }
      const core = computeChange(projects, repo.listSegments(), [...confirmed, ...temp], projectId, start, end);
      return storeScenario(actor, core);
    },

    findOptions(actor: Actor, projectId: string, maxDelay: unknown): ScheduleOptionsResult {
      const p = requireProject(projectId);
      if (!ownsAgency(actor, p.agency_id)) throw new ForbiddenError(L('يمكنك طلب بدائل لمشاريع جهتك فقط.', 'You can only request alternatives for your agency\'s projects.'));
      const n = maxDelay === undefined || maxDelay === null || maxDelay === '' ? 30 : Number(maxDelay);
      if (!Number.isInteger(n) || n < 1 || n > 90) throw new ValidationError(L('نافذة التأخير بين 1 و90 يومًا.', 'The delay window must be 1–90 days.'), { max_delay: L('أدخل عددًا صحيحًا من 1 إلى 90.', 'Enter a whole number from 1 to 90.') });
      const { result, options } = findScheduleOptions(repo.listProjects(), repo.listSegments(), constraintsAll(), projectId, n);
      return { ...result, options: options.map((o) => storeScenario(actor, o)) };
    },

    /** The same alternatives without saving scenarios: read-only (used by the coordination assistant) */
    previewOptions(actor: Actor, projectId: string, maxDelay = 30): ScheduleOptionsResult {
      const p = requireProject(projectId);
      if (!ownsAgency(actor, p.agency_id)) throw new ForbiddenError(L('يمكنك طلب بدائل لمشاريع جهتك فقط.', 'You can only request alternatives for your agency\'s projects.'));
      const n = Number.isInteger(maxDelay) && maxDelay >= 1 && maxDelay <= 90 ? maxDelay : 30;
      const { result, options } = findScheduleOptions(repo.listProjects(), repo.listSegments(), constraintsAll(), projectId, n);
      return { ...result, options: options.map((o) => shapeChange(actor, o, '')) };
    },

    applyScenario(actor: Actor, scenarioId: string): { project: Project; data_revision: number } {
      const sc = stmts.scenarioGet.get(scenarioId) as
        | { scenario_id: string; created_by: number; project_id: string; start_date: string; end_date: string; data_revision: number; applied: number }
        | undefined;
      if (!sc || (sc.created_by !== actor.user_id && !isAdmin(actor))) throw new NotFoundError(L('السيناريو غير موجود.', 'Scenario not found.'));
      if (sc.applied) throw new ConflictError(L('طُبّق هذا السيناريو مسبقًا.', 'This scenario was already applied.'));
      const p = requireProject(sc.project_id);
      requireEditable(actor, p);
      let revision = 0;
      repo.transaction(() => {
        if (repo.revision() !== sc.data_revision) {
          throw new ConflictError(L('تغيّرت المشاريع أو القيود منذ هذه المحاكاة. أعد الحساب ثم احفظ.', 'Projects or constraints changed since this simulation. Recalculate, then save.'), undefined, { stale: true });
        }
        const { violations } = checkSchedule(repo.listProjects(), constraintsAll(), sc.project_id, sc.start_date, sc.end_date);
        if (violations.length) throw new ConflictError(L('الموعد يخالف قيودًا مؤكدة.', 'The schedule violates confirmed constraints.'), undefined, { violations });
        repo.updateDates(sc.project_id, sc.start_date, sc.end_date);
        repo.bumpRevision();
        stmts.scenarioApplied.run(scenarioId);
        audit(actor, 'schedule_applied', 'project', sc.project_id, [p.agency_id], {
          start_date: { before: p.start_date, after: sc.start_date },
          end_date: { before: p.end_date, after: sc.end_date },
          scenario_id: { after: scenarioId },
        });
        revision = repo.revision();
      });
      afterDataChange(actor);
      return { project: repo.getProject(sc.project_id)!, data_revision: revision };
    },

    /** Cases within the user's scope that need "requires excavation" to be completed */
    listDataGaps(actor: Actor) {
      const projects = repo.listProjects();
      const byId = new Map(projects.map((p) => [p.project_id, p]));
      return findDataGaps(projects).filter((g) => isAdmin(actor) || g.project_ids.some((id) => byId.get(id)?.agency_id === actor.agency_id));
    },

    /** Project page: alerts, log and documents, according to permissions */
    projectActivity(actor: Actor, id: string) {
      const p = requireProject(id);
      const own = ownsAgency(actor, p.agency_id);
      const alerts = services.listAlerts(actor).filter((a) => a.project_ids.includes(id));
      const audit = own ? services.listAudit(actor, 1000).filter((r) => r.entity_id === id).slice(0, 30) : [];
      const documents = own
        ? (db
            .prepare(
              `SELECT doc.document_id, doc.filename, doc.page_count, doc.created_at FROM drafts d
               JOIN documents doc ON doc.document_id = d.document_id WHERE d.committed_project_id = ? ORDER BY doc.created_at DESC`,
            )
            .all(id) as { document_id: string; filename: string; page_count: number; created_at: string }[])
        : null;
      const gaps = services.listDataGaps(actor).filter((g) => g.project_ids.includes(id));
      return { alerts, audit: own ? audit : null, documents, gaps };
    },

    /* ---------------- Audit log, reports and dashboard ---------------- */
    listAudit(actor: Actor, limit = 100): AuditEntry[] {
      const rows = stmts.auditList.all(isAdmin(actor) && !actor.demo ? limit : 1000) as {
        id: number;
        at: string;
        actor_name: string | null;
        action: string;
        entity_type: string;
        entity_id: string | null;
        related_agency_ids: string;
        changes_json: string;
      }[];
      const out: AuditEntry[] = [];
      for (const r of rows) {
        const related = JSON.parse(r.related_agency_ids) as number[];
        if (!isAdmin(actor) && !related.includes(actor.agency_id!)) continue;
        // Demo visitors do not see account activity or other users' file names
        if (actor.demo && ['user', 'document', 'draft'].includes(r.entity_type)) continue;
        out.push({ id: r.id, at: r.at, actor_name: r.actor_name, action: r.action, entity_type: r.entity_type, entity_id: r.entity_id, changes: JSON.parse(r.changes_json) });
        if (out.length >= limit) break;
      }
      return out;
    },

    dashboard(actor: Actor) {
      const alerts = services.listAlerts(actor);
      const projects = repo.listProjects().filter((p) => isAdmin(actor) || p.agency_id === actor.agency_id);
      const ownIds = new Set(projects.map((p) => p.project_id));
      const affected = new Set<string>();
      for (const a of alerts) for (const id of a.project_ids) if (ownIds.has(id)) affected.add(id);
      return {
        scope: isAdmin(actor) ? ('all' as const) : ('agency' as const),
        projects: projects.length,
        high_alerts: alerts.filter((a) => a.priority === 'high').length,
        coordination: alerts.filter((a) => a.rule === 'COORDINATION').length,
        affected_projects: affected.size,
        review_queue: alerts
          .filter((a) => a.review_status !== 'coordinated')
          .sort((a, b) => (a.priority === b.priority ? 0 : a.priority === 'high' ? -1 : 1))
          .slice(0, 5),
        recent: services.listAudit(actor, 6),
        data_gaps: services.listDataGaps(actor).length,
        violations: currentViolations(repo.listProjects(), constraintsAll()).filter((v) => {
          const p = repo.getProject(v.project_id);
          return p ? ownsAgency(actor, p.agency_id) : false;
        }),
      };
    },

    report(actor: Actor, key: string) {
      const alert = services.getAlert(actor, key);
      const projects = alert.projects.map((cp) => {
        const p = requireProject(cp.project_id);
        const own = ownsAgency(actor, p.agency_id);
        const constraints = repo.constraintsFor(p.project_id);
        return {
          project: { ...toSummary(p), ...(own ? { notes: p.notes } : {}) },
          constraints: own ? constraints : constraints.map(toConstraintSummary),
          constraints_detailed: own,
        };
      });
      const history = (
        db.prepare('SELECT status, event, at FROM alert_review_history WHERE alert_key = ? ORDER BY id').all(key) as { status: string; event: string; at: string }[]
      ).slice(-10);
      const scenarios = (
        db
          .prepare(
            `SELECT s.scenario_id, s.project_id, s.start_date, s.end_date, s.created_at FROM scenarios s
             WHERE s.applied = 1 AND s.project_id IN (?, ?) ORDER BY s.created_at DESC LIMIT 5`,
          )
          .all(alert.project_ids[0], alert.project_ids[1]) as { scenario_id: string; project_id: string; start_date: string; end_date: string; created_at: string }[]
      ).filter((s) => {
        const p = repo.getProject(s.project_id);
        return p ? ownsAgency(actor, p.agency_id) : false;
      });
      return { alert, projects, history, applied_scenarios: scenarios, generated_at: new Date().toISOString(), generated_by: actor.display_name };
    },
  };

  /** Stores the scenario with the data revision and filters what is shown to the user */
  function storeScenario(actor: Actor, core: ChangeCore): ScheduleChange {
    const id = `SC-${randomUUID().slice(0, 8).toUpperCase()}`;
    stmts.scenarioInsert.run(id, actor.user_id, core.project_after.project_id, core.project_after.start_date, core.project_after.end_date, repo.revision());
    return shapeChange(actor, core, id);
  }

  /** Applies view permissions to the change result (hides other agencies' details) */
  function shapeChange(actor: Actor, core: ChangeCore, id: string): ScheduleChange {
    const revision = repo.revision();
    const visible = (c: Conflict) => alertVisible(actor, c);
    const persisting = core.persisting.filter((p) => visible(p.after));
    const hidden =
      core.added.filter((c) => !visible(c)).length +
      core.removed.filter((c) => !visible(c)).length +
      core.persisting.filter((p) => !visible(p.after) && p.details_changed).length;
    return {
      ...core,
      scenario_id: id,
      data_revision: revision,
      added: core.added.filter(visible),
      removed: core.removed.filter(visible),
      persisting,
      hidden_changes: hidden,
      violations: core.violations.filter((v) => {
        const p = repo.getProject(v.project_id);
        return p ? ownsAgency(actor, p.agency_id) || v.project_id === core.project_after.project_id : false;
      }),
      dependents: core.dependents.map((d) => {
        const p = repo.getProject(d.project_id);
        return p && ownsAgency(actor, p.agency_id) ? d : { ...d, message: d.ok ? L('مشروع تابع لجهة أخرى: الترتيب محفوظ.', 'Another agency\'s project: the order is kept.') : L('مشروع تابع لجهة أخرى: هذا الموعد يكسر ترتيبه.', 'Another agency\'s project: this schedule breaks its order.') };
      }),
    };
  }

  return services;
}
