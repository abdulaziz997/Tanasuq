import { dayOf, fromDayNumber } from '../shared/dates.js';
import { currentLang, daysText, L } from '../shared/i18n.js';
import {
  RULE_LABELS,
  RULE_ORDER,
  RULE_PRIORITY,
  WORK_TYPE_LABELS,
  type Conflict,
  type ConflictProject,
  type DataGap,
  type PersistingConflict,
  type ProjectSummary,
  type RoadSegment,
  type RuleCode,
} from '../shared/types.js';

/**
 * Experimental engine constants. Not official municipal requirements.
 */
export const ENGINE_SETTINGS = {
  /** Maximum gap (days) between the end of asphalting and the start of later excavation that triggers a rework alert */
  reworkWindowDays: 90,
  /** Maximum gap (days) between excavation works of two different agencies that suggests coordination */
  coordinationWindowDays: 30,
} as const;

interface Span {
  project: ProjectSummary;
  start: number;
  end: number;
}

/** Excavation rules use the confirmed field only; "not specified" is treated neither as excavation nor as no excavation */
const isDig = (p: ProjectSummary) => p.requires_excavation === 'yes';
const maybeDig = (p: ProjectSummary) => p.requires_excavation !== 'no';

function brief(p: ProjectSummary): ConflictProject {
  return {
    project_id: p.project_id,
    project_name: p.project_name,
    agency: p.agency,
    agency_id: p.agency_id,
    work_type: p.work_type,
    requires_excavation: p.requires_excavation,
    start_date: p.start_date,
    end_date: p.end_date,
  };
}

function label(p: ProjectSummary): string {
  return `${p.project_id} (${WORK_TYPE_LABELS[p.work_type]} — ${p.agency})`;
}

/** Work type names with the Arabic definite article, for titles */
const DEFINITE: Record<ProjectSummary['work_type'], string> = {
  asphalt: 'السفلتة',
  water: 'المياه',
  sewer: 'الصرف الصحي',
  electricity: 'الكهرباء',
  telecom: 'الاتصالات',
  lighting: 'الإنارة',
};

/** Day count worded in the current request language */
export function daysWord(n: number): string {
  return daysText(n);
}

/** English work type names for titles (lowercase within a sentence) */
const EN_TYPE: Record<ProjectSummary['work_type'], string> = {
  asphalt: 'asphalt',
  water: 'water',
  sewer: 'sewer',
  electricity: 'electricity',
  telecom: 'telecom',
  lighting: 'lighting',
};
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** English text of the same alert: only the wording differs; the rule and numbers come from the same match */
function describeEn(m: Match): { title: string; summary: string; explanation: string; suggestion: string } {
  const e = m.earlier.project;
  const l = m.later.project;
  if (m.rule === 'SIMULTANEOUS' && m.overlap) {
    const from = fromDayNumber(m.overlap.start);
    const to = fromDayNumber(m.overlap.end);
    const d = daysText(m.overlap.days, 'en');
    return {
      title: e.work_type === l.work_type ? `Overlapping ${EN_TYPE[e.work_type]} works for ${d}` : `${cap(EN_TYPE[e.work_type])} and ${EN_TYPE[l.work_type]} overlap for ${d}`,
      summary: `Projects ${e.project_id} and ${l.project_id} work on the same segment at the same time from ${from} to ${to}.`,
      explanation:
        `Both projects are on the same segment. ${label(e)} runs from ${e.start_date} to ${e.end_date}, ` +
        `and ${label(l)} from ${l.start_date} to ${l.end_date}. ` +
        `The periods share ${from} to ${to}, i.e. ${d} counting both the first and last day.`,
      suggestion:
        e.agency === l.agency
          ? `Review the agency's own schedule to run both works in a clear sequence on the segment, or confirm that the simultaneous work is intended.`
          : `Coordinate between ${e.agency} and ${l.agency} to share one segment closure or to run the two works one after the other.`,
    };
  }
  if (m.rule === 'REWORK_RISK' && m.gap !== undefined) {
    const d = daysText(m.gap, 'en');
    return {
      title: `${cap(EN_TYPE[l.work_type])} excavation ${d} after asphalt`,
      summary: `${l.project_id} starts excavating ${d} after asphalt ${e.project_id} finishes on the same segment.`,
      explanation:
        `Asphalt ${e.project_id} finishes on ${e.end_date}, and ${label(l)} starts excavating on ${l.start_date} on the same segment. ` +
        `The gap is ${d}, within the model's ${ENGINE_SETTINGS.reworkWindowDays}-day window.`,
      suggestion: `Consider doing the ${EN_TYPE[l.work_type]} works before the asphalt, or postponing the asphalt until the excavation is finished.`,
    };
  }
  const d = daysText(m.gap ?? 0, 'en');
  return {
    title: `${cap(EN_TYPE[e.work_type])} and ${EN_TYPE[l.work_type]} coordination opportunity, ${d} apart`,
    summary: `Two excavations by different agencies on the same segment, ${d} apart; consider combining them in one closure.`,
    explanation:
      `Two excavations by different agencies on the same segment: ${label(e)} ends on ${e.end_date}, ` +
      `and ${label(l)} starts on ${l.start_date}. The gap is ${d}, ` +
      `within the model's ${ENGINE_SETTINGS.coordinationWindowDays}-day window.`,
    suggestion: `Opportunity to review: the two excavations could share one segment closure, coordinated between ${e.agency} and ${l.agency}.`,
  };
}

interface Match {
  rule: RuleCode;
  overlap?: { start: number; end: number; days: number };
  gap?: number;
  earlier: Span;
  later: Span;
}

/** Applies the rules to a pair on the same segment and returns only the highest applicable rule. */
function matchPair(a: Span, b: Span): Match | null {
  const [earlier, later] = a.start < b.start || (a.start === b.start && a.end <= b.end) ? [a, b] : [b, a];

  // 1) Time overlap: both bounds inclusive
  const overlapStart = Math.max(a.start, b.start);
  const overlapEnd = Math.min(a.end, b.end);
  if (overlapStart <= overlapEnd) {
    return {
      rule: 'SIMULTANEOUS',
      overlap: { start: overlapStart, end: overlapEnd, days: overlapEnd - overlapStart + 1 },
      earlier,
      later,
    };
  }

  // No overlap: the earlier one ends before the later one starts
  const gap = later.start - earlier.end;

  // 2) Excavation after asphalting
  if (
    earlier.project.work_type === 'asphalt' &&
    isDig(later.project) &&
    gap >= 1 &&
    gap <= ENGINE_SETTINGS.reworkWindowDays
  ) {
    return { rule: 'REWORK_RISK', gap, earlier, later };
  }

  // 3) Coordination opportunity between two different agencies
  if (
    isDig(earlier.project) &&
    isDig(later.project) &&
    earlier.project.agency_id !== later.project.agency_id &&
    gap >= 1 &&
    gap <= ENGINE_SETTINGS.coordinationWindowDays
  ) {
    return { rule: 'COORDINATION', gap, earlier, later };
  }

  return null;
}

function describe(m: Match): { title: string; summary: string; explanation: string; suggestion: string } {
  if (currentLang() === 'en') return describeEn(m);
  const e = m.earlier.project;
  const l = m.later.project;
  if (m.rule === 'SIMULTANEOUS' && m.overlap) {
    const from = fromDayNumber(m.overlap.start);
    const to = fromDayNumber(m.overlap.end);
    return {
      title:
        e.work_type === l.work_type
          ? `تداخل أعمال ${DEFINITE[e.work_type]} لمدة ${daysWord(m.overlap.days)}`
          : `تداخل ${DEFINITE[e.work_type]} و${DEFINITE[l.work_type]} لمدة ${daysWord(m.overlap.days)}`,
      summary: `المشروعان ${e.project_id} و${l.project_id} يعملان على المقطع نفسه في الوقت نفسه من ${from} إلى ${to}.`,
      explanation:
        `المشروعان على المقطع نفسه. ${label(e)} من ${e.start_date} إلى ${e.end_date}، ` +
        `و${label(l)} من ${l.start_date} إلى ${l.end_date}. ` +
        `الفترتان تشتركان من ${from} إلى ${to}، أي ${daysWord(m.overlap.days)} مع احتساب يومي البداية والنهاية.`,
      suggestion:
        e.agency === l.agency
          ? `راجع جدول الجهة نفسها لتنفيذ العملين بتسلسل واضح على المقطع، أو أكد أن العمل المتزامن مقصود.`
          : `نسّق بين ${e.agency} و${l.agency} لتوحيد إغلاق المقطع أو ترتيب العملين بالتتابع.`,
    };
  }
  if (m.rule === 'REWORK_RISK' && m.gap !== undefined) {
    return {
      title: `حفر ${DEFINITE[l.work_type]} بعد السفلتة بـ${daysWord(m.gap)}`,
      summary: `يبدأ ${l.project_id} الحفر بعد ${daysWord(m.gap)} من انتهاء سفلتة ${e.project_id} على المقطع نفسه.`,
      explanation:
        `تنتهي السفلتة ${e.project_id} في ${e.end_date}، ويبدأ حفر ${label(l)} في ${l.start_date} على المقطع نفسه. ` +
        `الفاصل ${daysWord(m.gap)}، وهو ضمن نافذة ${ENGINE_SETTINGS.reworkWindowDays} يومًا المعتمدة في النموذج.`,
      suggestion: `راجع إمكانية تنفيذ أعمال ${WORK_TYPE_LABELS[l.work_type]} قبل السفلتة، أو تأجيل السفلتة حتى انتهاء الحفر.`,
    };
  }
  return {
    title: `فرصة تنسيق ${DEFINITE[e.work_type]} و${DEFINITE[l.work_type]} بفاصل ${daysWord(m.gap ?? 0)}`,
    summary: `حفران لجهتين مختلفتين على المقطع نفسه بفاصل ${daysWord(m.gap ?? 0)}؛ يمكن مراجعة دمجهما في إغلاق واحد.`,
    explanation:
      `عملا حفر لجهتين مختلفتين على المقطع نفسه: ${label(e)} ينتهي في ${e.end_date}، ` +
      `و${label(l)} يبدأ في ${l.start_date}. الفاصل ${daysWord(m.gap ?? 0)}، ` +
      `ضمن نافذة ${ENGINE_SETTINGS.coordinationWindowDays} يومًا المعتمدة في النموذج.`,
    suggestion: `فرصة للمراجعة: يمكن بحث تنفيذ الحفرين ضمن إغلاق واحد للمقطع بالتنسيق بين ${e.agency} و${l.agency}.`,
  };
}

export function conflictKey(ids: [string, string], rule: RuleCode): string {
  return `${ids[0]}|${ids[1]}|${rule}`;
}

/**
 * Analyzes all projects and returns at most one alert per unordered pair on the same segment.
 * Pure function: does not read today's date or mutate its inputs.
 */
export function analyzeConflicts(projects: readonly ProjectSummary[], segments: readonly RoadSegment[]): Conflict[] {
  const segmentNames = new Map(segments.map((s) => [s.road_segment_id, s.segment_name]));
  const bySegment = new Map<string, Span[]>();
  for (const project of projects) {
    const span: Span = { project, start: dayOf(project.start_date), end: dayOf(project.end_date) };
    const list = bySegment.get(project.road_segment_id);
    if (list) list.push(span);
    else bySegment.set(project.road_segment_id, [span]);
  }

  const results: Conflict[] = [];
  for (const [segmentId, spans] of bySegment) {
    const sorted = spans.toSorted((x, y) => x.project.project_id.localeCompare(y.project.project_id, 'en'));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i]!;
        const b = sorted[j]!;
        const m = matchPair(a, b);
        if (!m) continue;
        const ids: [string, string] = [a.project.project_id, b.project.project_id];
        const text = describe(m);
        results.push({
          key: conflictKey(ids, m.rule),
          rule: m.rule,
          rule_label: RULE_LABELS[m.rule],
          priority: RULE_PRIORITY[m.rule],
          project_ids: ids,
          road_segment_id: segmentId,
          segment_name: segmentNames.get(segmentId) ?? segmentId,
          projects: [brief(m.earlier.project), brief(m.later.project)],
          overlap_days: m.overlap?.days ?? null,
          gap_days: m.gap ?? null,
          overlap_start: m.overlap ? fromDayNumber(m.overlap.start) : null,
          overlap_end: m.overlap ? fromDayNumber(m.overlap.end) : null,
          ...text,
          fingerprint: [segmentId, a.project.start_date, a.project.end_date, b.project.start_date, b.project.end_date].join('|'),
        });
      }
    }
  }

  return results.sort(compareConflicts);
}

function compareConflicts(a: Conflict, b: Conflict): number {
  return (
    RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule) ||
    a.project_ids[0].localeCompare(b.project_ids[0], 'en') ||
    a.project_ids[1].localeCompare(b.project_ids[1], 'en')
  );
}

/**
 * Cases that need data completion: an excavation rule would apply if the work were confirmed to require excavation.
 * Not shown as an alert, but as a request to complete "requires excavation".
 */
export function findDataGaps(projects: readonly ProjectSummary[]): DataGap[] {
  const out: DataGap[] = [];
  const bySeg = new Map<string, ProjectSummary[]>();
  for (const p of projects) bySeg.set(p.road_segment_id, [...(bySeg.get(p.road_segment_id) ?? []), p]);
  for (const [seg, list] of bySeg) {
    const sorted = list.toSorted((a, b) => a.project_id.localeCompare(b.project_id, 'en'));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = { project: sorted[i]!, start: dayOf(sorted[i]!.start_date), end: dayOf(sorted[i]!.end_date) };
        const b = { project: sorted[j]!, start: dayOf(sorted[j]!.start_date), end: dayOf(sorted[j]!.end_date) };
        if (Math.max(a.start, b.start) <= Math.min(a.end, b.end)) continue;
        const [e, l] = a.start < b.start ? [a, b] : [b, a];
        const gap = l.start - e.end;
        const ids: [string, string] = [a.project.project_id, b.project.project_id];
        if (e.project.work_type === 'asphalt' && l.project.requires_excavation === 'unknown' && gap <= ENGINE_SETTINGS.reworkWindowDays) {
          out.push({
            key: `${ids.join('|')}|REWORK_RISK`,
            rule: 'REWORK_RISK',
            project_ids: ids,
            missing: [l.project.project_id],
            road_segment_id: seg,
            message: L(
              `${l.project.project_id} يبدأ بعد سفلتة ${e.project.project_id} بـ${daysWord(gap)}. حدّد هل يتطلب حفرًا لمعرفة احتمال إعادة الحفر.`,
              `${l.project.project_id} starts ${daysWord(gap)} after asphalt ${e.project.project_id}. Specify whether it requires excavation to assess re-excavation risk.`,
            ),
          });
        } else if (
          maybeDig(e.project) &&
          maybeDig(l.project) &&
          (e.project.requires_excavation === 'unknown' || l.project.requires_excavation === 'unknown') &&
          e.project.agency_id !== l.project.agency_id &&
          e.project.work_type !== 'asphalt' &&
          gap <= ENGINE_SETTINGS.coordinationWindowDays
        ) {
          const missing = [e.project, l.project].filter((p) => p.requires_excavation === 'unknown').map((p) => p.project_id);
          out.push({
            key: `${ids.join('|')}|COORDINATION`,
            rule: 'COORDINATION',
            project_ids: ids,
            missing,
            road_segment_id: seg,
            message: L(
              `${ids[0]} و${ids[1]} على المقطع نفسه بفاصل ${daysWord(gap)}. حدّد طبيعة العمل (${missing.join('، ')}) لمعرفة فرصة تنسيق الحفر.`,
              `${ids[0]} and ${ids[1]} are on the same segment, ${daysWord(gap)} apart. Specify the work nature (${missing.join(', ')}) to assess an excavation coordination opportunity.`,
            ),
          });
        }
      }
    }
  }
  return out;
}

/** Compares two results and classifies alerts as added, removed or persisting. */
export function diffConflicts(before: readonly Conflict[], after: readonly Conflict[]) {
  const beforeMap = new Map(before.map((c) => [c.key, c]));
  const afterMap = new Map(after.map((c) => [c.key, c]));
  const added = after.filter((c) => !beforeMap.has(c.key));
  const removed = before.filter((c) => !afterMap.has(c.key));
  const persisting: PersistingConflict[] = [];
  for (const c of after) {
    const prev = beforeMap.get(c.key);
    if (!prev) continue;
    persisting.push({ key: c.key, before: prev, after: c, details_changed: JSON.stringify(prev) !== JSON.stringify(c) });
  }
  return { added, removed, persisting };
}
