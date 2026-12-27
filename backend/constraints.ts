import { dayOf, fromDayNumber, toDayNumber } from '../shared/dates.js';
import {
  CONSTRAINT_TYPES,
  type ConstraintInput,
  type ConstraintSummary,
  type ConstraintViolation,
  type DependentCheck,
  type ProjectSummary,
} from '../shared/types.js';
import { L } from '../shared/i18n.js';

/** قيد مؤقت للسيناريو: يُستخدم في المحاكاة بعد التحقق ولا يُحفظ */
export type ScenarioConstraint = Omit<ConstraintSummary, 'constraint_id'> & { constraint_id?: number };

/**
 * يفحص موعدًا مقترحًا لمشروع مقابل قيوده المؤكدة وقيود المشاريع التابعة له.
 * current هو الموعد المخزن حاليًا (لقيد الموعد الثابت).
 */
export function checkSchedule(
  projects: readonly ProjectSummary[],
  constraints: readonly ScenarioConstraint[],
  projectId: string,
  start: string,
  end: string,
): { violations: ConstraintViolation[]; dependents: DependentCheck[] } {
  const byId = new Map(projects.map((p) => [p.project_id, p]));
  const current = byId.get(projectId);
  const s = dayOf(start);
  const e = dayOf(end);
  const violations: ConstraintViolation[] = [];

  for (const c of constraints) {
    if (c.project_id !== projectId) continue;
    switch (c.type) {
      case 'fixed_schedule':
        if (current && (current.start_date !== start || current.end_date !== end)) {
          violations.push({
            project_id: projectId,
            type: c.type,
            message: L(`موعد ${projectId} ثابت (${current.start_date} إلى ${current.end_date}) ولا يُغيَّر إلا بتعديل القيد صراحة.`, `${projectId} has a fixed schedule (${current.start_date} to ${current.end_date}); it changes only by editing the constraint explicitly.`),
          });
        }
        break;
      case 'earliest_start':
        if (c.date_value && s < dayOf(c.date_value)) {
          violations.push({ project_id: projectId, type: c.type, message: L(`${projectId} لا يبدأ قبل ${c.date_value}.`, `${projectId} cannot start before ${c.date_value}.`) });
        }
        break;
      case 'latest_finish':
        if (c.date_value && e > dayOf(c.date_value)) {
          violations.push({ project_id: projectId, type: c.type, message: L(`${projectId} يجب أن ينتهي في ${c.date_value} أو قبله.`, `${projectId} must finish on or before ${c.date_value}.`) });
        }
        break;
      case 'depends_on': {
        const pred = c.depends_on_project_id ? byId.get(c.depends_on_project_id) : undefined;
        if (pred && s < dayOf(pred.end_date) + 1) {
          violations.push({
            project_id: projectId,
            type: c.type,
            message: L(`${projectId} يبدأ بعد انتهاء ${pred.project_id} (${pred.end_date})، أي من ${fromDayNumber(dayOf(pred.end_date) + 1)} أو بعده.`, `${projectId} starts after ${pred.project_id} ends (${pred.end_date}), i.e. on or after ${fromDayNumber(dayOf(pred.end_date) + 1)}.`),
          });
        }
        break;
      }
    }
  }

  const dependents: DependentCheck[] = [];
  for (const c of constraints) {
    if (c.type !== 'depends_on' || c.depends_on_project_id !== projectId) continue;
    const dep = byId.get(c.project_id);
    if (!dep) continue;
    const ok = dayOf(dep.start_date) >= e + 1;
    const message = ok
      ? L(`${dep.project_id} يبدأ ${dep.start_date} بعد انتهاء ${projectId} الجديد (${end}).`, `${dep.project_id} starts ${dep.start_date}, after the new end of ${projectId} (${end}).`)
      : L(`${dep.project_id} يبدأ ${dep.start_date} ويجب أن يبدأ بعد انتهاء ${projectId} (${end}).`, `${dep.project_id} starts ${dep.start_date} but must start after ${projectId} ends (${end}).`);
    dependents.push({ project_id: dep.project_id, ok, message });
    if (!ok) violations.push({ project_id: dep.project_id, type: 'depends_on', message });
  }
  return { violations, dependents };
}

/** كل مخالفات القيود في الجدول الحالي (لعرض تعارض القيود نفسها) */
export function currentViolations(projects: readonly ProjectSummary[], constraints: readonly ScenarioConstraint[]): ConstraintViolation[] {
  const out: ConstraintViolation[] = [];
  const ids = new Set(constraints.map((c) => c.project_id));
  for (const p of projects) {
    if (!ids.has(p.project_id)) continue;
    const own = constraints.filter((c) => c.project_id === p.project_id);
    out.push(...checkSchedule(projects, own, p.project_id, p.start_date, p.end_date).violations);
  }
  // قيود متناقضة: لا يبدأ قبل X مع ينتهي قبل Y بحيث لا تتسع المدة
  for (const p of projects) {
    const earliest = constraints.find((c) => c.project_id === p.project_id && c.type === 'earliest_start')?.date_value;
    const latest = constraints.find((c) => c.project_id === p.project_id && c.type === 'latest_finish')?.date_value;
    if (earliest && latest) {
      const duration = dayOf(p.end_date) - dayOf(p.start_date);
      if (dayOf(earliest) + duration > dayOf(latest)) {
        out.push({
          project_id: p.project_id,
          type: 'latest_finish',
          message: L(`قيود ${p.project_id} متناقضة: البدء من ${earliest} بمدته الحالية لا ينتهي قبل ${latest}.`, `${p.project_id} constraints conflict: starting on ${earliest} with its current duration cannot finish before ${latest}.`),
        });
      }
    }
  }
  return out;
}

/** يتحقق من قيد جديد: النوع والتاريخ ووجود المشروع السابق وعدم الإحالة للنفس أو الدورات. */
export function validateConstraintInput(
  projectId: string,
  input: Partial<ConstraintInput>,
  projects: readonly ProjectSummary[],
  existing: readonly ScenarioConstraint[],
): { value?: ConstraintInput; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const type = input.type;
  if (!type || !(CONSTRAINT_TYPES as readonly string[]).includes(type)) {
    errors.type = L('نوع القيد غير معروف.', 'Unknown constraint type.');
    return { errors };
  }
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 500) : '';
  let date_value: string | null = null;
  let depends_on_project_id: string | null = null;

  if (type === 'earliest_start' || type === 'latest_finish') {
    date_value = typeof input.date_value === 'string' ? input.date_value.trim() : '';
    if (toDayNumber(date_value) === null) errors.date_value = L('التاريخ غير صالح. استخدم YYYY-MM-DD بتاريخ موجود فعلًا.', 'Invalid date. Use a real date in YYYY-MM-DD.');
  }
  if (type === 'depends_on') {
    depends_on_project_id = typeof input.depends_on_project_id === 'string' ? input.depends_on_project_id.trim() : '';
    if (!depends_on_project_id) errors.depends_on_project_id = L('اختر المشروع السابق.', 'Choose the preceding project.');
    else if (depends_on_project_id === projectId) errors.depends_on_project_id = L('لا يمكن أن يعتمد المشروع على نفسه.', 'A project cannot depend on itself.');
    else if (!projects.some((p) => p.project_id === depends_on_project_id))
      errors.depends_on_project_id = L(`المشروع ${depends_on_project_id} غير موجود.`, `Project ${depends_on_project_id} not found.`);
    else if (createsCycle(projectId, depends_on_project_id, existing))
      errors.depends_on_project_id = L('هذا الربط يُنشئ دورة اعتماد بين المشاريع.', 'This link creates a dependency cycle between projects.');
  }
  if (Object.keys(errors).length) return { errors };
  return { value: { type, date_value, depends_on_project_id, reason }, errors };
}

/** هل يصل predecessor إلى projectId عبر depends_on الحالية؟ (إن كان كذلك فالإضافة تُنشئ دورة) */
function createsCycle(projectId: string, predecessor: string, existing: readonly ScenarioConstraint[]): boolean {
  const edges = new Map<string, string[]>();
  for (const c of existing) {
    if (c.type !== 'depends_on' || !c.depends_on_project_id) continue;
    const list = edges.get(c.project_id) ?? [];
    list.push(c.depends_on_project_id);
    edges.set(c.project_id, list);
  }
  const stack = [predecessor];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === projectId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    stack.push(...(edges.get(cur) ?? []));
  }
  return false;
}
