import { describe, expect, it } from 'vitest';
import { analyzeConflicts, findDataGaps } from '../../backend/conflict-engine.js';
import { findScheduleOptions, computeChange } from '../../backend/schedule-options.js';
import { parseExcavation } from '../../shared/validation.js';
import { client, mk, PASSWORDS, seedProjects, seedSegments, startTestApp } from './helpers.js';

const segments = seedSegments();
const projects = seedProjects();

describe('يتطلب حفرًا منفصل عن نوع المشروع', () => {
  it('قيم الحفر: نعم/لا/غير محدد، والفارغ غير محدد', () => {
    expect(parseExcavation('')).toBe('unknown');
    expect(parseExcavation('نعم')).toBe('yes');
    expect(parseExcavation('No')).toBe('no');
    expect(parseExcavation('غير محدد')).toBe('unknown');
    expect(parseExcavation('ربما')).toBeNull();
  });

  it('إنارة تتطلب حفرًا تدخل فرصة التنسيق، وغير المحدد لا يُعد حفرًا', () => {
    const water = mk('A', 'water', '2027-06-01', '2027-06-10');
    const lightingDig = mk('B', 'lighting', '2027-06-15', '2027-06-20', { excavation: 'yes' });
    expect(analyzeConflicts([water, lightingDig], segments).map((c) => c.rule)).toEqual(['COORDINATION']);
    const unknown = mk('B', 'lighting', '2027-06-15', '2027-06-20', { excavation: 'unknown' });
    expect(analyzeConflicts([water, unknown], segments)).toHaveLength(0);
    expect(findDataGaps([water, unknown])).toEqual([expect.objectContaining({ rule: 'COORDINATION', missing: ['B'] })]);
  });

  it('حفر غير محدد بعد السفلتة = حاجة لاستكمال البيانات لا تنبيه', () => {
    const asphalt = mk('A', 'asphalt', '2027-04-01', '2027-04-10');
    const after = mk('B', 'telecom', '2027-04-20', '2027-04-25', { excavation: 'unknown' });
    expect(analyzeConflicts([asphalt, after], segments)).toHaveLength(0);
    expect(findDataGaps([asphalt, after])).toEqual([expect.objectContaining({ rule: 'REWORK_RISK', missing: ['B'] })]);
  });

  it('التداخل الزمني يعمل بغض النظر عن الحفر', () => {
    const r = analyzeConflicts(
      [mk('A', 'lighting', '2027-01-01', '2027-01-05', { excavation: 'unknown' }), mk('B', 'asphalt', '2027-01-05', '2027-01-09')],
      segments,
    );
    expect(r.map((c) => c.rule)).toEqual(['SIMULTANEOUS']);
  });

  it('بيانات العرض ما زالت تعطي 3 تنبيهات ولا ثغرات بيانات', () => {
    expect(analyzeConflicts(projects, segments)).toHaveLength(3);
    expect(findDataGaps(projects)).toHaveLength(0);
  });
});

describe('تصنيف البدائل', () => {
  it('P02: 21–31 يزيل التداخل، و20–30 يقلل التداخل إلى يوم واحد فقط', () => {
    const full = computeChange(projects, segments, [], 'P02', '2027-01-21', '2027-01-31');
    expect(full.outcome).toBe('resolves');
    expect(full.outcome_label).toBe('يزيل هذا التداخل الزمني');
    const partial = computeChange(projects, segments, [], 'P02', '2027-01-20', '2027-01-30');
    expect(partial.outcome).toBe('reduces');
    expect(partial.outcome_label).toBe('يقلل التداخل إلى يوم واحد');
    expect(partial.related_overlap_after).toBe(1);
    const none = computeChange(projects, segments, [], 'P02', '2027-01-15', '2027-01-25');
    expect(none.outcome).toBe('none');
  });

  it('تأخير الحفر خارج نافذة 90 يومًا لا يُعد حلًا لإعادة الحفر', () => {
    // P04 starts 15 days after P03's asphalting; delaying it 80 days makes the gap 95, so the alert disappears only nominally
    const exit = computeChange(projects, segments, [], 'P04', '2027-04-15', '2027-04-26');
    expect(exit.removed.map((c) => c.rule)).toEqual(['REWORK_RISK']);
    expect(exit.outcome).toBe('window_exit');
    expect(exit.outcome_label).toContain('لم تُعالج مشكلة ترتيب الأعمال');
    expect(exit.related_high_after).toBe(1);
    const { result, options } = findScheduleOptions(projects, segments, [], 'P04', 90);
    expect(options).toHaveLength(0);
    expect(result.excluded.some((x) => x.reason.includes('نافذة التنبيه'))).toBe(true);
  });
});

describe('CSV مع حقل الحفر', () => {
  it('ملف قديم بلا العمود يُستورد «غير محدد»، والتصدير يتضمن العمود، والقيم العربية مقبولة', async () => {
    const app = await startTestApp();
    try {
      const admin = client(app.base);
      await admin.login('admin', PASSWORDS.admin);
      const old = 'project_id,project_name,agency,work_type,road_segment_id,start_date,end_date,notes\nP40,قديم,جهة المياه,water,S05,2027-06-01,2027-06-02,\n';
      expect((await admin.post('/projects/import', { csv: old })).status).toBe(201);
      expect((await admin.get('/projects/P40')).body.project.requires_excavation).toBe('unknown');
      const neu = 'project_id,project_name,agency,work_type,road_segment_id,start_date,end_date,notes,requires_excavation\nP41,جديد,جهة المياه,lighting,S05,2027-06-01,2027-06-02,,نعم\nP42,ج,جهة المياه,water,S05,2027-06-01,2027-06-02,,ربما\n';
      const bad = await admin.post('/projects/import', { csv: neu });
      expect(bad.status).toBe(400);
      expect(bad.body.rows.map((r: { row: number }) => r.row)).toEqual([3]);
      expect((await admin.post('/projects/import', { csv: neu.split('\n').slice(0, 2).join('\n') })).status).toBe(201);
      expect((await admin.get('/projects/P41')).body.project.requires_excavation).toBe('yes');
      const csv = (await admin.get('/projects/export.csv')).text;
      expect(csv.split('\r\n')[0]).toContain('requires_excavation');
      const gaps = (await admin.get('/data-gaps')).body as unknown[];
      expect(Array.isArray(gaps)).toBe(true);
      // Updating the project keeps the value
      const p40 = (await admin.get('/projects/P40')).body.project;
      expect((await admin.put('/projects/P40', { ...p40, requires_excavation: 'no' })).body.requires_excavation).toBe('no');
    } finally {
      await app.close();
    }
  });
});
