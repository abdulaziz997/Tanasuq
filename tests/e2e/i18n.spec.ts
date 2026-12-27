import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { E2E_ACCOUNTS } from './accounts.js';
import { expect, startServer, stopServer, test } from './server.js';

test.beforeAll(() => startServer({ fresh: true, mock: false }));
test.afterAll(() => stopServer());

const OUT = 'screenshots/i18n';
mkdirSync(OUT, { recursive: true });
const shot = async (page: Page, name: string) => {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
const AR = /[؀-ۿ]/;

async function signIn(page: Page, submit: string) {
  const a = E2E_ACCOUNTS.admin;
  await page.locator('input[name=username]').fill(a.username);
  await page.locator('input[name=password]').fill(a.password);
  await page.getByRole('button', { name: submit, exact: true }).click();
  await expect(page.getByTestId('map-workspace')).toBeVisible();
}

/** Unintentionally clipped (truncate) text: fixed UI elements only, not user data */
const clipped = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.truncate')]
      .filter((el) => el.offsetParent !== null && el.scrollWidth > el.clientWidth + 1 && !el.closest('[data-user-text]'))
      .map((el) => el.textContent?.trim().slice(0, 60)),
  );

test('رحلة كاملة بالعربية ثم بالإنجليزية: الدخول، الخريطة، تنبيه، المشاريع، المساعد، التقرير', async ({ page, consoleErrors }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---------- Arabic (default) ----------
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.getByTestId('brand-name')).toHaveText('تناسق');
  await shot(page, 'ar-01-login');
  await signIn(page, 'دخول');
  await page.locator('header').screenshot({ path: `${OUT}/ar-02-header.png` });
  await shot(page, 'ar-03-map');
  await page.getByTestId('review-queue').getByRole('button', { name: /تداخل المياه والإنارة/ }).click();
  const panel = page.getByTestId('detail-panel');
  await expect(panel).toContainText('سبب التعارض');
  expect(await panel.evaluate((d) => d.getAnimations().map((a) => (a as CSSAnimation).animationName))).toContain('panel-in');
  await panel.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
  expect((await panel.boundingBox())!.x).toBeLessThan(400); // Left
  await shot(page, 'ar-04-map-alert');
  await page.goto('/#/projects');
  await expect(page.getByRole('heading', { level: 1, name: 'المشاريع' })).toBeVisible();
  await page.goto('/#/assistant');
  await page.getByRole('button', { name: 'لخّص الوضع' }).click();
  await expect(page.getByTestId('assistant-reply').first()).toContainText('لديك');
  await page.goto('/#/report?key=' + encodeURIComponent('P01|P02|SIMULTANEOUS'));
  await expect(page.getByTestId('report')).toContainText('تقرير تنسيق');

  // ---------- Switching to English from the top bar ----------
  await page.goto('/#/');
  await page.getByTestId('lang-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByTestId('brand-name')).toHaveText('Tanaseq');
  await expect(page.getByTestId('lang-toggle')).toContainText('العربية');
  await expect(page.getByTestId('review-queue')).toContainText('Water and lighting overlap for 6 days');
  await page.locator('header').screenshot({ path: `${OUT}/en-02-header.png` });
  await shot(page, 'en-03-map');
  // In English the floating panel is on the right and slides in from the right
  await page.getByTestId('review-queue').getByRole('button', { name: /Water and lighting/ }).click();
  await expect(panel).toContainText('Cause of the conflict');
  await expect(panel).toContainText('Conflicting projects');
  await expect(panel).toContainText('Suggested action');
  expect(await panel.evaluate((d) => d.getAnimations().map((a) => (a as CSSAnimation).animationName))).toContain('panel-in-ltr');
  await panel.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
  const pb = (await panel.boundingBox())!;
  expect(pb.x + pb.width).toBeGreaterThan(1440 - 120); // Right
  // System text in English; names entered by the user stay as is
  const staticText = await panel.locator('h3').allTextContents();
  for (const t of staticText) expect(t).not.toMatch(AR);
  await shot(page, 'en-04-map-alert');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  await page.goto('/#/projects');
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
  await expect(page.getByTestId('projects-table')).toContainText('Type / excavation');
  await shot(page, 'en-05-projects');

  await page.goto('/#/alerts');
  await expect(page.getByRole('heading', { level: 1, name: 'Alerts' })).toBeVisible();
  await page.getByTestId('alert-card').first().getByRole('button').first().click();
  await expect(page.getByTestId('alert-detail')).toContainText('Follow-up');

  await page.goto('/#/assistant');
  await expect(page.getByTestId('assistant-status')).toContainText('Demo mode');
  await page.getByRole('button', { name: 'Summarise the situation' }).click();
  await expect(page.getByTestId('assistant-reply').first()).toContainText('You have');
  await shot(page, 'en-06-assistant');

  await page.goto('/#/report?key=' + encodeURIComponent('P01|P02|SIMULTANEOUS'));
  await expect(page.getByTestId('report')).toContainText('Coordination report: Water and lighting overlap for 6 days');
  await expect(page.getByTestId('report')).toContainText('Projects involved and constraints');

  // Server validation messages in English
  await page.goto('/#/projects?new=1');
  const form = page.getByRole('dialog', { name: 'Add project' });
  await form.getByRole('button', { name: 'Add project' }).click();
  await expect(form).toContainText('Project ID is required.');
  await page.keyboard.press('Escape');

  // ---------- The choice persists after refresh, sign-out and sign-in ----------
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.goto('/#/');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await shot(page, 'en-01-login');
  await signIn(page, 'Sign in');
  await expect(page.getByTestId('brand-name')).toHaveText('Tanaseq');

  // ---------- Back to Arabic ----------
  await page.getByTestId('lang-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('brand-name')).toHaveText('تناسق');
  expect(consoleErrors).toEqual([]);
});

for (const width of [390, 768, 1366]) {
  test(`الإنجليزية على ${width}px: لا تمرير أفقي ولا نصوص واجهة مقصوصة`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    await page.goto('/');
    await page.getByTestId('lang-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await signIn(page, 'Sign in');
    const problems: string[] = [];
    for (const p of ['/', '/projects', '/alerts', '/assistant', '/audit', '/accounts', '/account', '/about', '/projects/view?id=P01']) {
      await page.goto(`/#${p}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(250);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`${p}: horizontal overflow ${overflow}px`);
      for (const t of await clipped(page)) problems.push(`${p}: clipped “${t}”`);
      // Top bar elements stay within the screen
      const outside = await page.evaluate(() => {
        const w = document.documentElement.clientWidth;
        return [...document.querySelectorAll('header *')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && getComputedStyle(el).visibility !== 'hidden' && (r.left < -1 || r.right > w + 1);
          })
          .map((el) => `${el.tagName}.${String(el.getAttribute('class') ?? '').slice(0, 30)} [${Math.round(el.getBoundingClientRect().left)},${Math.round(el.getBoundingClientRect().right)}] ${(el.textContent ?? '').trim().slice(0, 30)}`);
      });
      for (const t of outside) problems.push(`${p}: header overflow “${t}”`);
    }
    if (width === 390) await shot(page, 'en-390-project');
    expect(problems).toEqual([]);
  });
}
