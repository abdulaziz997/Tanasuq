import { describe, expect, it } from 'vitest';
import type { ScenarioConstraint } from '../../backend/constraints.js';
import { checkSchedule, validateConstraintInput } from '../../backend/constraints.js';
import { computeChange, findScheduleOptions } from '../../backend/schedule-options.js';
import { dayOf } from '../../shared/dates.js';
import { mk, seedProjects, seedSegments } from './helpers.js';

const projects = seedProjects();
const segments = seedSegments();
const c = (project_id: string, type: ScenarioConstraint['type'], extra: Partial<ScenarioConstraint> = {}): ScenarioConstraint => ({
  project_id,
  type,
  date_value: null,
  depends_on_project_id: null,
  ...extra,
});

describe('بدائل المواعيد', () => {
  it('P02 مع قيد latest_finish=2027-01-31: بديل وحيد 21–31 يناير يزيل التداخل ويحافظ على المدة', () => {
    const constraints = [c('P02', 'latest_finish', { date_value: '2027-01-31' }), c('P01', 'fixed_schedule')];
    const { result, options } = findScheduleOptions(projects, segments, constraints, 'P02', 30);
    expect(result.window).toEqual({ min_delay: 1, max_delay: 30 });
    expect(result.baseline).toEqual({ related_high: 1, related_overlap_days: 6 });
    // The best one removes the high alert; the next two only reduce the overlap days (delays of 5, then 4 days)
    expect(options.map((x) => [x.delay_days, x.related_high_after, x.related_overlap_after])).toEqual([
      [6, 0, 0],
      [5, 1, 1],
      [4, 1, 2],
    ]);
    const o = options[0]!;
    expect([o.project_after.start_date, o.project_after.end_date]).toEqual(['2027-01-21', '2027-01-31']);
    expect(o.delay_days).toBe(6);
    expect(o.duration_days).toBe(11);
    expect(o.removed.map((x) => x.key)).toEqual(['P01|P02|SIMULTANEOUS']);
    expect(o.added).toHaveLength(0);
    expect(o.violations).toHaveLength(0);
    expect(result.excluded.find((e) => e.reason.includes('قيدًا'))?.count).toBe(24);
  });

  it('بلا قيود: الأفضل أقل تأخير يزيل التداخل، وكل البدائل تحافظ على المدة، وحتى 3 بدائل متميزة', () => {
    const { options } = findScheduleOptions(projects, segments, [], 'P02', 90);
    expect(options[0]!.delay_days).toBe(6);
    expect(options.length).toBeLessThanOrEqual(3);
    for (const o of options) {
      expect(dayOf(o.project_after.end_date) - dayOf(o.project_after.start_date) + 1).toBe(11);
      expect(o.related_high_after).toBeLessThanOrEqual(o.related_high_before);
      expect(o.added.some((a) => a.priority === 'high')).toBe(false);
    }
  });

  it('موعد ثابت: لا بدائل مع رسالة واضحة', () => {
    const { result, options } = findScheduleOptions(projects, segments, [c('P02', 'fixed_schedule')], 'P02', 30);
    expect(options).toHaveLength(0);
    expect(result.message).toContain('ثابت');
  });

  it('earliest_start يستبعد البدائل المبكرة', () => {
    const { options } = findScheduleOptions(projects, segments, [c('P02', 'earliest_start', { date_value: '2027-01-25' })], 'P02', 30);
    for (const o of options) expect(o.project_after.start_date >= '2027-01-25').toBe(true);
    expect(options[0]!.delay_days).toBe(10);
  });

  it('لا يكسر ترتيب مشروع تابع: تأخير P01 يُستبعد إن كان P12 يعتمد على انتهائه', () => {
    const ps = [...projects, mk('P30', 'water', '2027-01-21', '2027-01-25', { segment: 'S05' })];
    const constraints = [c('P30', 'depends_on', { depends_on_project_id: 'P01' })];
    const { result, options } = findScheduleOptions(ps, segments, constraints, 'P01', 30);
    expect(options).toHaveLength(0);
    expect(result.excluded[0]!.reason).toContain('قيدًا');
    const sim = computeChange(ps, segments, constraints, 'P01', '2027-01-07', '2027-01-26');
    expect(sim.dependents).toEqual([{ project_id: 'P30', ok: false, message: expect.any(String) }]);
  });

  it('لا يعرض بديلًا يُنشئ تنبيهًا عاليًا جديدًا، ولا يدّعي تحسنًا زائفًا', () => {
    // Moving P04 beyond 90 days removes the rework risk, but P31 on the same segment makes every alternative create a new overlap
    const ps = [...projects, mk('P31', 'electricity', '2027-01-26', '2027-03-31', { segment: 'S02' })];
    const { result, options } = findScheduleOptions(ps, segments, [], 'P04', 30);
    for (const o of options) expect(o.added.filter((a) => a.priority === 'high')).toHaveLength(0);
    expect(result.message === null || options.length === 0).toBe(true);
  });

  it('مشروع بلا تنبيهات عالية: لا بدائل والرسالة توضح السبب', () => {
    const { result, options } = findScheduleOptions(projects, segments, [], 'P09', 30);
    expect(options).toHaveLength(0);
    expect(result.message).toContain('لا توجد تنبيهات عالية');
  });

  it('المحاكاة لا تعدّل المدخلات', () => {
    const copy = structuredClone(projects);
    findScheduleOptions(projects, segments, [], 'P02', 90);
    expect(projects).toEqual(copy);
  });
});

describe('القيود', () => {
  it('depends_on: start >= predecessor.end + 1', () => {
    const cons = [c('P12', 'depends_on', { depends_on_project_id: 'P11' })];
    expect(checkSchedule(projects, cons, 'P12', '2027-01-11', '2027-01-20').violations).toHaveLength(0);
    expect(checkSchedule(projects, cons, 'P12', '2027-01-10', '2027-01-20').violations).toHaveLength(1);
  });

  it('latest_finish وearliest_start والموعد الثابت', () => {
    expect(checkSchedule(projects, [c('P02', 'latest_finish', { date_value: '2027-01-31' })], 'P02', '2027-01-22', '2027-02-01').violations).toHaveLength(1);
    expect(checkSchedule(projects, [c('P02', 'earliest_start', { date_value: '2027-01-20' })], 'P02', '2027-01-19', '2027-01-29').violations).toHaveLength(1);
    expect(checkSchedule(projects, [c('P01', 'fixed_schedule')], 'P01', '2027-01-01', '2027-01-20').violations).toHaveLength(0);
    expect(checkSchedule(projects, [c('P01', 'fixed_schedule')], 'P01', '2027-01-02', '2027-01-21').violations).toHaveLength(1);
  });

  it('يرفض الإحالة للنفس والدورات والمشروع المجهول والتاريخ غير الموجود', () => {
    const existing = [c('P11', 'depends_on', { depends_on_project_id: 'P12' })];
    expect(validateConstraintInput('P12', { type: 'depends_on', depends_on_project_id: 'P12' }, projects, []).errors.depends_on_project_id).toContain('نفسه');
    expect(validateConstraintInput('P12', { type: 'depends_on', depends_on_project_id: 'P11' }, projects, existing).errors.depends_on_project_id).toContain('دورة');
    expect(validateConstraintInput('P12', { type: 'depends_on', depends_on_project_id: 'P77' }, projects, []).errors.depends_on_project_id).toContain('غير موجود');
    expect(validateConstraintInput('P12', { type: 'latest_finish', date_value: '2027-02-30' }, projects, []).errors.date_value).toBeTruthy();
    expect(validateConstraintInput('P12', { type: 'banana' as never }, projects, []).errors.type).toBeTruthy();
  });
});
