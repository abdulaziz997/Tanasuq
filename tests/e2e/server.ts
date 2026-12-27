import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';
import { E2E_PORT } from '../../playwright.config.js';
import { E2E_ACCOUNTS } from './accounts.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DB = `test-results/e2e-${E2E_PORT}.db`;
const PRIVATE = `test-results/e2e-private-${E2E_PORT}`;
const ENTRY = path.join(ROOT, 'dist/server/backend/index.js');
export const API = `http://127.0.0.1:${E2E_PORT}/api`;

let child: ChildProcess | null = null;

/**
 * يشغّل الخادم المبني على قاعدة E2E معزولة (لا تمس بيانات العرض).
 * fresh يحذف القاعدة وينشئ حسابات الاختبار. mock يفعّل مزوّد الاختبار الوهمي الموسوم في الواجهة.
 */
export async function startServer({ fresh, mock = true, extraEnv = {} }: { fresh: boolean; mock?: boolean; extraEnv?: Record<string, string> }) {
  const env = { ...process.env, TANASEQ_PORT: String(E2E_PORT), TANASEQ_DB: DB, TANASEQ_PRIVATE_DIR: PRIVATE, GEMINI_API_KEY: '', TANASEQ_DEMO: '', TANASEQ_PUBLIC: '', ...extraEnv };
  if (fresh) {
    for (const s of ['', '-wal', '-shm']) rmSync(path.join(ROOT, DB + s), { force: true });
    const r = spawnSync(process.execPath, ['--import', 'tsx', 'tests/e2e/seed-accounts.ts'], { cwd: ROOT, env, stdio: 'pipe' });
    if (r.status !== 0) throw new Error(`فشل إنشاء حسابات الاختبار: ${r.stderr.toString()}`);
  }
  child = spawn(process.execPath, [ENTRY], { cwd: ROOT, env: { ...env, TANASEQ_AI_MOCK: mock ? '1' : '' }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${API}/segments`);
      if (res.status === 401) return;
    } catch {
      /* لم يبدأ بعد */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('لم يبدأ الخادم خلال 10 ثوانٍ');
}

export async function stopServer() {
  if (!child) return;
  const proc = child;
  child = null;
  await new Promise<void>((resolve) => {
    proc.once('exit', () => resolve());
    proc.kill();
  });
}

const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

/** بلاطات الخريطة تُستبدل ببكسل شفاف: لا اعتماد على الإنترنت ولا تحميل بلاطات OSM بالجملة. */
export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      // رفض الخادم المقصود (4xx) يسجله المتصفح كسجل شبكة، وليس خطأ في الواجهة
      if (msg.type() === 'error' && !/the server responded with a status of 4\d\d/.test(msg.text())) errors.push(`${msg.text()} @ ${msg.location().url}`);
    });
    page.on('pageerror', (err) => errors.push(err.message));
    await use(errors);
  },
  page: async ({ page }, use) => {
    // البلاطات الحقيقية فقط عند التقاط صور العرض (E2E_REAL_TILES=1)؛ الاختبارات العادية لا تعتمد على الشبكة
    if (!process.env.E2E_REAL_TILES) await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
    await use(page);
  },
});

export { expect };

export async function login(page: Page, who: keyof typeof E2E_ACCOUNTS) {
  const a = E2E_ACCOUNTS[who];
  await page.goto('/');
  await page.getByLabel('اسم الدخول').fill(a.username);
  await page.getByLabel('كلمة المرور').fill(a.password);
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page.getByTestId('map-workspace')).toBeVisible();
}

/** رابط تنقل ظاهر (الشريط الجانبي على سطح المكتب أو السفلي/القائمة على الجوال) */
export function nav(page: Page, name: string) {
  return page.getByRole('link', { name, exact: true }).filter({ visible: true }).first();
}

/** معرّفات بطاقات المؤشرات ثابتة لا تتغير مع اللغة */
const KPI_IDS: Record<string, string> = { المشاريع: 'projects', 'مشاريع جهتي': 'projects', 'تعارضات عالية': 'high', 'فرص تنسيق': 'coordination', 'مشاريع متأثرة': 'affected' };
export async function kpi(page: Page, label: string) {
  return page.getByTestId(`kpi-${KPI_IDS[label] ?? label}`).locator('.font-display');
}
