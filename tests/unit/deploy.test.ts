import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSessionSecret } from '../../backend/config.js';
import { DEMO_MAX_PROJECTS, storagePaths, syncDemoAccounts } from '../../backend/deploy.js';
import { client, PASSWORDS, scriptedGemini, startTestApp } from './helpers.js';

let app: Awaited<ReturnType<typeof startTestApp>>;
afterEach(() => app?.close());

const https = (ip = '203.0.113.1') => ({ 'x-forwarded-proto': 'https', 'x-real-ip': ip });

describe('الدخول السريع بحسابي العرض', () => {
  it('موقوف افتراضيًا: لا أزرار ولا دخول ولا حسابات عرض', async () => {
    app = await startTestApp();
    const c = client(app.base);
    expect((await c.get('/auth/options')).body).toEqual({ demo: false });
    expect((await c.demo('admin')).status).toBe(404);
    expect(app.accounts.rawByUsername('demo.admin')).toBeNull();
  });

  it('يفتح جلسة عادية بالدور الصحيح ودون أي كلمة مرور في الرد', async () => {
    app = await startTestApp({ demo: true });
    const admin = client(app.base);
    const r = await admin.demo('admin');
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ username: 'demo.admin', role: 'admin', demo: true });
    expect(r.text).not.toMatch(/password|\$2/);
    expect((await admin.get('/projects')).body).toHaveLength(12);
    const user = client(app.base);
    expect((await user.demo('user')).body.user).toMatchObject({ role: 'user', agency_name: 'جهة المياه' });
    expect((await user.get('/accounts')).status).toBe(403);
    for (const bad of ['root', 'demo.admin', '__proto__', 'constructor']) expect((await client(app.base).demo(bad)).status, bad).toBe(404);
    // CSRF is still required after quick sign-in
    admin.setCsrf('');
    expect((await admin.post('/reset', { confirm: true })).status).toBe(403);
  });

  it('مسؤول العرض لا يغيّر الحسابات ولا كلمات المرور ولا يرى الحسابات الأخرى', async () => {
    app = await startTestApp({ demo: true });
    const real = client(app.base);
    await real.login('admin', PASSWORDS.admin);
    const target = app.accounts.rawByUsername('water')!;
    const c = client(app.base);
    await c.demo('admin');
    expect((await c.post('/accounts', { username: 'x.user', display_name: 'x', role: 'admin' })).status).toBe(403);
    expect((await c.put(`/accounts/${target.user_id}`, { active: false })).status).toBe(403);
    expect((await c.post(`/accounts/${target.user_id}/reset-password`)).status).toBe(403);
    expect((await c.post('/auth/password', { current_password: 'x', new_password: 'New-pass-1234' })).status).toBe(403);
    expect((await c.get('/accounts')).body.map((a: { username: string }) => a.username).sort()).toEqual(['demo.admin', 'demo.agency']);
    expect((await c.get('/audit')).body.filter((e: { entity_type: string }) => e.entity_type === 'user')).toEqual([]);
    // The real admin is unaffected
    expect((await real.get('/accounts')).body.length).toBe(6);
    expect((await real.post('/accounts', { username: 'x.user', display_name: 'x', role: 'admin' })).status).toBe(201);
    expect((await real.post('/accounts', { username: 'demo.admin', display_name: 'x', role: 'admin' })).status).toBe(400);
  });

  it('إيقاف العرض يعطّل الحسابين وجلساتهما، وإعادة تفعيله تعيدهما', async () => {
    app = await startTestApp({ demo: true });
    const c = client(app.base);
    await c.demo('admin');
    await syncDemoAccounts(app.accounts, app.repo, false);
    expect((await c.get('/projects')).status).toBe(401);
    expect((await c.demo('admin')).status).toBe(404);
    await syncDemoAccounts(app.accounts, app.repo, true);
    expect((await c.demo('admin')).status).toBe(200);
  });

  it('سقف المشاريع يوقف الإغراق، والاستعادة تعيد البيانات الأصلية', async () => {
    app = await startTestApp({ demo: true });
    const c = client(app.base);
    await c.demo('admin');
    const row = (i: number) => `X${i},اسم,جهة المياه,water,S01,2028-01-01,2028-01-02,`;
    const csv = (n: number) => ['project_id,project_name,agency,work_type,road_segment_id,start_date,end_date,notes', ...Array.from({ length: n }, (_, i) => row(i))].join('\n');
    expect((await c.post('/projects/import', { csv: csv(DEMO_MAX_PROJECTS) })).status).toBe(409);
    expect((await c.post('/projects/import', { csv: csv(2) })).status).toBe(201);
    expect((await c.post('/reset', { confirm: true })).body.imported).toBe(12);
    expect((await c.get('/projects')).body).toHaveLength(12);
  });
});

describe('وضع النشر العام', () => {
  it('كوكي Secure وترويسات الأمان وفحص الجاهزية', async () => {
    app = await startTestApp({ publicMode: true, demo: true });
    const res = await fetch(`${app.base}/auth/demo`, { method: 'POST', headers: { 'content-type': 'application/json', ...https() }, body: '{"role":"admin"}' });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(res.headers.get('set-cookie')).toMatch(/Secure/i);
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('strict-transport-security')).toBeTruthy();
    const health = await fetch(`${app.base}/health`);
    expect(await health.json()).toEqual({ ok: true });
    expect(health.headers.get('set-cookie')).toBeNull();
  });

  it('حد الدخول لكل زائر على حدة، والرد 429 مع Retry-After', async () => {
    app = await startTestApp({ publicMode: true, demo: true });
    const from = (ip: string) => fetch(`${app.base}/auth/demo`, { method: 'POST', headers: { 'content-type': 'application/json', ...https(ip) }, body: '{"role":"x"}' });
    for (let i = 0; i < 30; i++) expect((await from('203.0.113.7')).status).toBe(404);
    const blocked = await from('203.0.113.7');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await from('203.0.113.8')).status).toBe(404);
  });

  it('حد أسئلة المساعد لكل زائر، وزائران على الحساب نفسه لا يعطّل أحدهما الآخر', async () => {
    app = await startTestApp({ publicMode: true, demo: true });
    const a = client(app.base);
    const b = client(app.base);
    await a.demo('admin', https('203.0.113.1'));
    await b.demo('admin', https('203.0.113.2'));
    const ask = (c: typeof a, ip: string) => c.post('/assistant/ask', { question: 'ما أهم التنبيهات؟' }, https(ip));
    const [ra, rb] = await Promise.all([ask(a, '203.0.113.1'), ask(b, '203.0.113.2')]);
    expect([ra.status, rb.status]).toEqual([200, 200]);
    for (let i = 0; i < 29; i++) await ask(a, '203.0.113.1');
    expect((await ask(a, '203.0.113.1')).body.error).toContain('طلبات كثيرة');
  });

  it('لا يُرسل أي طلب إلى Gemini حتى لو ضُبط العميل، والردود موسومة بأنها تجريبية', async () => {
    const model = scriptedGemini(() => '{}');
    const gemini = { ...model, configuredModel: 'gemini-test-flash', resolveModel: async () => 'gemini-test-flash', listFlashModels: async () => [] };
    app = await startTestApp({ publicMode: true, demo: true, gemini, documentAi: model });
    const c = client(app.base);
    await c.demo('admin', https());
    const status = (await c.get('/assistant/status')).body;
    expect(status).toMatchObject({ mode: 'demo', model: null });
    expect(status.label).toContain('بدون ذكاء اصطناعي');
    const key = (await c.get('/conflicts')).body[0].key;
    const a = await c.post('/assistant/ask', { question: 'اشرح', ...(key ? { alert_key: key } : {}) }, https());
    expect(a.body).toMatchObject({ source: 'demo', model: null });
    expect((await c.get('/auth/me')).body.ai).toMatchObject({ enabled: false, provider: null, off: true });
    const up = await c.call('POST', '/documents', new TextEncoder().encode('نص'), { 'x-filename': 'a.txt', 'content-type': 'application/octet-stream' });
    expect(up.status).toBe(503);
    expect(model.calls).toHaveLength(0);
  });

  it('لا يبدأ دون تخزين دائم، ويستخدم قرص Railway إن وُجد', () => {
    expect(() => storagePaths({ TANASEQ_PUBLIC: '1' })).toThrow(/persistent storage/);
    const p = storagePaths({ TANASEQ_PUBLIC: '1', RAILWAY_VOLUME_MOUNT_PATH: '/data' });
    expect(p.dbPath).toBe(path.resolve('/data/tanaseq.db'));
    expect(p.privateDir).toBe(path.resolve('/data/private'));
    expect(storagePaths({}).dbPath).toMatch(/database[\\/]tanaseq\.db$/);
  });

  it('يرفض سر جلسات قصيرًا بدل تجاهله', () => {
    const old = { s: process.env.SESSION_SECRET, p: process.env.TANASEQ_PUBLIC };
    process.env.SESSION_SECRET = 'short';
    process.env.TANASEQ_PUBLIC = '1';
    try {
      expect(() => loadSessionSecret('unused-dir')).toThrow(/32/);
      expect(existsSync('unused-dir')).toBe(false);
    } finally {
      for (const [k, v] of [['SESSION_SECRET', old.s], ['TANASEQ_PUBLIC', old.p]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
});
