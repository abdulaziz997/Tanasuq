import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { definePDFJSModule, extractText, getDocumentProxy, renderPageAsImage } from 'unpdf';
import { expect, kpi, login, nav, startServer, stopServer, test } from './server.js';

test.beforeAll(() => startServer({ fresh: true, mock: false }));
test.afterAll(() => stopServer());

test('المسؤول: مؤشرات، خريطة مرتبطة، قيود، بديل كامل وجزئي، حفظ، تقرير PDF', async ({ page, consoleErrors }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'admin');

  await expect(await kpi(page, 'المشاريع')).toHaveText('12');
  await expect(await kpi(page, 'تعارضات عالية')).toHaveText('2');
  await expect(await kpi(page, 'فرص تنسيق')).toHaveText('1');
  await expect(await kpi(page, 'مشاريع متأثرة')).toHaveText('6');

  await expect(page.getByText('بيانات تجريبية')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screens/admin-map-1440.png' });
  // Clicking an alert under "Needs your review" locates it and opens its details
  const queue = page.getByTestId('review-queue-card');
  await expect(queue).toHaveAttribute('data-open', 'true');
  await page.getByTestId('review-queue').getByRole('button').filter({ hasText: 'تداخل المياه والإنارة' }).click();
  await expect(page).toHaveURL(/key=P01%7CP02%7CSIMULTANEOUS|key=P01\|P02\|SIMULTANEOUS/);
  const panel = page.getByTestId('detail-panel');
  // On desktop the list stays open and the chosen card stays selected (panel on the left, list on the right)
  await expect(queue).toHaveAttribute('data-open', 'true');
  await expect(page.getByTestId('review-queue').getByRole('button', { name: /تداخل المياه والإنارة/ })).toHaveAttribute('aria-pressed', 'true');
  // Panel order: reason, both projects, timeline, suggested action
  const order = await panel.locator('h3').allTextContents();
  expect(order.slice(0, 4)).toEqual(['سبب التعارض', 'المشروعان المتعارضان', 'المخطط الزمني', 'الإجراء المقترح']);
  await expect(panel).toContainText('تداخل المياه والإنارة لمدة 6 أيام');
  await expect(panel).toContainText('سبب التعارض');
  await expect(panel).toContainText('الإجراء المقترح');
  await expect(panel.getByTestId('timeline')).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/admin-map-alert-1440.png' });
  // Selecting a project from the panel highlights its segment and alerts
  await panel.getByRole('button', { name: /P02 صيانة إنارة الطريق/ }).click();
  await expect(page).toHaveURL(/project=P02/);
  await expect(panel).toContainText('تنبيهات المشروع (1)');
  // Closing
  await panel.getByRole('button', { name: 'إغلاق لوحة التفاصيل' }).click();
  await expect(panel).toHaveCount(0);
  // Closing leaves the list as is (open)
  await expect(queue).toHaveAttribute('data-open', 'true');

  // Confirmed constraints from the project page: P01 is fixed, P02 ends before January 31
  for (const [id, type, date] of [
    ['P01', 'موعد ثابت', null],
    ['P02', 'ينتهي في موعد أقصاه', '2027-01-31'],
  ] as const) {
    await page.goto(`/#/projects/view?id=${id}`);
    const details = page.getByTestId('project-details');
    await expect(details).toContainText('لم تُسجّل قيود مؤكدة');
    await details.getByLabel('نوع القيد').selectOption({ label: type });
    if (date) await details.getByLabel('التاريخ').fill(date);
    await details.getByLabel('السبب أو المرجع').fill('من خطاب الجهة');
    await details.getByRole('button', { name: 'تأكيد القيد' }).click();
    await expect(details.getByTestId('constraint')).toHaveCount(1);
  }
  await page.screenshot({ path: 'test-results/screens/admin-project-page-1440.png', fullPage: true });

  // Alert → "Try a solution" with the alert's context
  await nav(page, 'التنبيهات').click();
  const card = page.getByTestId('alert-card').filter({ hasText: 'تداخل المياه والإنارة لمدة 6 أيام' });
  await card.getByRole('button').first().click();
  const alertDetail = page.getByTestId('alert-detail');
  await expect(alertDetail).toContainText('تداخل المياه والإنارة لمدة 6 أيام');
  await page.screenshot({ path: 'test-results/screens/admin-alerts-1440.png' });
  await alertDetail.getByRole('button', { name: 'جرّب حلًا' }).click();
  const drawer = page.getByRole('dialog', { name: 'جرّب حلًا' });
  await expect(drawer.getByTestId('options-context')).toContainText('تداخل المياه والإنارة');
  const options = drawer.getByTestId('schedule-change');
  await expect(options.first()).toBeVisible();
  // Precise classification: the first removes the overlap, the second only reduces it to one day
  await expect(options.nth(0).getByTestId('outcome')).toHaveText('يزيل هذا التداخل الزمني');
  await expect(options.nth(0).getByTestId('overlap-delta')).toHaveText('قبل: 6 أيام — بعد: لا يوجد');
  await expect(options.nth(1).getByTestId('outcome')).toHaveText('يقلل التداخل إلى يوم واحد');
  await expect(options.nth(1).getByTestId('overlap-delta')).toHaveText('قبل: 6 أيام — بعد: يوم واحد');
  await expect(options.nth(0)).toContainText('ينتهي في موعد أقصاه');
  // The panel stays within the screen
  await drawer.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
  const box = await drawer.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1440 + 1);
  await page.screenshot({ path: 'test-results/screens/admin-options-1440.png' });
  await options.nth(0).getByRole('button', { name: /غيّر موعد P02/ }).click();
  await expect(options.nth(0).getByText('حُفظ الموعد الجديد')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('alert-card')).toHaveCount(2);
  await page.reload();
  await expect(page.getByTestId('alert-card')).toHaveCount(2);

  // Report: SVG, PDF printing without backgrounds, and checking the output as text and image
  await page.goto('/#/report?key=' + encodeURIComponent('P03|P04|REWORK_RISK'));
  const report = page.getByTestId('report');
  await expect(report).toContainText('حفر الاتصالات بعد السفلتة بـ15 يومًا');
  await expect(report.locator('svg [data-bar]')).toHaveCount(2);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'طباعة أو حفظ PDF' })).toBeHidden();
  const pdfPath = 'test-results/screens/report.pdf';
  await page.pdf({ path: pdfPath, format: 'A4', printBackground: false });
  await page.emulateMedia({ media: 'screen' });

  const data = new Uint8Array(readFileSync(pdfPath));
  const pdf = await getDocumentProxy(data.slice());
  const { text } = await extractText(pdf, { mergePages: true });
  // Arabic text in the PDF is extracted as presentation forms; check Latin values as text and Arabic visually from the image
  for (const t of ['P03', 'P04', '2027-01-01', '2027-01-10', '2027-01-25', '2027-02-05']) expect(text).toContain(t);
  await definePDFJSModule(() => import('unpdf/pdfjs'));
  const png = await renderPageAsImage(data.slice(), 1, { canvasImport: () => import('@napi-rs/canvas'), scale: 1.5 });
  writeFileSync(path.join('test-results/screens', 'report-page1.png'), Buffer.from(png));
  expect(pdf.numPages).toBeLessThanOrEqual(2);

  expect(consoleErrors).toEqual([]);
});

test('محور الزمن: تظليل التداخل يقع بين 15 و20 يناير بالضبط (LTR)', async ({ page }) => {
  await login(page, 'admin');
  await page.goto('/#/alerts');
  // The previous test moved P02; restore the data to ensure the P01/P02 alert exists
  await page.evaluate(async () => {
    const me = await (await fetch('/api/auth/me')).json();
    await fetch('/api/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken }, body: JSON.stringify({ confirm: true }) });
  });
  await page.reload();
  const card = page.getByTestId('alert-card').filter({ hasText: 'تداخل المياه والإنارة' });
  await card.getByRole('button').first().click();
  const svg = page.getByTestId('alert-detail').getByTestId('timeline').locator('svg');
  const g = await svg.evaluate((el) => {
    const min = Number(el.getAttribute('data-min-day'));
    const total = Number(el.getAttribute('data-total'));
    const left = Number(el.getAttribute('data-plot-left'));
    const right = Number(el.getAttribute('data-plot-right'));
    const ov = el.querySelector('[data-overlay="overlap"]')!;
    const bars = Object.fromEntries([...el.querySelectorAll('[data-bar]')].map((b) => [b.getAttribute('data-bar'), [Number(b.getAttribute('data-x1')), Number(b.getAttribute('data-x2'))]]));
    const ticks = [...el.querySelectorAll('[data-tick-day]')].map((t) => Number(t.getAttribute('data-tick-day')));
    return { min, total, left, right, ov: [Number(ov.getAttribute('data-x1')), Number(ov.getAttribute('data-x2'))], bars, ticks, dir: getComputedStyle(el.parentElement!).direction };
  });
  const day = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000);
  const x = (d: number) => g.left + ((d - g.min) / g.total) * (g.right - g.left);
  expect(g.dir).toBe('ltr');
  expect(g.min).toBe(day('2027-01-01'));
  expect(g.ov[0]).toBeCloseTo(x(day('2027-01-15')), 5);
  expect(g.ov[1]).toBeCloseTo(x(day('2027-01-20') + 1), 5);
  expect(g.bars.P01![0]).toBeCloseTo(x(day('2027-01-01')), 5);
  expect(g.bars.P01![1]).toBeCloseTo(x(day('2027-01-20') + 1), 5);
  expect(g.bars.P02![0]).toBeCloseTo(x(day('2027-01-15')), 5);
  // Oldest on the left: P01 starts visually before P02
  expect(g.bars.P01![0]).toBeLessThan(g.bars.P02![0]);
  // The ticks come from the same function
  expect(g.ticks[0]).toBe(g.min);
  await page.getByTestId('alert-detail').getByTestId('timeline').screenshot({ path: 'test-results/screens/timeline.png' });
});
