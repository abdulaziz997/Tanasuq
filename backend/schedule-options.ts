import { dayOf, fromDayNumber } from '../shared/dates.js';
import type { ChangeOutcome, Conflict, ProjectSummary, RoadSegment, ScheduleChange, ScheduleOptionsResult } from '../shared/types.js';
import { analyzeConflicts, daysWord, diffConflicts } from './conflict-engine.js';
import { checkSchedule, type ScenarioConstraint } from './constraints.js';
import { L } from '../shared/i18n.js';

export const DEFAULT_MAX_DELAY = 30;
export const MAX_DELAY_LIMIT = 90;

export type ChangeCore = Omit<ScheduleChange, 'scenario_id' | 'data_revision' | 'hidden_changes'>;

const involves = (c: Conflict, id: string) => c.project_ids.includes(id);
const relatedHigh = (cs: Conflict[], id: string) => cs.filter((c) => c.priority === 'high' && involves(c, id)).length;
const relatedOverlap = (cs: Conflict[], id: string) =>
  cs.filter((c) => involves(c, id) && c.overlap_days !== null).reduce((sum, c) => sum + (c.overlap_days ?? 0), 0);

/**
 * Computes the impact of rescheduling one project on all projects (not only the visible ones). Writes nothing.
 */
export function computeChange(
  projects: readonly ProjectSummary[],
  segments: readonly RoadSegment[],
  constraints: readonly ScenarioConstraint[],
  projectId: string,
  start: string,
  end: string,
  baseline?: Conflict[],
): ChangeCore {
  const current = projects.find((p) => p.project_id === projectId);
  if (!current) throw new Error(L(`المشروع ${projectId} غير موجود.`, `Project ${projectId} not found.`));
  const after = { ...current, start_date: start, end_date: end };
  const before = baseline ?? analyzeConflicts(projects, segments);
  const afterConflicts = analyzeConflicts(
    projects.map((p) => (p.project_id === projectId ? after : p)),
    segments,
  );
  const { added, removed, persisting } = diffConflicts(before, afterConflicts);
  const { violations, dependents } = checkSchedule(projects, constraints, projectId, start, end);
  const afterProjects = projects.map((p) => (p.project_id === projectId ? after : p));
  const windowExits = removed.filter((c) => c.rule === 'REWORK_RISK' && stillAsphaltThenDig(afterProjects, c));
  const highBefore = relatedHigh(before, projectId);
  // An alert leaving the 90-day window does not count as resolved: the problem remains
  const highAfter = relatedHigh(afterConflicts, projectId) + windowExits.filter((c) => involves(c, projectId)).length;
  const overlapBefore = relatedOverlap(before, projectId);
  const overlapAfter = relatedOverlap(afterConflicts, projectId);
  const { outcome, label } = classify(highBefore, highAfter, overlapBefore, overlapAfter, removed, windowExits);
  return {
    outcome,
    outcome_label: label,
    window_exits: windowExits,
    project_before: current,
    project_after: after,
    delay_days: dayOf(start) - dayOf(current.start_date),
    duration_days: dayOf(end) - dayOf(start) + 1,
    added,
    removed,
    persisting,
    coordination_after: afterConflicts.filter((c) => c.rule === 'COORDINATION' && involves(c, projectId)),
    related_high_before: highBefore,
    related_high_after: highAfter,
    related_overlap_before: overlapBefore,
    related_overlap_after: overlapAfter,
    violations,
    dependents,
    checked_constraints: constraints
      .filter((c) => c.project_id === projectId || c.depends_on_project_id === projectId)
      .map((c) => ({ project_id: c.project_id, type: c.type, date_value: c.date_value, depends_on_project_id: c.depends_on_project_id })),
  };
}

/** Does the "asphalt, then excavation" order remain between the two sides of a rework alert even though the alert disappeared? */
function stillAsphaltThenDig(projects: readonly ProjectSummary[], c: Conflict): boolean {
  const [a, b] = c.project_ids.map((id) => projects.find((p) => p.project_id === id));
  if (!a || !b || a.road_segment_id !== b.road_segment_id) return false;
  const [e, l] = dayOf(a.start_date) <= dayOf(b.start_date) ? [a, b] : [b, a];
  return e.work_type === 'asphalt' && l.requires_excavation === 'yes' && dayOf(l.start_date) > dayOf(e.end_date);
}

function classify(
  highBefore: number,
  highAfter: number,
  overlapBefore: number,
  overlapAfter: number,
  removed: Conflict[],
  windowExits: Conflict[],
): { outcome: ChangeOutcome; label: string } {
  if (windowExits.length && highAfter >= highBefore) {
    return { outcome: 'window_exit', label: L('خرج من نافذة التنبيه، ولم تُعالج مشكلة ترتيب الأعمال', 'Leaves the alert window without fixing the work order') };
  }
  if (highAfter < highBefore) {
    if (overlapBefore > 0 && overlapAfter === 0 && removed.some((c) => c.rule === 'SIMULTANEOUS')) {
      return { outcome: 'resolves', label: L('يزيل هذا التداخل الزمني', 'Removes this schedule overlap') };
    }
    return { outcome: 'resolves', label: L('يزيل التنبيه العالي المتعلق بالمشروع', 'Removes the project\'s high alert') };
  }
  if (overlapAfter > 0 && overlapAfter < overlapBefore) {
    return { outcome: 'reduces', label: L(`يقلل التداخل إلى ${daysWord(overlapAfter)}`, `Reduces the overlap to ${daysWord(overlapAfter)}`) };
  }
  return { outcome: 'none', label: L('لا يحقق تحسنًا ضمن القيود', 'No improvement within the constraints') };
}

/** Does the change make a persisting high alert worse? (More overlap days, or a shorter gap after asphalting) */
function worsensPersisting(change: ChangeCore): boolean {
  return change.persisting.some(({ before, after }) => {
    if (after.priority !== 'high') return false;
    if (after.overlap_days !== null && (before.overlap_days ?? 0) < after.overlap_days) return true;
    if (after.rule === 'REWORK_RISK' && before.gap_days !== null && after.gap_days !== null && after.gap_days < before.gap_days) return true;
    return false;
  });
}

/**
 * Deterministic alternatives: delay one project by 1 to maxDelay days while keeping its duration.
 * Excludes alternatives that violate constraints, create a new high alert or make an existing one worse.
 * Order: fewest related high alerts, then fewest overlap days, then shortest delay. Up to 3 distinct alternatives.
 */
export function findScheduleOptions(
  projects: readonly ProjectSummary[],
  segments: readonly RoadSegment[],
  constraints: readonly ScenarioConstraint[],
  projectId: string,
  maxDelay = DEFAULT_MAX_DELAY,
): { result: Omit<ScheduleOptionsResult, 'options'>; options: ChangeCore[] } {
  const current = projects.find((p) => p.project_id === projectId);
  if (!current) throw new Error(L(`المشروع ${projectId} غير موجود.`, `Project ${projectId} not found.`));
  const window = { min_delay: 1, max_delay: Math.min(Math.max(Math.trunc(maxDelay), 1), MAX_DELAY_LIMIT) };
  const before = analyzeConflicts(projects, segments);
  const baseline = { related_high: relatedHigh(before, projectId), related_overlap_days: relatedOverlap(before, projectId) };
  const base = { project_id: projectId, window, baseline };

  if (constraints.some((c) => c.project_id === projectId && c.type === 'fixed_schedule')) {
    return {
      result: { ...base, excluded: [], message: L(`موعد ${projectId} ثابت بقيد مؤكد، فلا بدائل. يلزم تعديل القيد صراحة من مستخدم مخوّل أولًا.`, `${projectId} has a confirmed fixed schedule, so there are no alternatives. An authorised user must edit the constraint first.`) },
      options: [],
    };
  }

  const s0 = dayOf(current.start_date);
  const e0 = dayOf(current.end_date);
  const excluded = { constraint: 0, newHigh: 0, noImprovement: 0, windowExit: 0 };
  const candidates: ChangeCore[] = [];
  for (let d = window.min_delay; d <= window.max_delay; d++) {
    const change = computeChange(projects, segments, constraints, projectId, fromDayNumber(s0 + d), fromDayNumber(e0 + d), before);
    if (change.violations.length > 0) {
      excluded.constraint++;
      continue;
    }
    if (change.added.some((c) => c.priority === 'high') || worsensPersisting(change)) {
      excluded.newHigh++;
      continue;
    }
    if (change.outcome === 'window_exit') {
      excluded.windowExit++;
      continue;
    }
    const improves = change.outcome === 'resolves' || change.outcome === 'reduces';
    if (!improves) {
      excluded.noImprovement++;
      continue;
    }
    candidates.push(change);
  }

  // Distinct alternatives: a different outcome (the set of alerts after the change), keeping the shortest delay for each outcome
  const byOutcome = new Map<string, ChangeCore>();
  for (const c of candidates) {
    const outcome = [
      c.related_high_after,
      c.related_overlap_after,
      [...c.removed.map((x) => x.key)].sort().join(','),
      [...c.added.map((x) => x.key)].sort().join(','),
    ].join('#');
    const prev = byOutcome.get(outcome);
    if (!prev || c.delay_days < prev.delay_days) byOutcome.set(outcome, c);
  }
  const options = [...byOutcome.values()]
    .sort(
      (a, b) =>
        a.related_high_after - b.related_high_after ||
        a.related_overlap_after - b.related_overlap_after ||
        a.delay_days - b.delay_days,
    )
    .slice(0, 3);

  const excludedList = [
    { reason: L('يخالف قيدًا مؤكدًا للمشروع أو لمشروع تابع له', 'Violates a confirmed constraint of the project or a dependent project'), count: excluded.constraint },
    { reason: L('يُنشئ تنبيهًا عاليًا جديدًا أو يزيد شدة تنبيه قائم', 'Creates a new high alert or worsens an existing one'), count: excluded.newHigh },
    { reason: L('لا يحسّن التنبيهات العالية ولا أيام التداخل', 'Does not improve high alerts or overlap days'), count: excluded.noImprovement },
    { reason: L('يُخرج الحفر من نافذة التنبيه فقط دون معالجة ترتيب السفلتة ثم الحفر', 'Only moves the excavation outside the alert window without fixing asphalt-then-dig order'), count: excluded.windowExit },
  ].filter((x) => x.count > 0);

  let message: string | null = null;
  if (baseline.related_high === 0 && baseline.related_overlap_days === 0) {
    message = L(`لا توجد تنبيهات عالية متعلقة بـ${projectId} لتحسينها.`, `There are no high alerts for ${projectId} to improve.`);
  } else if (options.length === 0) {
    message = L(`لم يُعثر على تأخير بين ${window.min_delay} و${window.max_delay} يومًا يحسّن وضع ${projectId} دون مخالفة القيود أو إنشاء تنبيه عالٍ جديد.`, `No delay between ${window.min_delay} and ${window.max_delay} days improves ${projectId} without violating constraints or creating a new high alert.`);
  }
  return { result: { ...base, excluded: excludedList, message }, options };
}
