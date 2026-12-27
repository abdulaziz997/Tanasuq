import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRepository, openDatabase } from '../../backend/db.js';
import { LATEST_VERSION, runMigrations } from '../../backend/migrations.js';
import { seed, tempDir } from './helpers.js';

let tmp: ReturnType<typeof tempDir>;
let dbPath: string;
beforeEach(() => {
  tmp = tempDir();
  dbPath = path.join(tmp.dir, 'test.db');
});
afterEach(() => tmp.cleanup());

describe('migrations والنسخ الاحتياطي', () => {
  it('قاعدة جديدة تصل لآخر إصدار مع 12 مشروعًا و6 مقاطع و6 جهات دون نسخة احتياطية', async () => {
    const { db, backupPath, applied } = await openDatabase(dbPath, seed);
    expect(applied).toEqual([1, 2, 3, 4]);
    expect(backupPath).toBeNull();
    expect(db.pragma('user_version', { simple: true })).toBe(LATEST_VERSION);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    const repo = createRepository(db, seed);
    expect(repo.listProjects()).toHaveLength(12);
    expect(repo.listSegments()).toHaveLength(6);
    expect(repo.listAgencies()).toHaveLength(6);
    db.close();
  });

  it('ترقية قاعدة v1 موجودة: نسخة متسقة أولًا ثم الحفاظ على الأسماء والمعرّفات', async () => {
    const v1 = new Database(dbPath);
    v1.pragma('journal_mode = WAL');
    runMigrations(v1, seed, 1);
    v1.prepare(`UPDATE projects SET notes = 'ملاحظة أضافها المستخدم' WHERE project_id = 'P07'`).run();
    v1.prepare(`INSERT INTO projects VALUES ('P99','مشروع مضاف','جهة جديدة تجريبية','water','S02','2027-09-01','2027-09-03','')`).run();
    v1.close();

    const { db, backupPath, applied } = await openDatabase(dbPath, seed);
    expect(applied).toEqual([2, 3, 4]);
    expect(backupPath && existsSync(backupPath)).toBeTruthy();
    const backup = new Database(backupPath!, { readonly: true });
    expect(backup.pragma('user_version', { simple: true })).toBe(1);
    expect((backup.prepare('SELECT COUNT(*) n FROM projects').get() as { n: number }).n).toBe(13);
    backup.close();

    const repo = createRepository(db, seed);
    expect(repo.listProjects()).toHaveLength(13);
    expect(repo.getProject('P07')?.notes).toBe('ملاحظة أضافها المستخدم');
    expect(repo.getProject('P99')?.agency).toBe('جهة جديدة تجريبية');
    expect(repo.getProject('P01')?.agency).toBe('جهة المياه');
    // Migration 3: known demo values only; everything else is "not specified", without guessing
    expect(repo.getProject('P01')?.requires_excavation).toBe('yes');
    expect(repo.getProject('P02')?.requires_excavation).toBe('no');
    expect(repo.getProject('P99')?.requires_excavation).toBe('unknown');
    db.close();
  });

  it('الترحيل 3 لا يخمّن قيمة مشروع عرض عدّله المستخدم', async () => {
    const v2 = new Database(dbPath);
    runMigrations(v2, seed, 2);
    v2.prepare(`UPDATE projects SET project_name = 'إنارة معدّلة من المستخدم' WHERE project_id = 'P02'`).run();
    v2.close();
    const { db, applied } = await openDatabase(dbPath, seed);
    expect(applied).toEqual([3, 4]);
    const repo = createRepository(db, seed);
    expect(repo.getProject('P02')?.requires_excavation).toBe('unknown');
    expect(repo.getProject('P02')?.project_name).toBe('إنارة معدّلة من المستخدم');
    db.close();
  });

  it('الترحيل 4 يزيل «تجريبي» من أسماء العرض المطابقة فقط ويحفظ ما عدّله المستخدم', async () => {
    const v3 = new Database(dbPath);
    runMigrations(v3, seed, 3);
    // Simulates an old database with the previous demo names
    v3.prepare(`UPDATE agencies SET name = 'جهة المياه التجريبية' WHERE name = 'جهة المياه'`).run();
    v3.prepare(`UPDATE road_segments SET segment_name = 'المقطع التجريبي 1' WHERE road_segment_id = 'S01'`).run();
    v3.prepare(`UPDATE projects SET project_name = 'تمديد مياه تجريبي' WHERE project_id = 'P01'`).run();
    v3.prepare(`UPDATE projects SET project_name = 'سفلتة معدّلة من المستخدم' WHERE project_id = 'P03'`).run();
    v3.prepare(`UPDATE road_segments SET segment_name = 'مقطع سمّاه المستخدم' WHERE road_segment_id = 'S02'`).run();
    v3.close();
    const { db, applied, backupPath } = await openDatabase(dbPath, seed);
    expect(applied).toEqual([4]);
    expect(backupPath && existsSync(backupPath)).toBeTruthy();
    const repo = createRepository(db, seed);
    expect(repo.getProject('P01')?.project_name).toBe('تمديد شبكة مياه');
    expect(repo.getProject('P01')?.agency).toBe('جهة المياه');
    expect(repo.getProject('P01')?.requires_excavation).toBe('yes');
    expect(repo.getProject('P03')?.project_name).toBe('سفلتة معدّلة من المستخدم');
    const segs = new Map(repo.listSegments().map((s) => [s.road_segment_id, s.segment_name]));
    expect(segs.get('S01')).toBe('المقطع 1');
    expect(segs.get('S02')).toBe('مقطع سمّاه المستخدم');
    db.close();
  });

  it('إعادة التشغيل لا تعيد الترحيل ولا الزراعة، حتى بعد حذف كل المشاريع', async () => {
    let { db } = await openDatabase(dbPath, seed);
    db.prepare('DELETE FROM projects').run();
    db.close();
    const second = await openDatabase(dbPath, seed);
    expect(second.applied).toEqual([]);
    expect(second.backupPath).toBeNull();
    db = second.db;
    expect(createRepository(db, seed).listProjects()).toHaveLength(0);
    db.close();
  });

  it('المفاتيح الأجنبية مفعّلة وقيد النهاية بعد البداية في القاعدة نفسها', async () => {
    const { db } = await openDatabase(dbPath, seed);
    const ins = (seg: string, s: string, e: string, exc = 'yes') =>
      db.prepare(`INSERT INTO projects (project_id, project_name, agency_id, work_type, road_segment_id, start_date, end_date, notes, requires_excavation) VALUES ('X','x',1,'water',?,?,?,'',?)`).run(seg, s, e, exc);
    expect(() => ins('S99', '2027-01-01', '2027-01-02')).toThrow(/FOREIGN KEY/);
    expect(() => ins('S01', '2027-01-03', '2027-01-02')).toThrow(/CHECK/);
    expect(() => ins('S01', '2027-01-01', '2027-01-02', 'maybe')).toThrow(/CHECK/);
    db.close();
  });

  it('رقم مراجعة البيانات يرتفع داخل transaction التعديل', async () => {
    const { db } = await openDatabase(dbPath, seed);
    const repo = createRepository(db, seed);
    const r0 = repo.revision();
    repo.transaction(() => {
      repo.updateDates('P02', '2027-01-21', '2027-01-31');
      repo.bumpRevision();
    });
    expect(repo.revision()).toBe(r0 + 1);
    expect(() =>
      repo.transaction(() => {
        repo.bumpRevision();
        throw new Error('rollback');
      }),
    ).toThrow();
    expect(repo.revision()).toBe(r0 + 1);
    db.close();
  });
});
