import { describe, expect, it } from 'vitest';
import { analyzeConflicts, diffConflicts } from '../../backend/conflict-engine.js';
import { dayOf, toDayNumber } from '../../shared/dates.js';
import { addDays, expected, mk, seedProjects, seedSegments } from './helpers.js';

const segments = seedSegments();
const analyze = (ps: Parameters<typeof analyzeConflicts>[0]) => analyzeConflicts(ps, segments);

describe('البيانات الابتدائية', () => {
  const projects = seedProjects();

  it('12 مشروعًا و6 مقاطع', () => {
    expect(projects).toHaveLength(expected.project_count);
    expect(segments).toHaveLength(expected.road_segment_count);
  });

  it('تطابق expected_alerts.json تمامًا دون نتائج إضافية', () => {
    const result = analyze(projects);
    expect(result).toHaveLength(expected.alert_count);
    const simplified = result.map((c) => ({
      project_ids: c.project_ids,
      rule: c.rule,
      ...(c.overlap_days !== null ? { overlap_days: c.overlap_days } : {}),
      ...(c.gap_days !== null ? { gap_days: c.gap_days } : {}),
    }));
    expect(simplified).toEqual(expected.alerts);
  });

  it('يفحص كل الأزواج الـ66 مرة واحدة، ولا تنبيهات للأزواج الأخرى', () => {
    const keys = new Set(analyze(projects).map((c) => c.project_ids.join('|')));
    let pairs = 0;
    for (let i = 0; i < projects.length; i++) {
      for (let j = i + 1; j < projects.length; j++) {
        pairs++;
        const pair = [projects[i]!, projects[j]!] as const;
        const single = analyze(pair);
        const id = [pair[0].project_id, pair[1].project_id].sort().join('|');
        expect(single.length, id).toBe(keys.has(id) ? 1 : 0);
      }
    }
    expect(pairs).toBe(66);
  });

  it('السيناريو الرئيسي: نقل P02 إلى 21–31 يناير 2027 يعطي تنبيهين ولا يُنشئ فرصة تنسيق', () => {
    const moved = projects.map((p) => (p.project_id === 'P02' ? { ...p, start_date: '2027-01-21', end_date: '2027-01-31' } : p));
    const before = analyze(projects);
    const after = analyze(moved);
    expect(after).toHaveLength(2);
    expect(after.some((c) => c.project_ids.includes('P02'))).toBe(false);
    const diff = diffConflicts(before, after);
    expect(diff.removed.map((c) => c.key)).toEqual(['P01|P02|SIMULTANEOUS']);
    expect(diff.added).toHaveLength(0);
    expect(diff.persisting).toHaveLength(2);
    expect(diff.persisting.every((p) => !p.details_changed)).toBe(true);
  });

  it('لا يعدّل المدخلات', () => {
    const copy = structuredClone(projects);
    analyze(projects);
    expect(projects).toEqual(copy);
  });
});

describe('التداخل الزمني', () => {
  it('تداخل يوم واحد', () => {
    const [c] = analyze([mk('A', 'water', '2027-01-01', '2027-01-10'), mk('B', 'telecom', '2027-01-10', '2027-01-20')]);
    expect(c?.rule).toBe('SIMULTANEOUS');
    expect(c?.overlap_days).toBe(1);
    expect(c?.overlap_start).toBe('2027-01-10');
    expect(c?.overlap_end).toBe('2027-01-10');
  });

  it('التقاء نهاية مشروع وبداية الآخر في اليوم نفسه تداخل يوم واحد', () => {
    const [c] = analyze([mk('A', 'asphalt', '2027-03-01', '2027-03-05'), mk('B', 'lighting', '2027-03-05', '2027-03-09')]);
    expect(c?.rule).toBe('SIMULTANEOUS');
    expect(c?.overlap_days).toBe(1);
  });

  it('يشمل الجهة نفسها', () => {
    const result = analyze([
      mk('A', 'water', '2027-01-01', '2027-01-10', { agency: 'جهة' }),
      mk('B', 'water', '2027-01-05', '2027-01-06', { agency: 'جهة' }),
    ]);
    expect(result.map((c) => c.rule)).toEqual(['SIMULTANEOUS']);
    expect(result[0]?.overlap_days).toBe(2);
  });

  it('عدد الأيام = الفرق بين الحدين + 1 عبر حدود الأشهر والسنة الكبيسة', () => {
    const [c] = analyze([mk('A', 'water', '2028-02-20', '2028-03-10'), mk('B', 'sewer', '2028-02-28', '2028-03-01')]);
    expect(c?.overlap_days).toBe(dayOf('2028-03-01') - dayOf('2028-02-28') + 1);
    expect(c?.overlap_days).toBe(3);
  });

  it('له الأولوية على إعادة الحفر وفرصة التنسيق', () => {
    const result = analyze([mk('A', 'asphalt', '2027-01-01', '2027-01-10'), mk('B', 'water', '2027-01-05', '2027-02-01')]);
    expect(result.map((c) => c.rule)).toEqual(['SIMULTANEOUS']);
  });
});

describe('إعادة الحفر بعد السفلتة', () => {
  const asphaltEnd = '2027-04-10';
  const asphalt = mk('A', 'asphalt', '2027-04-01', asphaltEnd);

  it('فاصل 90 يومًا يطلق التنبيه، و91 لا يطلقه', () => {
    const at90 = analyze([asphalt, mk('B', 'telecom', addDays(asphaltEnd, 90), addDays(asphaltEnd, 95))]);
    expect(at90.map((c) => [c.rule, c.gap_days])).toEqual([['REWORK_RISK', 90]]);
    const at91 = analyze([asphalt, mk('B', 'telecom', addDays(asphaltEnd, 91), addDays(asphaltEnd, 95))]);
    expect(at91).toHaveLength(0);
  });

  it('فاصل يوم واحد (اليوم التالي للسفلتة)', () => {
    const [c] = analyze([asphalt, mk('B', 'sewer', addDays(asphaltEnd, 1), addDays(asphaltEnd, 3))]);
    expect(c?.rule).toBe('REWORK_RISK');
    expect(c?.gap_days).toBe(1);
  });

  it('الحفر قبل السفلتة لا يطلق تنبيهًا', () => {
    expect(analyze([mk('A', 'water', '2027-01-01', '2027-01-10'), mk('B', 'asphalt', '2027-01-15', '2027-01-25')])).toHaveLength(0);
  });

  it('الإنارة بعد السفلتة لا تُعد حفرًا', () => {
    expect(analyze([asphalt, mk('B', 'lighting', addDays(asphaltEnd, 5), addDays(asphaltEnd, 9))])).toHaveLength(0);
  });

  it('يسبق فرصة التنسيق ولا يتطلب جهتين مختلفتين', () => {
    const result = analyze([
      mk('A', 'asphalt', '2027-04-01', asphaltEnd, { agency: 'جهة' }),
      mk('B', 'water', addDays(asphaltEnd, 10), addDays(asphaltEnd, 12), { agency: 'جهة' }),
    ]);
    expect(result.map((c) => c.rule)).toEqual(['REWORK_RISK']);
  });
});

describe('فرصة تنسيق أعمال الحفر', () => {
  const end = '2027-06-30';
  const first = mk('A', 'water', '2027-06-01', end);

  it('فاصل 30 يومًا يطلق فرصة تنسيق، و31 لا يطلقها', () => {
    const at30 = analyze([first, mk('B', 'electricity', addDays(end, 30), addDays(end, 40))]);
    expect(at30.map((c) => [c.rule, c.gap_days, c.priority])).toEqual([['COORDINATION', 30, 'medium']]);
    expect(analyze([first, mk('B', 'electricity', addDays(end, 31), addDays(end, 40))])).toHaveLength(0);
  });

  it('الجهة نفسها لا تُعد فرصة تنسيق', () => {
    const result = analyze([
      mk('A', 'water', '2027-06-01', end, { agency: 'جهة' }),
      mk('B', 'sewer', addDays(end, 5), addDays(end, 10), { agency: 'جهة' }),
    ]);
    expect(result).toHaveLength(0);
  });

  it('الإنارة مستبعدة من فرصة التنسيق', () => {
    expect(analyze([first, mk('B', 'lighting', addDays(end, 5), addDays(end, 10))])).toHaveLength(0);
  });

  it('ترتيب الإدخال لا يغيّر النتيجة', () => {
    const b = mk('B', 'telecom', addDays(end, 5), addDays(end, 10));
    expect(analyze([b, first])).toEqual(analyze([first, b]));
  });
});

describe('عام', () => {
  it('لا تنبيه لمقطعين مختلفين حتى مع التزامن', () => {
    expect(
      analyze([mk('A', 'water', '2027-03-01', '2027-03-10', { segment: 'S04' }), mk('B', 'water', '2027-03-01', '2027-03-10', { segment: 'S05' })]),
    ).toHaveLength(0);
  });

  it('لا يكرر الأزواج، وتنبيه واحد للزوج، وترتيب ثابت', () => {
    const ps = [
      mk('C', 'water', '2027-01-05', '2027-01-15'),
      mk('A', 'asphalt', '2027-01-01', '2027-01-10'),
      mk('B', 'sewer', '2027-01-08', '2027-01-20'),
    ];
    const result = analyze(ps);
    const pairKeys = result.map((c) => c.project_ids.join('|'));
    expect(new Set(pairKeys).size).toBe(pairKeys.length);
    expect(result).toHaveLength(3);
    expect(analyze(ps.toReversed())).toEqual(result);
  });

  it('يرفض التواريخ غير الموجودة دون تطبيع صامت', () => {
    expect(toDayNumber('2027-02-30')).toBeNull();
    expect(toDayNumber('2027-13-01')).toBeNull();
    expect(toDayNumber('2027-1-5')).toBeNull();
    expect(toDayNumber('2028-02-29')).not.toBeNull();
    expect(toDayNumber('2027-02-29')).toBeNull();
    expect(() => analyze([mk('A', 'water', '2027-02-30', '2027-03-01')])).toThrow();
  });

  it('لا يعتمد على المنطقة الزمنية (حساب UTC)', () => {
    expect(dayOf('2027-03-28') - dayOf('2027-03-27')).toBe(1);
    expect(dayOf('2027-10-31') - dayOf('2027-10-30')).toBe(1);
  });
});
