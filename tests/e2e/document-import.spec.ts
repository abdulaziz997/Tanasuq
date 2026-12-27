import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { E2E_ACCOUNTS } from './accounts.js';
import { API, expect, startServer, stopServer, test } from './server.js';

/**
 * "Add a project from a document" journey in the browser on an isolated E2E database.
 * Analysis here uses the labelled mock test provider (no network, no Gemini); the live Gemini test is npm run eval:extraction.
 */
test.beforeAll(() => startServer({ fresh: true, mock: true }));
test.afterAll(() => stopServer());

const OUT = 'screenshots/documents';
mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(import.meta.dirname, '../..');

const LETTER =
  'خطاب جهة المياه\n\n' +
  'اسم المشروع: تمديد خط مياه للحي. الجهة: جهة المياه. نوع العمل: مياه. يتطلب حفرًا: نعم. ' +
  'الموقع: بجوار المدرسة. البداية: 2027-03-04. النهاية: 2027-03-12. جميع المعلومات افتراضية لغرض تجربة النظام.';

async function signIn(page: Page, who: keyof typeof E2E_ACCOUNTS) {
  const a = E2E_ACCOUNTS[who];
  await page.goto('/');
  await page.locator('input[name=username]').fill(a.username);
  await page.locator('input[name=password]').fill(a.password);
  await page.locator('form button[type=submit]').click();
  await expect(page.getByTestId('map-workspace')).toBeVisible();
}
const apiCount = (page: Page, url: string) => page.evaluate(async (u) => ((await (await fetch(u)).json()) as unknown[]).length, `${API}${url}`);

test('رفع ← استخراج ← مراجعة وتعديل ← معاينة ← حفظ ← ظهور المشروع والتنبيه', async ({ page, consoleErrors }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, 'water');
  const before = { projects: await apiCount(page, '/projects'), alerts: await apiCount(page, '/conflicts') };

  await page.goto('/#/projects/import-document');
  await expect(page.getByRole('heading', { level: 1, name: 'إضافة مشروع من مستند' })).toBeVisible();
  await page.getByLabel('ملف المستند').setInputFiles({ name: 'water_letter.txt', mimeType: 'text/plain', buffer: Buffer.from(LETTER, 'utf8') });
  await page.screenshot({ path: `${OUT}/ar-01-upload.png` });
  await page.getByTestId('document-analyze').click();

  // Review: fields found in the text are filled; a segment not stated explicitly stays empty and required
  await expect(page.getByLabel('اسم المشروع')).toHaveValue('تمديد خط مياه للحي');
  await expect(page.getByLabel('نوع العمل')).toHaveValue('water');
  await expect(page.getByLabel('يتطلب حفرًا')).toHaveValue('yes');
  await expect(page.getByLabel('تاريخ البداية')).toHaveValue('2027-03-04');
  const segment = page.getByLabel(/مقطع الطريق/);
  await expect(segment).toHaveValue('');
  await expect(page.getByTestId('draft-missing')).toContainText('مقطع الطريق');
  await expect(page.getByLabel('الموقع كما ورد')).toHaveValue('بجوار المدرسة');
  // No automatic saving
  expect(await apiCount(page, '/projects')).toBe(before.projects);
  await page.screenshot({ path: `${OUT}/ar-02-review.png`, fullPage: true });

  // Edit: a clearer name, and choosing the segment manually
  await page.getByLabel('اسم المشروع').fill('تمديد خط مياه لحي المدرسة');
  await segment.selectOption('S04');
  await expect(page.getByTestId('draft-missing')).toHaveCount(0);
  await page.getByRole('button', { name: 'معاينة التنبيهات' }).click();
  // P07 (water) on S04 from 2027-03-01 to 2027-03-10 → 7-day overlap
  await expect(page.getByTestId('draft-preview')).toContainText('P07');
  await page.screenshot({ path: `${OUT}/ar-03-preview.png`, fullPage: true });
  expect(await apiCount(page, '/projects')).toBe(before.projects);

  await page.getByRole('button', { name: 'حفظ المشروع' }).click();
  await expect(page.getByText('أُضيف المشروع P13 من المستند')).toBeVisible();
  await expect(page.getByTestId('projects-table')).toContainText('تمديد خط مياه لحي المدرسة');
  expect(await apiCount(page, '/projects')).toBe(before.projects + 1);
  expect(await apiCount(page, '/conflicts')).toBe(before.alerts + 1);

  // The new alert appears in the map list
  await page.goto('/#/');
  await expect(page.getByTestId('review-queue')).toContainText('P13');
  await page.screenshot({ path: `${OUT}/ar-04-map-alert.png` });
  expect(consoleErrors).toEqual([]);
});

test('ملف ممسوح: حالة القراءة الضوئية ورسالة واضحة عند تعذّرها دون بيانات بديلة، وإعادة المحاولة', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, 'water');
  const drafts = await page.evaluate(async (u) => ((await (await fetch(u)).json()) as unknown[]).length, `${API}/drafts`);
  await page.goto('/#/projects/import-document');
  await page.getByLabel('ملف المستند').setInputFiles({ name: 'E_scanned_water_letter.pdf', mimeType: 'application/pdf', buffer: readFileSync(path.join(ROOT, 'demo_documents/E_scanned_water_letter.pdf')) });
  await page.getByTestId('document-analyze').click();
  await expect(page.getByTestId('document-ocr-note')).toContainText('ممسوح ضوئيًا');
  // The mock provider does not read scans: clear message, and the uploaded document remains for re-analysis
  await expect(page.getByTestId('document-error')).toContainText('لا يقرأ الملفات الممسوحة');
  await expect(page.getByTestId('document-error')).toContainText('لم يُنشأ أي مشروع');
  await expect(page.getByTestId('document-analyze')).toHaveText(/أعد التحليل/);
  expect(await page.evaluate(async (u) => ((await (await fetch(u)).json()) as unknown[]).length, `${API}/drafts`)).toBe(drafts);
  await page.screenshot({ path: `${OUT}/ar-05-scan-error.png` });
});

test('بالإنجليزية: الصفحة LTR ونصوصها ورسائلها مترجمة', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, 'water');
  await page.getByTestId('lang-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.goto('/#/projects/import-document');
  await expect(page.getByRole('heading', { level: 1, name: 'Add a project from a document' })).toBeVisible();
  await page.getByLabel('Document file').setInputFiles({ name: 'letter.txt', mimeType: 'text/plain', buffer: Buffer.from(LETTER, 'utf8') });
  await page.getByTestId('document-analyze').click();
  await expect(page.getByLabel('Requires excavation')).toHaveValue('yes');
  await expect(page.getByTestId('draft-missing')).toContainText('Complete before saving: Road segment');
  // Document data stays as received (Arabic)
  await expect(page.getByLabel('Project name')).toHaveValue('تمديد خط مياه للحي');
  await page.screenshot({ path: `${OUT}/en-01-review.png`, fullPage: true });
  // Unsupported type rejected with an English message
  await page.goto('/#/projects/import-document');
  await page.getByLabel('Document file').setInputFiles({ name: 'tool.exe', mimeType: 'application/octet-stream', buffer: Buffer.from([0x4d, 0x5a, 0x90, 0]) });
  await page.getByTestId('document-analyze').click();
  await expect(page.getByTestId('document-error')).toContainText('Unsupported file type');
  await page.getByTestId('lang-toggle').click();
});

test('على الجوال: صفحة المراجعة دون تمرير أفقي', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, 'water');
  await page.goto('/#/projects/import-document');
  await page.getByLabel('ملف المستند').setInputFiles({ name: 'letter.txt', mimeType: 'text/plain', buffer: Buffer.from(LETTER, 'utf8') });
  await page.getByTestId('document-analyze').click();
  await expect(page.getByLabel('اسم المشروع')).toHaveValue('تمديد خط مياه للحي');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${OUT}/ar-390-review.png`, fullPage: true });
});
