import { afterEach, describe, expect, it } from 'vitest';
import { daysText, localized } from '../../shared/i18n.js';
import { WORK_TYPE_LABELS } from '../../shared/types.js';
import { withLang } from '../../backend/i18n.js';
import { client, PASSWORDS, startTestApp } from './helpers.js';

let app: Awaited<ReturnType<typeof startTestApp>> | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

const EN = { 'x-tanaseq-lang': 'en' };
const AR_RE = /[؀-ۿ]/;

describe('اللغة: العربية افتراضيًا والإنجليزية بترويسة الطلب', () => {
  it('السجلات ثنائية اللغة تتبع لغة السياق', () => {
    expect(WORK_TYPE_LABELS.water).toBe('مياه');
    expect(withLang('en', () => WORK_TYPE_LABELS.water)).toBe('Water');
    expect(withLang('en', () => Object.entries(WORK_TYPE_LABELS).length)).toBe(6);
    const r = localized({ a: 'أ' }, { a: 'A' });
    expect(withLang('en', () => ({ ...r }))).toEqual({ a: 'A' });
    expect(daysText(6, 'ar')).toBe('6 أيام');
    expect(daysText(1, 'en')).toBe('1 day');
  });

  it('نصوص التنبيهات والأخطاء وردود المساعد بالإنجليزية عند طلبها، دون تغيير القواعد أو الأرقام', async () => {
    app = await startTestApp();
    const c = client(app.base);
    await c.login('admin', PASSWORDS.admin);

    const ar = (await c.get('/conflicts')).body as { key: string; title: string; rule: string; overlap_days: number | null }[];
    const en = (await c.call('GET', '/conflicts', undefined, EN)).body as typeof ar;
    // Same rules, keys and numbers; only the text differs
    expect(en.map((a) => [a.key, a.rule, a.overlap_days])).toEqual(ar.map((a) => [a.key, a.rule, a.overlap_days]));
    const sim = en.find((a) => a.key === 'P01|P02|SIMULTANEOUS')!;
    expect(sim.title).toBe('Water and lighting overlap for 6 days');
    expect(ar.find((a) => a.key === 'P01|P02|SIMULTANEOUS')!.title).toBe('تداخل المياه والإنارة لمدة 6 أيام');
    for (const a of en) {
      expect(a.title).not.toMatch(AR_RE);
    }

    // Error messages
    const missing = await c.call('GET', '/projects/NOPE', undefined, EN);
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('Project NOPE not found.');
    expect((await c.get('/projects/NOPE')).body.error).toBe('المشروع NOPE غير موجود.');

    // Assistant: demo-mode status and its reply in English
    const status = await c.call('GET', '/assistant/status', undefined, EN);
    expect(status.body.label).toBe('Demo mode');
    const ans = await c.post('/assistant/ask', { question: 'Summarise' }, EN);
    expect(ans.status).toBe(200);
    expect(ans.body.summary).toMatch(/^You have \d+ alerts? in your scope/);
  });
});
