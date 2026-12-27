import { ApiError } from '@google/genai';
import { afterEach, describe, expect, it } from 'vitest';
import { createRateLimiter, validateAnswer } from '../../backend/ai/coordinator.js';
import { pickFlashModel, type GeminiClient } from '../../backend/ai/gemini.js';
import { client, PASSWORDS, startTestApp } from './helpers.js';

type Call = { system: string; prompt: string };
function fakeGemini(reply: (c: Call) => string | Error): GeminiClient & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    configuredModel: 'gemini-test-flash',
    listFlashModels: async () => ['gemini-test-flash'],
    resolveModel: async () => 'gemini-test-flash',
    async generateJson({ system, prompt }) {
      calls.push({ system, prompt });
      const r = reply({ system, prompt });
      if (r instanceof Error) throw r;
      return { text: r, model: 'gemini-test-flash' };
    },
  };
}
const ok = JSON.stringify({ summary: 'P01 وP02 متداخلان 6 أيام.', points: ['البديل الأول يزيل التداخل.'], steps: ['تواصل مع جهة الإنارة.'], project_ids: ['P01', 'P02'] });

let app: Awaited<ReturnType<typeof startTestApp>> | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
async function as(user: keyof typeof PASSWORDS, gemini: GeminiClient | null) {
  app ??= await startTestApp({ gemini });
  const c = client(app.base);
  await c.login(user, PASSWORDS[user]);
  return c;
}
const ALERT = 'P01|P02|SIMULTANEOUS';
const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

describe('مساعد التنسيق عبر Gemini', () => {
  it('يرسل سياق التنبيه ومشروعيه والبدائل المحسوبة فقط، ويعيد ردًا منظمًا بمعرفات المشاريع', async () => {
    const g = fakeGemini(() => ok);
    const c = await as('admin', g);
    expect((await c.get('/assistant/status')).body).toMatchObject({ mode: 'gemini', label: 'المساعد متصل' });
    const r = await c.post('/assistant/ask', { question: 'قارن البدائل', alert_key: ALERT });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ source: 'gemini', model: 'gemini-test-flash', project_ids: ['P01', 'P02'] });
    expect(r.body.options.length).toBeGreaterThan(0);
    const prompt = g.calls[0]!.prompt;
    expect(prompt).toContain('P01');
    expect(prompt).toContain('P02');
    // No other projects or alerts in the context
    for (const other of ['P03', 'P05', 'P07', 'P12']) expect(prompt).not.toContain(other);
    expect(g.calls[0]!.system).toContain('لا تستطيع إضافة أو تعديل أو حذف');
  });

  it('رد يذكر مشروعًا خارج السياق يُرفض ويُستبدل بوضع العرض', async () => {
    const bad = JSON.stringify({ summary: 'انقل P09 إلى مارس.', points: [], steps: [], project_ids: ['P09'] });
    const c = await as('admin', fakeGemini(() => bad));
    const r = await c.post('/assistant/ask', { question: 'ماذا أفعل؟', alert_key: ALERT });
    expect(r.body.source).toBe('demo');
    expect(r.body.notice).toContain('خارج السياق');
    expect(r.body.summary).not.toContain('P09');
  });

  it('خطأ 429 من Gemini: رد من وضع العرض، ثم تبقى الحالة «وضع العرض» دون طلبات جديدة للخدمة', async () => {
    const g = fakeGemini(() => new ApiError({ message: '{"error":{"code":429,"details":[{"retryDelay":"40s"}]}}', status: 429 }));
    const c = await as('admin', g);
    const r = await c.post('/assistant/ask', { question: 'اشرح', alert_key: ALERT });
    expect(r.body).toMatchObject({ source: 'demo' });
    expect(r.body.notice).toContain('حد الطلبات');
    expect((await c.get('/assistant/status')).body).toMatchObject({ mode: 'demo', label: 'وضع العرض' });
    await wait(3100);
    await c.post('/assistant/ask', { question: 'مرة أخرى', alert_key: ALERT });
    expect(g.calls).toHaveLength(1);
  });

  it('دون مفتاح: وضع العرض بردود ثابتة مبنية على بيانات المحرك', async () => {
    const c = await as('admin', null);
    expect((await c.get('/assistant/status')).body).toMatchObject({ mode: 'demo', label: 'وضع العرض' });
    const r = await c.post('/assistant/ask', { question: 'قارن البدائل', alert_key: ALERT });
    expect(r.body.source).toBe('demo');
    expect(r.body.summary).toContain('تداخل المياه والإنارة');
    expect(r.body.points.join(' ')).toContain('أفضل بديل محسوب');
    expect(r.body.project_ids).toEqual(['P01', 'P02']);
  });

  it('حد طول السؤال، ومنع الطلبات المتكررة، والصلاحيات', async () => {
    const water = await as('water', fakeGemini(() => ok));
    const long = await water.post('/assistant/ask', { question: 'س'.repeat(501) });
    expect(long.status).toBe(400);
    expect((await water.post('/assistant/ask', { question: 'لخّص' })).status).toBe(200);
    const again = await water.post('/assistant/ask', { question: 'لخّص' });
    expect(again.status).toBe(429);
    expect(again.body.error).toContain('انتظر');
    // An alert that does not concern the water agency is not visible
    await wait(3100);
    expect((await water.post('/assistant/ask', { question: 'اشرح', alert_key: 'P03|P04|REWORK_RISK' })).status).toBe(404);
  });
});

describe('أدوات المساعد', () => {
  it('validateAnswer يرفض JSON غير صالح ويقبل المعرفات الموجودة فقط', () => {
    expect(() => validateAnswer('not json', new Set(['P01']))).toThrow();
    expect(validateAnswer(ok, new Set(['P01', 'P02'])).project_ids).toEqual(['P01', 'P02']);
    expect(() => validateAnswer(ok, new Set(['P01']))).toThrow(/P02/);
  });

  it('محدد الطلبات: طلب واحد قيد التنفيذ وفاصل أدنى وحد في الدقيقة', () => {
    let t = 0;
    const lim = createRateLimiter(() => t);
    const release = lim.acquire(1);
    expect(() => lim.acquire(1)).toThrow(/قيد المعالجة/);
    release();
    expect(() => lim.acquire(1)).toThrow(/قبل لحظات/);
    for (let i = 0; i < 5; i++) {
      t += 4000;
      lim.acquire(1)();
    }
    t += 4000;
    expect(() => lim.acquire(1)).toThrow(/الدقيقة/);
    expect(() => lim.acquire(2)).not.toThrow();
  });

  it('اختيار نموذج Flash: الأحدث المستقر دون lite أو image', () => {
    expect(pickFlashModel(['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-flash-image', 'gemini-3-flash-preview'])).toBe('gemini-3-flash-preview');
    expect(pickFlashModel(['gemini-2.5-flash', 'gemini-2.5-flash-preview-05-20'])).toBe('gemini-2.5-flash');
    expect(pickFlashModel(['gemini-pro'])).toBeNull();
  });
});
