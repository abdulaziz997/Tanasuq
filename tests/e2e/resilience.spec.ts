import { mkdirSync } from 'node:fs';
import { expect, login, nav, startServer, stopServer, test } from './server.js';

test.describe('بلا AI وأعطال', () => {
  test.beforeAll(() => startServer({ fresh: true, mock: false }));
  test.afterAll(() => stopServer());

  test('دون مفتاح Gemini: المساعد في وضع العرض، وتحليل المستندات غير متاح، والوظائف الحتمية تعمل', async ({ page, consoleErrors }) => {
    await login(page, 'admin');
    await page.goto('/#/assistant');
    const status = page.getByTestId('assistant-status');
    await expect(status).toHaveText('وضع العرض');
    await expect(page.getByTestId('assistant')).not.toContainText('ANTHROPIC');
    await page.getByRole('button', { name: 'لخّص الوضع' }).click();
    const reply = page.getByTestId('assistant-reply');
    await expect(reply).toHaveAttribute('data-source', 'demo');
    await expect(reply).toContainText('لديك 3 تنبيهات');
    await expect(reply.getByTestId('assistant-sources')).toContainText('P01');

    // من التنبيه: «جرّب حلًا» ثم شرح البدائل المحسوبة
    await page.goto('/#/alerts');
    await page.getByTestId('alert-card').filter({ hasText: 'تداخل المياه والإنارة' }).getByRole('button').first().click();
    await page.getByTestId('alert-detail').getByRole('button', { name: 'جرّب حلًا' }).click();
    const drawer = page.getByRole('dialog', { name: 'جرّب حلًا' });
    await page.waitForTimeout(1600); // فاصل منع الطلبات المتكررة
    await drawer.getByRole('button', { name: 'اشرح البدائل وقارن بينها' }).click();
    const explained = drawer.getByTestId('options-explain').getByTestId('assistant-reply');
    await expect(explained).toContainText('أفضل بديل محسوب: نقل P02');
    await expect(explained.getByTestId('assistant-sources')).toHaveText(/P01.*P02/);
    await page.keyboard.press('Escape');
    expect(consoleErrors).toEqual([]);
    await page.goto('/#/projects/import-document');
    await expect(page.getByTestId('document-ai-unavailable')).toBeVisible();
    await expect(page.getByRole('button', { name: 'ارفع وحلّل' })).toHaveCount(0);
    await page.getByRole('link', { name: 'إضافة مشروع يدويًا' }).click();
    await expect(page.getByRole('dialog', { name: 'إضافة مشروع' })).toBeVisible();
  });

  test('التنقل الداخلي: رجوع وتقدم وروابط مباشرة دون إعادة تحميل، والفلاتر محفوظة', async ({ page }) => {
    await login(page, 'admin');
    const marker = await page.evaluate(() => ((window as unknown as { __spa: number }).__spa = Date.now()));
    await nav(page, 'المشاريع').click();
    await page.getByLabel('نوع المشروع').selectOption('asphalt');
    await expect(page.getByTestId('result-count')).toHaveText('2 من 12 مشروع');
    await page.getByTestId('projects-table').getByRole('link', { name: 'سفلتة الطريق' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'سفلتة الطريق' })).toBeVisible();
    await page.goBack();
    await expect(page.getByLabel('نوع المشروع')).toHaveValue('asphalt');
    await expect(page.getByTestId('result-count')).toHaveText('2 من 12 مشروع');
    await page.goForward();
    await expect(page.getByRole('heading', { level: 1, name: 'سفلتة الطريق' })).toBeVisible();
    // لم تُعد الصفحة تحميلها كاملة
    expect(await page.evaluate(() => (window as unknown as { __spa?: number }).__spa)).toBe(marker);
    // رابط مباشر لعدد التنبيهات
    await page.goto('/#/alerts?project=P03');
    await expect(page.getByTestId('alert-card')).toHaveCount(1);
  });

  test('تعطل بلاطات الخريطة لا يوقف اللوحة', async ({ page }) => {
    await page.unroute('https://tile.openstreetmap.org/**');
    await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
    await login(page, 'admin');
    await expect(page.getByText('تعذّر تحميل الخلفية الآن')).toBeVisible();
    // 6 خطوط قابلة للضغط + 3 دبابيس تنبيه
    await expect(page.locator('path.leaflet-interactive')).toHaveCount(6);
    await page.locator('path.leaflet-interactive').nth(5).click();
    await expect(page.getByTestId('detail-panel')).toContainText('مشاريع المقطع');
  });

  test('خطأ الشبكة عند التحميل يظهر رسالة واضحة', async ({ page }) => {
    await login(page, 'admin');
    await page.route('**/api/projects', (route) => route.abort());
    await nav(page, 'المشاريع').click();
    await expect(page.getByRole('alert')).toContainText('تعذّر الاتصال بالخادم');
  });
});

test.describe('التجاوب', () => {
  test.beforeAll(() => startServer({ fresh: true, mock: false }));
  test.afterAll(() => stopServer());

  for (const width of [390, 768, 1440]) {
    test(`لا تمرير أفقي، لوحة البدائل داخل الشاشة، ولا أخطاء console على ${width}px`, async ({ page, consoleErrors }) => {
      test.setTimeout(90_000);
      mkdirSync('test-results/screens', { recursive: true });
      await page.setViewportSize({ width, height: 900 });
      await login(page, 'admin');
      const pages: [string, string][] = [
        ['/', 'خريطة التنسيق'],
        ['/projects', 'المشاريع'],
        ['/projects/view?id=P01', 'تمديد شبكة مياه'],
        ['/alerts', 'التنبيهات'],
        ['/projects/import-document', 'إضافة مشروع من مستند'],
        ['/assistant', 'مساعد التنسيق'],
        ['/audit', 'سجل التغييرات'],
        ['/accounts', 'الحسابات'],
        ['/account', 'حسابي'],
        ['/about', 'عن النموذج'],
      ];
      for (const [p, title] of pages) {
        await page.goto(`/#${p}`);
        await expect(page.getByRole('heading', { level: 1, name: title })).toBeAttached();
        await page.waitForLoadState('networkidle');
        const { overflow, offenders } = await page.evaluate(() => {
          const w = document.documentElement.clientWidth;
          const offenders = [...document.querySelectorAll('body *')]
            .filter((el) => {
              if (el.closest('.overflow-x-auto, .leaflet-container, [role="tooltip"]')) return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && (r.left < -1 || r.right > w + 1);
            })
            .slice(0, 5)
            .map((el) => `${el.tagName}.${String(el.className).slice(0, 60)}`);
          return { overflow: document.documentElement.scrollWidth - w, offenders };
        });
        expect(overflow, `${p} @ ${width}: ${offenders.join(' | ')}`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `test-results/screens/${width}${p.replace(/[/?=]/g, '_')}.png`, fullPage: true });
      }

      // لوحة البدائل: داخل حدود الشاشة، العنوان وزر الإغلاق ظاهران، والمحتوى يتمرر
      await page.goto('/#/alerts');
      await page.getByTestId('alert-card').first().getByRole('button').first().click();
      await page.getByTestId('alert-detail').getByRole('button', { name: 'جرّب حلًا' }).click();
      const drawer = page.getByRole('dialog', { name: 'جرّب حلًا' });
      await expect(drawer.getByTestId('schedule-change').first()).toBeVisible();
      await drawer.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
      const box = (await drawer.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      await expect(drawer.getByRole('button', { name: 'إغلاق' })).toBeInViewport();
      const inner = await drawer.evaluate((d) => {
        const scroller = d.querySelector('.overflow-y-auto') as HTMLElement;
        return { sw: scroller.scrollWidth, cw: scroller.clientWidth };
      });
      expect(inner.sw).toBeLessThanOrEqual(inner.cw + 1);
      await page.screenshot({ path: `test-results/screens/${width}_options-drawer.png` });
      await page.keyboard.press('Escape');

      if (width < 1024) {
        await page.getByRole('button', { name: 'المزيد' }).click();
        await expect(page.getByRole('dialog', { name: 'القائمة' })).toBeVisible();
        await page.keyboard.press('Escape');
      } else {
        // شريط الأيقونات المختصر مع وصف عند التركيز، وقابل للتوسيع
        const link = page.getByRole('link', { name: 'المشاريع', exact: true }).first();
        await link.focus();
        const tip = link.getByRole('tooltip');
        await expect(tip).toHaveCSS('opacity', '1');
        // الوصف يظهر داخل الشاشة (بجانب الشريط لا خارجها)
        const tb = (await tip.boundingBox())!;
        expect(tb.x).toBeGreaterThanOrEqual(0);
        expect(tb.x + tb.width).toBeLessThanOrEqual(width);
        // غير مقصوص: العنصر الظاهر في منتصف الوصف هو الوصف نفسه
        const clipped = await tip.evaluate((el) => {
          const r = el.getBoundingClientRect();
          for (let p = el.parentElement; p; p = p.parentElement) {
            const cs = getComputedStyle(p);
            if (cs.overflowX !== 'visible') {
              const pr = p.getBoundingClientRect();
              if (r.left < pr.left - 1 || r.right > pr.right + 1) return p.tagName;
            }
          }
          return null;
        });
        expect(clipped).toBeNull();
        await page.screenshot({ path: `test-results/screens/${width}_rail-tooltip.png` });
        await page.getByRole('button', { name: 'توسيع شريط الأيقونات' }).click();
        await expect(page.getByRole('navigation', { name: 'الأقسام' }).getByText('سجل التغييرات')).toBeVisible();
        await page.getByRole('button', { name: 'تصغير شريط الأيقونات' }).click();
      }
      expect(await page.locator('html').getAttribute('dir')).toBe('rtl');
      expect(consoleErrors).toEqual([]);
    });
  }
});
