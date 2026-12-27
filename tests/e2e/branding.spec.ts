import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { E2E_ACCOUNTS } from './accounts.js';
import { expect, startServer, stopServer, test } from './server.js';

/** Only the Tanaseq logo appears in the header and sign-in page, without crowding search or account or leaving the screen. */
test.beforeAll(() => startServer({ fresh: true, mock: false }));
test.afterAll(() => stopServer());

const OUT = 'screenshots/branding';
mkdirSync(OUT, { recursive: true });

async function checkLogo(page: Page, scope: string) {
  await expect(page.locator(`${scope} [data-testid="brand-logo"]`).first()).toBeVisible();
  // No logo of any external organization
  await expect(page.locator(`${scope} img:not(.leaflet-tile)`)).toHaveCount(0);
}
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function signIn(page: Page) {
  const a = E2E_ACCOUNTS.admin;
  await page.locator('input[name=username]').fill(a.username);
  await page.locator('input[name=password]').fill(a.password);
  await page.locator('form button[type=submit]').click();
  await expect(page.getByTestId('map-workspace')).toBeVisible();
}

/** Header elements stay on screen and do not overlap: brand, search, language, account */
async function headerFits(page: Page) {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const rect = (sel: string) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
    const brand = rect('header [data-testid="brand-logo"]');
    const search = rect('header button[aria-keyshortcuts]');
    const lang = rect('header [data-testid="lang-toggle"]');
    const overlap = (a: DOMRect | null, b: DOMRect | null) => !!a && !!b && a.left < b.right - 1 && b.left < a.right - 1;
    const outside = [...document.querySelectorAll('header *')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && getComputedStyle(el).visibility !== 'hidden' && (r.left < -1 || r.right > w + 1);
    }).length;
    return {
      outside,
      overlaps: [overlap(brand, search), overlap(search, lang)],
      searchWidth: search?.width ?? 0,
      scroll: document.documentElement.scrollWidth - w,
    };
  });
}

for (const [width, height] of [
  [1440, 900],
  [768, 1000],
  [390, 844],
  [360, 740],
] as const) {
  test(`الشعار في الرأس وصفحة الدخول بالعربية والإنجليزية على ${width}px`, async ({ page, consoleErrors }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await checkLogo(page, 'body');
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${OUT}/ar-login-${width}.png` });
    await page.getByTestId('lang-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await checkLogo(page, 'body');
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${OUT}/en-login-${width}.png` });
    await page.getByTestId('lang-toggle').click();

    await signIn(page);
    for (const lang of ['ar', 'en']) {
      await checkLogo(page, 'header');
      const fit = await headerFits(page);
      expect(fit.outside).toBe(0);
      expect(fit.overlaps).toEqual([false, false]);
      expect(fit.scroll).toBeLessThanOrEqual(0);
      // Search stays clickable (at least an icon button on mobile)
      expect(fit.searchWidth).toBeGreaterThanOrEqual(width < 420 ? 40 : 200);
      await page.locator('header').screenshot({ path: `${OUT}/${lang}-header-${width}.png` });
      if (lang === 'ar') await page.getByTestId('lang-toggle').click();
    }
    await page.getByTestId('lang-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    expect(consoleErrors).toEqual([]);
  });
}
