import { expect, kpi, login, nav, startServer, stopServer, test } from './server.js';

// The server as it runs on Railway: public mode behind an HTTPS proxy (the proxy adds the header)
// Fake key: its presence does not enable Gemini in the public version
const PUBLIC = { TANASEQ_PUBLIC: '1', TANASEQ_DEMO: '1', GEMINI_API_KEY: 'not-a-real-key' };
test.use({ extraHTTPHeaders: { 'x-forwarded-proto': 'https' } });

test.afterAll(() => stopServer());

test('جرّب كمسؤول: خريطة وتنبيهات، والحسابات محمية', async ({ page, consoleErrors }) => {
  await startServer({ fresh: true, extraEnv: PUBLIC });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByTestId('demo-login')).toBeVisible();
  await expect(page.getByText('npm run setup:accounts')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screens/demo-login-ar.png' });
  await page.getByRole('button', { name: 'جرّب كمسؤول' }).click();
  await expect(page.getByTestId('map-workspace')).toBeVisible();
  await expect(await kpi(page, 'المشاريع')).toHaveText('12');
  await nav(page, 'الحسابات').click();
  const table = page.getByTestId('accounts-table');
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await table.getByRole('button', { name: 'كلمة مرور مؤقتة' }).first().click();
  await expect(page.getByText('موقوفة في العرض العام')).toBeVisible();
  await page.goto('/#/projects/import-document');
  await expect(page.getByText('تحليل المستندات موقوف في النسخة العامة')).toBeVisible();
  await page.goto('/#/assistant');
  await expect(page.getByTestId('assistant-status')).toHaveText('وضع العرض (بدون ذكاء اصطناعي)');
  await page.getByRole('button', { name: 'لخّص الوضع' }).click();
  await expect(page.getByTestId('assistant-reply')).toHaveAttribute('data-source', 'demo');
  await expect(page.getByTestId('assistant-reply')).toContainText('رد تجريبي وليس ذكاءً اصطناعيًا');
  await page.screenshot({ path: 'test-results/screens/public-assistant-ar.png' });
  await page.waitForLoadState('networkidle');
  expect(consoleErrors).toEqual([]);
  await page.goto('about:blank');
  // The session survives a server restart (redeploy) because it is stored in the database on disk
  await stopServer();
  await startServer({ fresh: false, extraEnv: PUBLIC });
  await page.goto('/');
  await expect(page.getByTestId('map-workspace')).toBeVisible();
});

test('Try as Agency User: واجهة إنجليزية ونطاق جهة واحدة، والأزرار داخل البطاقة على الجوال', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'التبديل إلى الإنجليزية' }).click();
  const btn = page.getByRole('button', { name: 'Try as Agency User' });
  await btn.scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Try as Admin' })).toBeVisible();
  // Every button stays inside the sign-in card
  const card = (await page.locator('form').boundingBox())!;
  for (const name of ['Try as Admin', 'Try as Agency User']) {
    const b = (await page.getByRole('button', { name }).boundingBox())!;
    expect(b.x).toBeGreaterThan(card.x);
    expect(b.x + b.width).toBeLessThan(card.x + card.width);
  }
  await page.screenshot({ path: 'test-results/screens/demo-login-en-390.png' });
  await btn.click();
  await expect(page.getByTestId('map-workspace')).toBeVisible();
  await expect(await kpi(page, 'مشاريع جهتي')).toHaveText('3');
  expect(consoleErrors).toEqual([]);
});

test('الدخول بكلمة المرور يعمل كما هو في وضع النشر العام', async ({ page }) => {
  await login(page, 'water');
});

test('دون تفعيل العرض لا تظهر الأزرار', async ({ page }) => {
  await stopServer();
  await startServer({ fresh: false });
  await page.goto('/');
  await expect(page.getByText('npm run setup:accounts')).toBeVisible();
  await expect(page.getByTestId('demo-login')).toHaveCount(0);
});
