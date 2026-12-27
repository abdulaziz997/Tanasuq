/**
 * Audit tests for the presentation to the training committee.
 * All run on temporary databases in the system temp directory (database/tanaseq.db and real accounts are untouched).
 * Areas: data persistence after restart, role permissions, invalid dates,
 * conflict detection, and handling Gemini failures.
 */
import { ApiError } from '@google/genai';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { classifyGeminiError, GeminiError, type GeminiClient } from '../../backend/ai/gemini.js';
import { createApp } from '../../backend/app.js';
import { createAccounts } from '../../backend/auth.js';
import { createRepository, openDatabase } from '../../backend/db.js';
import { DEFAULT_DB_PATH } from '../../backend/paths.js';
import { client, PASSWORDS, seed, startTestApp, tempDir } from './helpers.js';

let app: Awaited<ReturnType<typeof startTestApp>> | null = null;
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  await app?.close();
  app = null;
  for (const c of cleanups.splice(0).reverse()) await c(); // Close before deleting the directory
});

async function as(user: keyof typeof PASSWORDS, gemini: GeminiClient | null = null) {
  app ??= await startTestApp({ gemini });
  const c = client(app.base);
  expect((await c.login(user, PASSWORDS[user])).status).toBe(200);
  return c;
}

const project = (over: Record<string, unknown> = {}) => ({
  project_id: 'P50',
  project_name: 'مشروع اختبار اللجنة',
  agency: 'جهة الكهرباء',
  work_type: 'electricity',
  requires_excavation: 'yes',
  road_segment_id: 'S04',
  start_date: '2027-03-05',
  end_date: '2027-03-12',
  notes: 'ملاحظة اختبار',
  ...over,
});

describe('عزل الاختبارات', () => {
  it('قاعدة الاختبار ملف مؤقت وليست قاعدة المشروع', async () => {
    await as('admin');
    expect(path.resolve(app!.db.name)).not.toBe(path.resolve(DEFAULT_DB_PATH));
    expect(path.resolve(app!.db.name).startsWith(path.resolve(path.dirname(DEFAULT_DB_PATH)))).toBe(false);
  });
});

describe('1) حفظ البيانات في SQLite بعد إعادة التشغيل', () => {
  it('مشروع يُضاف عبر API يبقى بعد إغلاق الخادم وفتحه، دون إعادة ترحيل أو زراعة، والجلسة تبقى', async () => {
    const tmp = tempDir('tanaseq-committee-');
    cleanups.push(tmp.cleanup);
    const file = path.join(tmp.dir, 'committee.db');

    async function boot() {
      const opened = await openDatabase(file, seed);
      const repo = createRepository(opened.db, seed);
      const server: Server = createApp({
        repo,
        sessionSecret: 's'.repeat(40),
        privateDir: path.join(tmp.dir, 'private'),
        gemini: () => null,
      }).listen(0, '127.0.0.1');
      await new Promise((r) => server.once('listening', r));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
      const close = async () => {
        await new Promise((r) => server.close(r));
        opened.db.close();
      };
      return { ...opened, base, close };
    }

    // First run: new database → all migrations and demo data
    const first = await boot();
    expect(first.applied).toEqual([1, 2, 3, 4]);
    await createAccounts(first.db).create({ username: 'admin', display_name: 'مسؤول', password: PASSWORDS.admin, role: 'admin', agency_id: null });
    // The password is stored only as a bcrypt hash
    const hash = (first.db.prepare('SELECT password_hash FROM users').get() as { password_hash: string }).password_hash;
    expect(hash).toMatch(/^\$2[aby]\$10\$/);
    expect(hash).not.toContain(PASSWORDS.admin);

    const c = client(first.base);
    await c.login('admin', PASSWORDS.admin);
    expect((first.db.prepare('SELECT COUNT(*) n FROM sessions').get() as { n: number }).n).toBe(1);
    const created = await c.post('/projects', project());
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ project_id: 'P50', agency: 'جهة الكهرباء', requires_excavation: 'yes' });
    await first.close();

    // Second run on the same file
    const second = await boot();
    cleanups.push(second.close);
    expect(second.applied).toEqual([]);
    expect(second.backupPath).toBeNull();
    // The session is stored in the sessions table, so it stays valid after a restart
    const c2 = client(second.base);
    c2.cookieValue = c.cookie;
    expect((await c2.get('/auth/me')).status).toBe(200);
    const list = (await c2.get('/projects')).body as { project_id: string; start_date: string; end_date: string; notes?: string }[];
    expect(list).toHaveLength(13);
    expect(list.find((p) => p.project_id === 'P50')).toMatchObject({ start_date: '2027-03-05', end_date: '2027-03-12', notes: 'ملاحظة اختبار' });
    // The audit log and the revision number
    const audit = second.db.prepare(`SELECT action, entity_id FROM audit_log WHERE action='project_created'`).all();
    expect(audit).toEqual([{ action: 'project_created', entity_id: 'P50' }]);
    expect((second.db.prepare(`SELECT value FROM metadata WHERE key='data_revision'`).get() as { value: string }).value).toBe('2');
  });
});

describe('2) صلاحيات الأدوار تُفرض في الخادم', () => {
  it('غير المسجل 401، والطلب المعدّل بلا رمز CSRF 403', async () => {
    app = await startTestApp();
    const anon = client(app.base);
    expect((await anon.get('/projects')).status).toBe(401);
    expect((await anon.get('/conflicts')).status).toBe(401);
    const c = await as('water');
    c.setCsrf('wrong-token');
    expect((await c.post('/projects', project({ agency: 'جهة المياه' }))).status).toBe(403);
  });

  it('مستخدم الجهة: يرى ملخص الكل، يعدّل مشاريع جهته فقط، ولا يصل لوظائف المسؤول', async () => {
    const water = await as('water');
    const projects = (await water.get('/projects')).body as { project_id: string; notes?: string; editable: boolean }[];
    expect(projects).toHaveLength(12);
    expect(projects.find((p) => p.project_id === 'P01')).toMatchObject({ editable: true });
    const p02 = projects.find((p) => p.project_id === 'P02')!;
    expect(p02.editable).toBe(false);
    expect(p02.notes).toBeUndefined(); // Another agency's notes are hidden

    expect((await water.put('/projects/P02', { ...project({ project_id: 'P02', agency: undefined }), work_type: 'lighting' })).status).toBe(403);
    expect((await water.del('/projects/P02')).status).toBe(403);
    expect((await water.post('/projects', project({ agency: 'جهة الإنارة' }))).status).toBe(403);
    // A project created by a user is assigned to their agency automatically
    const own = await water.post('/projects', { ...project({ project_id: 'P60', work_type: 'water', road_segment_id: 'S06', start_date: '2027-06-01', end_date: '2027-06-05' }), agency: undefined });
    expect(own.status).toBe(201);
    expect(own.body.agency).toBe('جهة المياه');

    expect((await water.get('/accounts')).status).toBe(403);
    expect((await water.post('/reset', { confirm: true })).status).toBe(403);
    expect((await water.put('/alerts/P01|P02|SIMULTANEOUS/status', { status: 'coordinated' })).status).toBe(403);
    // Alerts: only those involving the user's agency
    const alerts = (await water.get('/conflicts')).body as { key: string }[];
    expect(alerts.map((a) => a.key)).toEqual(['P01|P02|SIMULTANEOUS']);
    // The user can add a note to an alert that concerns their agency
    expect((await water.post('/alerts/P01|P02|SIMULTANEOUS/notes', { text: 'سنراجع الموعد' })).status).toBe(201);
  });

  it('المسؤول: يرى كل التنبيهات ويغيّر حالة المتابعة ويدير الحسابات', async () => {
    const admin = await as('admin');
    expect(((await admin.get('/conflicts')).body as unknown[]).length).toBe(3);
    expect((await admin.put('/alerts/P01|P02|SIMULTANEOUS/status', { status: 'in_review' })).body.review_status).toBe('in_review');
    expect((await admin.get('/accounts')).status).toBe(200);
    // The accounts list contains no passwords or hashes
    expect((await admin.get('/accounts')).text).not.toContain('password_hash');
  });
});

describe('3) التواريخ غير الصحيحة تُرفض قبل الحفظ', () => {
  it.each([
    ['تاريخ غير موجود', { start_date: '2027-02-30' }, 'start_date'],
    ['شهر 13', { end_date: '2027-13-01' }, 'end_date'],
    ['صيغة غير ISO', { start_date: '05/03/2027' }, 'start_date'],
    ['النهاية قبل البداية', { start_date: '2027-03-12', end_date: '2027-03-05' }, 'end_date'],
    ['تاريخ فارغ', { start_date: '' }, 'start_date'],
  ])('%s → 400 مع خطأ على الحقل، ولا يُحفظ شيء', async (_name, over, field) => {
    const admin = await as('admin');
    const r = await admin.post('/projects', project(over));
    expect(r.status).toBe(400);
    expect(r.body.fields[field]).toBeTruthy();
    expect(((await admin.get('/projects')).body as unknown[]).length).toBe(12);
  });

  it('تعديل مشروع بتاريخ غير صالح يُرفض ويبقى المشروع كما هو، والمحاكاة ترفضه أيضًا', async () => {
    const admin = await as('admin');
    const before = (await admin.get('/projects/P01')).body.project;
    const r = await admin.put('/projects/P01', { ...before, start_date: '2027-02-29' }); // 2027 is not a leap year
    expect(r.status).toBe(400);
    expect((await admin.get('/projects/P01')).body.project.start_date).toBe(before.start_date);
    expect((await admin.post('/simulate', { projectId: 'P01', startDate: '2027-01-20', endDate: '2027-01-10' })).status).toBe(400);
  });

  it('حتى الإدخال المباشر في القاعدة يرفض نهاية قبل البداية (CHECK)', async () => {
    await as('admin');
    expect(() =>
      app!.db
        .prepare(`INSERT INTO projects (project_id, project_name, agency_id, work_type, road_segment_id, start_date, end_date) VALUES ('X1','x',1,'water','S01','2027-02-01','2027-01-01')`)
        .run(),
    ).toThrow(/CHECK/);
  });
});

describe('4) كشف التعارض يُعاد حسابه بعد كل تغيير', () => {
  it('إضافة مشروع متداخل تنشئ تنبيهًا، والتعديل يغيّر القاعدة، والإبعاد يزيله', async () => {
    const admin = await as('admin');
    const keys = async () => ((await admin.get('/conflicts')).body as { key: string }[]).map((a) => a.key);
    expect(await keys()).toHaveLength(3);

    // The preview before saving writes nothing
    const preview = await admin.post('/projects/preview', project());
    expect(preview.body.added.map((c: { key: string }) => c.key)).toEqual(['P07|P50|SIMULTANEOUS']);
    expect(await keys()).toHaveLength(3);

    // P07 water on S04 from 03-01 to 03-10; P50 from 03-05 to 03-12 → 6-day overlap (both bounds inclusive)
    await admin.post('/projects', project());
    const sim = ((await admin.get('/conflicts')).body as { key: string; overlap_days: number; priority: string }[]).find((a) => a.key === 'P07|P50|SIMULTANEOUS');
    expect(sim).toMatchObject({ overlap_days: 6, priority: 'high' });

    // One day after P07 ends, different agencies and both excavating → coordination opportunity
    await admin.put('/projects/P50', project({ start_date: '2027-03-11', end_date: '2027-03-20' }));
    const coord = ((await admin.get('/conflicts')).body as { key: string; gap_days: number }[]).find((a) => a.key.includes('P50'));
    expect(coord).toMatchObject({ key: 'P07|P50|COORDINATION', gap_days: 1 });

    // A gap of more than 30 days from both P07 and P09 → no alert
    await admin.put('/projects/P50', project({ start_date: '2027-05-01', end_date: '2027-05-05' }));
    expect((await keys()).some((k) => k.includes('P50'))).toBe(false);
    expect(await keys()).toHaveLength(3);
  });

  it('حدود نافذة إعادة الحفر بعد السفلتة: 90 يومًا تنبيه، 91 يومًا لا', async () => {
    const admin = await as('admin');
    // P03 asphalting on S02 ends 2027-01-10
    await admin.post('/projects', project({ project_id: 'P51', agency: 'جهة الاتصالات', work_type: 'telecom', road_segment_id: 'S02', start_date: '2027-04-10', end_date: '2027-04-15' }));
    const hit = ((await admin.get('/conflicts')).body as { key: string; gap_days: number }[]).find((a) => a.key === 'P03|P51|REWORK_RISK');
    expect(hit?.gap_days).toBe(90);
    await admin.put('/projects/P51', project({ project_id: 'P51', agency: 'جهة الاتصالات', work_type: 'telecom', road_segment_id: 'S02', start_date: '2027-04-11', end_date: '2027-04-15' }));
    expect(((await admin.get('/conflicts')).body as { key: string }[]).some((a) => a.key.includes('P51'))).toBe(false);
  });

  it('«يتطلب حفرًا = غير محدد» لا يطلق تنبيهًا بل طلب استكمال بيانات', async () => {
    const admin = await as('admin');
    await admin.post('/projects', project({ project_id: 'P52', agency: 'جهة الاتصالات', work_type: 'telecom', requires_excavation: 'unknown', road_segment_id: 'S02', start_date: '2027-02-10', end_date: '2027-02-12' }));
    expect(((await admin.get('/conflicts')).body as { key: string }[]).some((a) => a.key.includes('P52'))).toBe(false);
    expect(((await admin.get('/data-gaps')).body as { missing: string[] }[]).some((g) => g.missing.includes('P52'))).toBe(true);
  });
});

describe('5) تعطل Gemini لا يوقف النظام', () => {
  const failing = (err: Error | (() => string)): GeminiClient & { calls: number } => {
    const g = {
      calls: 0,
      configuredModel: 'gemini-test-flash',
      listFlashModels: async () => ['gemini-test-flash'],
      resolveModel: async () => 'gemini-test-flash',
      async generateJson() {
        g.calls++;
        if (err instanceof Error) throw err;
        return { text: err(), model: 'gemini-test-flash' };
      },
    };
    return g;
  };

  it.each([
    ['انتهاء المهلة', new GeminiError('timeout', 'انتهت مهلة الاتصال بـGemini.'), 'مهلة'],
    ['الخدمة غير متاحة (503)', new ApiError({ message: 'overloaded', status: 503 }), 'غير متاحة'],
    ['انقطاع الشبكة', new TypeError('fetch failed'), 'تعذّر الاتصال'],
    ['مفتاح غير صالح', new ApiError({ message: 'denied', status: 403 }), 'مفتاح'],
  ])('%s → رد من وضع العرض (200) مبني على بيانات المحرك، والبيانات لم تتغير', async (_name, err, hint) => {
    const g = failing(err);
    const admin = await as('admin', g);
    const before = (await admin.get('/projects')).text;
    const r = await admin.post('/assistant/ask', { question: 'اشرح التعارض', alert_key: 'P01|P02|SIMULTANEOUS' });
    expect(r.status).toBe(200);
    expect(r.body.source).toBe('demo');
    expect(r.body.notice).toContain(hint);
    expect(r.body.summary).toContain('P01');
    expect(r.body.options.length).toBeGreaterThan(0); // The alternatives come from the engine, not the model
    expect(g.calls).toBe(1);
    expect((await admin.get('/projects')).text).toBe(before);
    // The rest of the system works
    expect(((await admin.get('/conflicts')).body as unknown[]).length).toBe(3);
  });

  it('رد Gemini بصيغة غير JSON يُرفض ويُعرض رد وضع العرض', async () => {
    const admin = await as('admin', failing(() => 'هذا ليس JSON'));
    const r = await admin.post('/assistant/ask', { question: 'لخّص' });
    expect(r.body).toMatchObject({ source: 'demo' });
    expect(r.body.notice).toContain('ليس بالصيغة المتوقعة');
  });

  it('بعد عطل الخدمة تتحول الحالة مؤقتًا إلى «وضع العرض» دون إرسال طلبات جديدة', async () => {
    const g = failing(new ApiError({ message: 'overloaded', status: 503 }));
    const admin = await as('admin', g);
    await admin.post('/assistant/ask', { question: 'اشرح', alert_key: 'P01|P02|SIMULTANEOUS' });
    expect((await admin.get('/assistant/status')).body).toMatchObject({ mode: 'demo', label: 'وضع العرض' });
  });

  it('بلا مفتاح Gemini: وضع العرض من البداية', async () => {
    const admin = await as('admin', null);
    expect((await admin.get('/assistant/status')).body).toMatchObject({ mode: 'demo' });
    expect((await admin.post('/assistant/ask', { question: 'لخّص' })).body).toMatchObject({ source: 'demo', notice: null });
  });

  it('تصنيف أخطاء Gemini', () => {
    expect(classifyGeminiError(new ApiError({ message: 'x', status: 429 })).kind).toBe('rate_limit');
    expect(classifyGeminiError(new ApiError({ message: 'x', status: 401 })).kind).toBe('auth');
    expect(classifyGeminiError(new ApiError({ message: 'x', status: 404 })).kind).toBe('model');
    expect(classifyGeminiError(new ApiError({ message: 'x', status: 500 })).kind).toBe('unavailable');
    expect(classifyGeminiError(Object.assign(new Error('aborted'), { name: 'AbortError' })).kind).toBe('timeout');
    expect(classifyGeminiError(new Error('ECONNRESET')).kind).toBe('network');
  });
});
