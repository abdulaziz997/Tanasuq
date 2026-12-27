import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, PASSWORDS, startTestApp } from './helpers.js';

let app: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  app = await startTestApp();
});
afterAll(() => app.close());

async function as(user: keyof typeof PASSWORDS) {
  const c = client(app.base);
  const r = await c.login(user, PASSWORDS[user]);
  expect(r.status).toBe(200);
  return c;
}

describe('المصادقة والجلسات', () => {
  it('غير المسجل يحصل على 401 في كل المسارات المحمية', async () => {
    const c = client(app.base);
    for (const url of ['/projects', '/conflicts', '/dashboard', '/audit', '/accounts', '/projects/export.csv']) {
      expect((await c.get(url)).status, url).toBe(401);
    }
    expect((await c.post('/projects', {})).status).toBe(401);
  });

  it('خطأ الدخول برسالة عامة، والكوكي HttpOnly وSameSite=Lax، والجلسة تتجدد بعد الدخول', async () => {
    const c = client(app.base);
    const bad = await c.call('POST', '/auth/login', { username: 'admin', password: 'wrong-pass-999' });
    const unknown = await c.call('POST', '/auth/login', { username: 'nobody', password: 'wrong-pass-999' });
    expect(bad.status).toBe(401);
    expect(bad.body.error).toBe(unknown.body.error);
    const res = await fetch(`${app.base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: PASSWORDS.admin }),
    });
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toMatch(/Secure/i);
    const body = (await res.json()) as { user: Record<string, unknown> };
    expect(body.user).not.toHaveProperty('password_hash');
  });

  it('حد محاولات الدخول يعيد 429', async () => {
    const c = client(app.base);
    const admin = await as('admin');
    const created = await admin.post('/accounts', { username: 'limited.user', display_name: 'حد', role: 'user', agency_id: 1 });
    for (let i = 0; i < 5; i++) await c.call('POST', '/auth/login', { username: 'limited.user', password: 'nope-nope-1' });
    expect((await c.call('POST', '/auth/login', { username: 'limited.user', password: created.body.temporary_password })).status).toBe(429);
  });

  it('CSRF: الطلب المعدِّل بلا رمز أو برمز خاطئ يُرفض', async () => {
    const c = await as('admin');
    c.setCsrf('');
    expect((await c.post('/projects', {})).status).toBe(403);
    c.setCsrf('x'.repeat(32));
    expect((await c.post('/projects', {})).status).toBe(403);
  });

  it('الخروج يبطل الجلسة', async () => {
    const c = await as('water');
    expect((await c.post('/auth/logout')).status).toBe(204);
    expect((await c.get('/projects')).status).toBe(401);
  });

  it('تعطيل الحساب يبطل جلسته فورًا، ولا يمكن تعطيل آخر مسؤول', async () => {
    const admin = await as('admin');
    const user = await as('lighting');
    const list = (await admin.get('/accounts')).body as { user_id: number; username: string }[];
    const lighting = list.find((a) => a.username === 'lighting')!;
    expect((await admin.put(`/accounts/${lighting.user_id}`, { active: false })).status).toBe(200);
    expect((await user.get('/projects')).status).toBe(401);
    expect((await admin.put(`/accounts/${lighting.user_id}`, { active: true })).status).toBe(200);
    const adminId = list.find((a) => a.username === 'admin')!.user_id;
    expect((await admin.put(`/accounts/${adminId}`, { active: false })).status).toBe(409);
    expect((await admin.put(`/accounts/${adminId}`, { role: 'user', agency_id: 1 })).status).toBe(409);
  });

  it('تغيير كلمة المرور يبطل الجلسات القديمة', async () => {
    const admin = await as('admin');
    const created = await admin.post('/accounts', { username: 'temp.user', display_name: 'مؤقت', role: 'user', agency_id: 1 });
    expect(created.status).toBe(201);
    const temp = created.body.temporary_password as string;
    expect(JSON.stringify(created.body.account)).not.toContain('password');
    const c1 = client(app.base);
    await c1.login('temp.user', temp);
    const c2 = client(app.base);
    await c2.login('temp.user', temp);
    expect((await c1.post('/auth/password', { current_password: temp, new_password: 'New-pass-4567' })).status).toBe(200);
    expect((await c2.get('/projects')).status).toBe(401);
    expect((await client(app.base).login('temp.user', 'New-pass-4567')).status).toBe(200);
  });

  it('حقن role أو agency_id في إنشاء الحساب لا يحدث إلا من المسؤول', async () => {
    const water = await as('water');
    expect((await water.post('/accounts', { username: 'evil', display_name: 'x', role: 'admin' })).status).toBe(403);
    expect((await water.get('/accounts')).status).toBe(403);
  });
});

describe('مصفوفة الصلاحيات', () => {
  let admin: ReturnType<typeof client>;
  let water: ReturnType<typeof client>;
  let lighting: ReturnType<typeof client>;
  beforeEach(async () => {
    admin = await as('admin');
    water = await as('water');
    lighting = await as('lighting');
    await admin.post('/reset', { confirm: true });
  });

  it('الملخص العام لكل المشاريع دون ملاحظات جهات أخرى أو كلمات مرور', async () => {
    const list = (await water.get('/projects')).body as Record<string, unknown>[];
    expect(list).toHaveLength(12);
    const p02 = list.find((p) => p.project_id === 'P02')!;
    expect(Object.keys(p02).sort()).toEqual(['agency', 'agency_id', 'constraint_types', 'editable', 'end_date', 'project_id', 'project_name', 'requires_excavation', 'road_segment_id', 'start_date', 'work_type'].sort());
    expect(p02.editable).toBe(false);
    const p01 = list.find((p) => p.project_id === 'P01')!;
    expect(p01.notes).toBe('حالة تداخل زمني');
    expect(p01.editable).toBe(true);
    const adminList = (await admin.get('/projects')).body as Record<string, unknown>[];
    expect(adminList.every((p) => 'notes' in p)).toBe(true);
  });

  it('IDOR: تفاصيل مشروع جهة أخرى بلا ملاحظات أو مصادر، وتعديله وحذفه 403', async () => {
    await lighting.post('/projects/P02/constraints', { type: 'latest_finish', date_value: '2027-01-31', reason: 'سبب داخلي خاص بالإنارة' });
    const d = (await water.get('/projects/P02')).body;
    expect(d.project.notes).toBeUndefined();
    expect(d.constraints_detailed).toBe(false);
    expect(JSON.stringify(d)).not.toContain('سبب داخلي');
    expect(d.constraints[0]).toMatchObject({ type: 'latest_finish', date_value: '2027-01-31' });
    expect((await water.put('/projects/P02', { project_name: 'x' })).status).toBe(403);
    expect((await water.del('/projects/P02')).status).toBe(403);
    expect((await water.post('/projects/P02/constraints', { type: 'fixed_schedule', reason: 'x' })).status).toBe(403);
    expect((await water.call('DELETE', `/constraints/${d.constraints[0].constraint_id}`, { reason: 'محاولة' })).status).toBe(403);
    expect((await admin.get('/projects/P02')).body.constraints[0].reason).toBe('سبب داخلي خاص بالإنارة');
  });

  it('user لا يغيّر الجهة المالكة ولا ينشئ مشروعًا لجهة أخرى (حقن agency_id)', async () => {
    const body = { project_id: 'P40', project_name: 'جديد', work_type: 'water', road_segment_id: 'S05', start_date: '2027-05-01', end_date: '2027-05-03', notes: '' };
    expect((await water.post('/projects', { ...body, agency_id: 1 })).status).toBe(403);
    expect((await water.post('/projects', { ...body, agency: 'جهة الإنارة' })).status).toBe(403);
    const ok = await water.post('/projects', body);
    expect(ok.status).toBe(201);
    expect(ok.body.agency).toBe('جهة المياه');
    const lightingId = (await admin.get('/agencies')).body.find((a: { name: string }) => a.name === 'جهة الإنارة').agency_id;
    expect((await water.put('/projects/P40', { ...body, agency_id: lightingId })).status).toBe(403);
    expect((await admin.put('/projects/P40', { ...body, agency_id: lightingId })).body.agency).toBe('جهة الإنارة');
  });

  it('استيراد CSV من user بأسماء جهة أخرى يُرفض كاملًا، والمسؤول يستورد أي جهة', async () => {
    const header = 'project_id,project_name,agency,work_type,road_segment_id,start_date,end_date,notes';
    const csv = `${header}\nP50,أ,جهة المياه,water,S05,2027-06-01,2027-06-02,\nP51,ب,جهة الإنارة,lighting,S05,2027-06-01,2027-06-02,\n`;
    const r = await water.post('/projects/import', { csv });
    expect(r.status).toBe(400);
    expect(r.body.rows.map((x: { row: number }) => x.row)).toEqual([3]);
    expect((await admin.get('/projects')).body).toHaveLength(12);
    expect((await admin.post('/projects/import', { csv: `${csv}P52,ج,جهة جديدة,water,S05,2027-07-01,2027-07-02,\n` })).status).toBe(201);
    expect((await admin.get('/agencies')).body.some((a: { name: string }) => a.name === 'جهة جديدة')).toBe(true);
  });

  it('التنبيهات: الأدمن يرى الكل، والمستخدم يرى ما يشمل جهته فقط', async () => {
    expect(((await admin.get('/conflicts')).body as unknown[]).length).toBe(3);
    const w = (await water.get('/conflicts')).body as { key: string }[];
    expect(w.map((a) => a.key)).toEqual(['P01|P02|SIMULTANEOUS']);
    const sewer = await as('sewer');
    expect(((await sewer.get('/conflicts')).body as { key: string }[]).map((a) => a.key)).toEqual(['P05|P06|COORDINATION']);
    expect((await sewer.get('/alerts/P01%7CP02%7CSIMULTANEOUS')).status).toBe(404);
    expect((await sewer.get('/alerts/P01%7CP02%7CSIMULTANEOUS/report')).status).toBe(404);
    const csv = (await sewer.get('/conflicts/export.csv')).text;
    expect(csv).not.toContain('P01');
  });

  it('حالة المتابعة للأدمن فقط، والملاحظة لطرفي التنبيه، وتغير الأساس يعيده للمراجعة', async () => {
    const key = encodeURIComponent('P01|P02|SIMULTANEOUS');
    expect((await water.put(`/alerts/${key}/status`, { status: 'coordinated' })).status).toBe(403);
    expect((await admin.put(`/alerts/${key}/status`, { status: 'coordinated' })).body.review_status).toBe('coordinated');
    const note = await lighting.post(`/alerts/${key}/notes`, { text: 'نقترح تأجيل الإنارة' });
    expect(note.status).toBe(201);
    expect((await water.get(`/alerts/${key}`)).body.notes[0].text).toBe('نقترح تأجيل الإنارة');
    // Changing the alert's basis (P02's date) returns it to "new" while keeping the previous decision in the history
    const p02 = (await admin.get('/projects/P02')).body.project;
    await admin.put('/projects/P02', { ...p02, start_date: '2027-01-16' });
    const after = (await water.get(`/alerts/${key}`)).body;
    expect(after.review_status).toBe('new');
    expect(after.review_reset).toBe(true);
    const report = (await admin.get(`/alerts/${key}/report`)).body;
    expect(report.history.some((h: { event: string; status: string }) => h.event === 'reset' && h.status === 'coordinated')).toBe(true);
  });

  it('التنبيه الذي يختفي لا يُعرض نشطًا ويُسجَّل أثره', async () => {
    const p02 = (await admin.get('/projects/P02')).body.project;
    await lighting.put('/projects/P02', { ...p02, start_date: '2027-01-21', end_date: '2027-01-31' });
    expect(((await admin.get('/conflicts')).body as unknown[]).length).toBe(2);
    const audit = (await lighting.get('/audit')).body as { action: string; entity_id: string }[];
    expect(audit.some((a) => a.action === 'alert_cleared' && a.entity_id === 'P01|P02|SIMULTANEOUS')).toBe(true);
  });

  it('المحاكاة والبدائل لمشروع جهته فقط، والحفظ يرفض السيناريو القديم', async () => {
    expect((await water.post('/simulate', { projectId: 'P02', startDate: '2027-01-21', endDate: '2027-01-31' })).status).toBe(403);
    expect((await water.get('/projects/P02/options')).status).toBe(403);
    const sim = await lighting.post('/simulate', { projectId: 'P02', startDate: '2027-01-21', endDate: '2027-01-31' });
    expect(sim.status).toBe(200);
    expect(sim.body.removed.map((c: { key: string }) => c.key)).toEqual(['P01|P02|SIMULTANEOUS']);
    expect(((await admin.get('/conflicts')).body as unknown[]).length).toBe(3);
    // Another edit after the simulation makes the scenario stale
    const p12 = (await admin.get('/projects/P12')).body.project;
    await admin.put('/projects/P12', { ...p12, notes: 'تعديل' });
    const stale = await lighting.post(`/scenarios/${sim.body.scenario_id}/apply`);
    expect(stale.status).toBe(409);
    expect(stale.body.stale).toBe(true);
    const fresh = await lighting.post('/simulate', { projectId: 'P02', startDate: '2027-01-21', endDate: '2027-01-31' });
    expect((await water.post(`/scenarios/${fresh.body.scenario_id}/apply`)).status).toBe(404);
    const applied = await lighting.post(`/scenarios/${fresh.body.scenario_id}/apply`);
    expect(applied.status).toBe(200);
    expect((await lighting.post(`/scenarios/${fresh.body.scenario_id}/apply`)).status).toBe(409);
    const audit = (await admin.get('/audit')).body as { action: string; changes: Record<string, { before: string; after: string }> }[];
    const entry = audit.find((a) => a.action === 'schedule_applied')!;
    expect(entry.changes.start_date).toEqual({ before: '2027-01-15', after: '2027-01-21' });
  });

  it('القيد المؤكد يمنع حفظ موعد مخالف عبر CRUD والسيناريو', async () => {
    expect((await water.post('/projects/P01/constraints', { type: 'fixed_schedule', reason: 'خطاب المياه' })).status).toBe(201);
    const p01 = (await water.get('/projects/P01')).body.project;
    const r = await water.put('/projects/P01', { ...p01, start_date: '2027-01-02', end_date: '2027-01-21' });
    expect(r.status).toBe(409);
    expect(r.body.violations[0].type).toBe('fixed_schedule');
    const sim = await water.post('/simulate', { projectId: 'P01', startDate: '2027-01-05', endDate: '2027-01-24' });
    expect(sim.body.violations).toHaveLength(1);
    expect((await water.post(`/scenarios/${sim.body.scenario_id}/apply`)).status).toBe(409);
    expect((await water.get('/projects/P01/options')).body.message).toContain('ثابت');
    const cid = (await water.get('/projects/P01')).body.constraints[0].constraint_id;
    expect((await water.call('DELETE', `/constraints/${cid}`, {})).status).toBe(400);
    expect((await water.call('DELETE', `/constraints/${cid}`, { reason: 'تعديل الخطة باتفاق' })).status).toBe(204);
  });

  it('السجل والتصدير بحسب الجهة', async () => {
    const p02 = (await admin.get('/projects/P02')).body.project;
    await lighting.put('/projects/P02', { ...p02, notes: 'ملاحظة داخلية للإنارة' });
    const w = (await water.get('/audit')).body as { entity_id: string; action: string }[];
    expect(w.some((a) => a.action === 'project_updated' && a.entity_id === 'P02')).toBe(false);
    const l = (await lighting.get('/audit')).body as { entity_id: string; action: string }[];
    expect(l.some((a) => a.action === 'project_updated' && a.entity_id === 'P02')).toBe(true);
    const csv = (await water.get('/projects/export.csv')).text;
    expect(csv).toContain('P01');
    expect(csv).not.toContain('P02');
    expect(JSON.stringify(await admin.get('/audit'))).not.toMatch(/password_hash|Water-pass|\$2b\$/);
  });

  it('المؤشرات: عامة للأدمن وخاصة بجهة المستخدم، والمشاريع المتأثرة فريدة', async () => {
    const a = (await admin.get('/dashboard')).body;
    expect([a.projects, a.high_alerts, a.coordination, a.affected_projects]).toEqual([12, 2, 1, 6]);
    const w = (await water.get('/dashboard')).body;
    expect(w.scope).toBe('agency');
    expect([w.projects, w.high_alerts, w.coordination, w.affected_projects]).toEqual([3, 1, 0, 1]);
  });

  it('إعادة الضبط للمسؤول فقط', async () => {
    expect((await water.post('/reset', { confirm: true })).status).toBe(403);
  });
});
