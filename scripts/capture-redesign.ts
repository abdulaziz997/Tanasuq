/**
 * Redesign screenshots (ivory + charcoal) on an isolated test database, checking the actually rendered font via CDP.
 * Does not touch demo data. Usage: npm run build, then npx tsx scripts/capture-redesign.ts
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { E2E_ACCOUNTS } from '../tests/e2e/accounts.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 3106;
const DB = 'test-results/redesign.db';
const OUT = path.join(ROOT, 'screenshots', 'redesign');
const base = `http://127.0.0.1:${PORT}`;

for (const s of ['', '-wal', '-shm']) rmSync(path.join(ROOT, DB + s), { force: true });
const env = { ...process.env, TANASEQ_PORT: String(PORT), TANASEQ_DB: DB, TANASEQ_PRIVATE_DIR: 'test-results/redesign-private', GEMINI_API_KEY: '' };
spawnSync(process.execPath, ['--import', 'tsx', 'tests/e2e/seed-accounts.ts'], { cwd: ROOT, env, stdio: 'inherit' });
const server = spawn(process.execPath, ['dist/server/backend/index.js'], { cwd: ROOT, env, stdio: 'ignore' });
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${base}/api/segments`)).status === 401) break;
  } catch {
    /* waiting */
  }
  await new Promise((r) => setTimeout(r, 100));
}
mkdirSync(OUT, { recursive: true });

async function login(page: Page, who: keyof typeof E2E_ACCOUNTS) {
  await page.goto(base + '/');
  await page.getByLabel('اسم الدخول').fill(E2E_ACCOUNTS[who].username);
  await page.getByLabel('كلمة المرور').fill(E2E_ACCOUNTS[who].password);
  await page.getByRole('button', { name: 'دخول' }).click();
  await page.getByTestId('map-workspace').waitFor();
}
const settle = (page: Page) => page.waitForLoadState('networkidle').then(() => page.waitForTimeout(700));

/** Fonts the browser actually rendered for an element (not just what CSS requested) */
async function renderedFonts(page: Page, selector: string) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  if (!nodeId) return null;
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  await cdp.detach();
  return fonts.map((f) => `${f.familyName} (${f.glyphCount})`).join(', ');
}

const report: string[] = [];
async function checkFonts(page: Page, label: string, selectors: Record<string, string>) {
  for (const [name, sel] of Object.entries(selectors)) {
    const fonts = await renderedFonts(page, sel);
    report.push(`${label} | ${name} | ${fonts ?? 'غير موجود'}`);
  }
}

const browser = await chromium.launch();
try {
  for (const [w, h] of [
    [1920, 1080],
    [1366, 768],
  ] as const) {
    const tag = `${w}x${h}`;
    const page = await browser.newPage({ viewport: { width: w, height: h }, locale: 'ar-SA' });
    await page.goto(base + '/');
    await settle(page);
    await page.screenshot({ path: path.join(OUT, `${tag}-01-login.png`) });
    if (w === 1920) await checkFonts(page, 'login', { 'شعار تناسق': '[data-testid="brand-name"]', 'عنوان الدخول': '#login-title', 'زر الدخول': 'button[type=submit]', 'تسمية الحقل': 'label' });
    await login(page, 'admin');
    await settle(page);
    await page.screenshot({ path: path.join(OUT, `${tag}-02-map.png`) });
    if (w === 1920)
      await checkFonts(page, 'map', {
        'شعار الشريط العلوي': 'header a span.font-display',
        'عنوان لوحة التنسيق': '#board-title',
        'رقم مؤشر': '[data-testid^="kpi-"] .font-display',
        'بطاقة تنبيه': '[data-testid="review-queue"] button span.text-ink',
        'مفتاح الخريطة': '#legend-title',
      });
    await page.getByTestId('review-queue').getByRole('button').first().click();
    await settle(page);
    await page.screenshot({ path: path.join(OUT, `${tag}-03-map-alert.png`) });
    if (w === 1920) await checkFonts(page, 'detail', { 'عنوان اللوحة': '#detail-title', 'زر جرّب حلًا': '[data-testid="detail-actions"] button' });
    await page.goto(base + '/#/projects');
    await settle(page);
    await page.screenshot({ path: path.join(OUT, `${tag}-04-projects.png`) });
    if (w === 1920) await checkFonts(page, 'projects', { 'رأس الجدول': '[data-testid="projects-table"] th', 'صف الجدول': '[data-testid="projects-table"] tbody td a', 'تاريخ': '[data-testid="projects-table"] tbody bdi' });
    await page.goto(base + '/#/alerts');
    await settle(page);
    await page.screenshot({ path: path.join(OUT, `${tag}-05-alerts.png`) });
    await page.goto(base + '/#/assistant');
    await settle(page);
    await page.getByRole('button', { name: 'لخّص الوضع' }).click();
    await page.getByTestId('assistant-reply').first().waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `${tag}-06-assistant.png`) });
    if (w === 1920) await checkFonts(page, 'assistant', { 'رد المساعد': '[data-testid="assistant-reply"] p', 'حقل السؤال': '#assistant-input' });
    await page.close();
  }
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'ar-SA', isMobile: true, hasTouch: true });
  await login(mobile, 'admin');
  await settle(mobile);
  await mobile.screenshot({ path: path.join(OUT, '390-01-map.png') });
  await mobile.goto(base + '/#/?key=' + encodeURIComponent('P01|P02|SIMULTANEOUS') + '&segment=S01');
  await settle(mobile);
  await mobile.screenshot({ path: path.join(OUT, '390-02-map-alert.png') });
  await mobile.goto(base + '/#/projects');
  await settle(mobile);
  await mobile.screenshot({ path: path.join(OUT, '390-03-projects.png') });
} finally {
  await browser.close();
  server.kill();
}
writeFileSync(path.join(OUT, 'font-check.txt'), report.join('\n') + '\n', 'utf8');
console.log(report.join('\n'));
console.log('saved to', OUT);
