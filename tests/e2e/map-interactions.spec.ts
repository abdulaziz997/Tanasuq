import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, login, startServer, stopServer, test } from './server.js';

test.beforeAll(() => startServer({ fresh: true, mock: false }));
test.afterAll(() => stopServer());

const OUT = 'screenshots/interactions';
mkdirSync(OUT, { recursive: true });
const shot = async (page: Page, name: string) => {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
const settled = (page: Page) => page.getByTestId('detail-panel').evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
/** موضع العلامات على الشاشة ومستوى التكبير من روابط البلاطات: يتغيران عند تحرك الخريطة */
const mapView = (page: Page) =>
  page.evaluate(() => ({
    pins: [...document.querySelectorAll('.alert-pin')].map((p) => {
      const r = p.getBoundingClientRect();
      return `${Math.round(r.x)},${Math.round(r.y)}`;
    }),
    zoom: Math.max(...[...document.querySelectorAll<HTMLImageElement>('img.leaflet-tile')].map((i) => Number(/\/(\d+)\/\d+\/\d+\.png/.exec(i.src)?.[1] ?? 0))),
  }));

test('الخريطة التفاعلية: لوحة التفاصيل، الفلاتر، طي القائمة والشريط الزمني، والشريط الجانبي', async ({ page, consoleErrors }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'admin');
  await page.waitForTimeout(800);
  await expect(page.getByTestId('detail-panel')).toHaveCount(0);
  await shot(page, '01-map-closed');

  // 1) الضغط على تنبيه من القائمة: الخريطة تتحرك، واللوحة تدخل من اليسار، والبطاقة محددة
  const queue = page.getByTestId('review-queue-card');
  const card = page.getByTestId('review-queue').getByRole('button', { name: /حفر الاتصالات/ });
  const before = await mapView(page);
  await card.click();
  await expect(page).toHaveURL(/key=P03%7CP04%7CREWORK_RISK/);
  const panel = page.getByTestId('detail-panel');
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((d) => d.getAnimations().map((a) => (a as CSSAnimation).animationName))).toContain('panel-in');
  await settled(page);
  await page.waitForTimeout(700);
  const after = await mapView(page);
  expect(after.pins).not.toEqual(before.pins);
  expect(after.zoom).toBeGreaterThan(before.zoom); // تقريب إلى موقع التعارض
  const pb = (await panel.boundingBox())!;
  expect(pb.x).toBeLessThan(400); // جهة اليسار
  expect(pb.width).toBeGreaterThanOrEqual(400);
  expect(pb.width).toBeLessThanOrEqual(440);
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await expect(queue).toHaveAttribute('data-open', 'true');
  await expect(page.locator('.alert-pin.is-selected')).toHaveCount(1);
  await expect(page.locator('.alert-pin.is-dimmed')).toHaveCount(2);
  for (const h of ['سبب التعارض', 'المشروعان المتعارضان', 'المخطط الزمني', 'الإجراء المقترح']) await expect(panel).toContainText(h);
  for (const b of ['جرّب حلًا', 'بطاقة التنبيه', 'التقرير']) await expect(panel.getByTestId('detail-actions')).toContainText(b);
  await shot(page, '02-panel-open');

  // 1ب) اختيار تنبيه آخر يحدّث اللوحة نفسها دون إغلاقها، والخريطة تنتقل إليه
  const node = await panel.elementHandle();
  const other = page.getByTestId('review-queue').getByRole('button', { name: /تداخل المياه والإنارة/ });
  await other.click();
  await expect(page).toHaveURL(/key=P01%7CP02%7CSIMULTANEOUS/);
  await expect(panel).toContainText('تداخل المياه والإنارة لمدة 6 أيام');
  expect(await node!.evaluate((el) => el.isConnected && !el.hasAttribute('data-closing'))).toBe(true);
  await expect(other).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toHaveAttribute('aria-pressed', 'false');
  await page.waitForTimeout(800);
  await shot(page, '02b-panel-switched');
  await card.click();
  await expect(panel).toContainText('حفر الاتصالات');

  // 2) الإغلاق بزر × يعيد الخريطة لوضعها الطبيعي
  await panel.getByRole('button', { name: 'إغلاق لوحة التفاصيل' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page).not.toHaveURL(/key=/);
  await expect(page.locator('.alert-pin.is-dimmed')).toHaveCount(0);
  await page.waitForTimeout(700);
  await shot(page, '03-panel-closed');

  // 3) فتح مجددًا ثم الإغلاق بـ Esc
  await card.click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // 4) لوحة المفاتيح: Enter يفتح، التركيز ينتقل للوحة، Esc يغلق ويعيد التركيز للبطاقة
  await card.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await expect(page.locator('#detail-title')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(card).toBeFocused();

  // 5) الضغط على علامة التعارض في الخريطة يفتح اللوحة، والضغط على خلفية الخريطة يغلقها
  await page.locator('.alert-pin.is-medium').click();
  await expect(panel).toContainText('فرصة تنسيق');
  await settled(page);
  await page.waitForTimeout(700);
  const mb = (await page.locator('.leaflet-container').boundingBox())!;
  // نقطة فارغة في الخريطة: يسار الطبقة اليمنى وأعلى الشريط الزمني
  await page.mouse.click(mb.x + mb.width - 430, mb.y + 50);
  await expect(panel).toHaveCount(0);

  // 6) بطاقات المؤشرات: فلتر على الخريطة والقائمة، والضغط مرة أخرى يلغيه
  const high = page.getByTestId('kpi-high');
  await high.click();
  await expect(high).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/filter=high/);
  await expect(page.locator('.alert-pin')).toHaveCount(2);
  await expect(page.getByTestId('review-queue').getByRole('button')).toHaveCount(2);
  await expect(page.getByTestId('map-filter')).toContainText('التعارضات العالية');
  await page.waitForTimeout(700);
  await shot(page, '04-filter-high');
  await high.click();
  await expect(high).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.alert-pin')).toHaveCount(3);
  const coord = page.getByTestId('kpi-coordination');
  await coord.click();
  await expect(page.locator('.alert-pin')).toHaveCount(1);
  await expect(page.locator('.alert-pin.is-medium')).toHaveCount(1);
  const affected = page.getByTestId('kpi-affected');
  await affected.click();
  await expect(coord).toHaveAttribute('aria-pressed', 'false');
  await expect(affected).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('map-workspace')).toHaveAttribute('data-filter', 'affected');
  await expect(page.locator('.alert-pin')).toHaveCount(3);
  await affected.press('Enter'); // يعمل من لوحة المفاتيح أيضًا
  await expect(affected).toHaveAttribute('aria-pressed', 'false');
  await expect(page).not.toHaveURL(/filter=/);

  // 7) طي قائمة «تحتاج مراجعتك» من رأسها
  await queue.getByRole('button', { name: 'طي قائمة تحتاج مراجعتك' }).click();
  await expect(queue).toHaveAttribute('data-open', 'false');
  await page.waitForTimeout(300);
  await shot(page, '05-queue-collapsed');
  await queue.getByRole('button', { name: /فتح قائمة تحتاج مراجعتك/ }).click();
  await expect(queue).toHaveAttribute('data-open', 'true');

  // 8) الشريط الزمني: تصغير/توسيع، واختيار شهر، وتلميح الشهر وعدد المشاريع
  const timeline = page.getByTestId('map-timeline');
  await timeline.getByRole('button', { name: 'تصغير الشريط الزمني' }).click();
  await expect(timeline).toHaveAttribute('data-collapsed', 'true');
  await page.waitForTimeout(300);
  await shot(page, '06-timeline-collapsed');
  await timeline.getByRole('button', { name: 'توسيع الشريط الزمني' }).click();
  await expect(timeline).toHaveAttribute('data-collapsed', 'false');
  await timeline.getByRole('button', { name: /^مارس 2027/ }).click();
  await expect(page).toHaveURL(/month=2027-03/);
  await expect(page.getByTestId('timeline-month')).toHaveText('مارس 2027');
  await expect(page.locator('.alert-pin')).toHaveCount(0);
  await timeline.getByRole('button', { name: /^يناير 2027/ }).click();
  await expect(page).toHaveURL(/month=2027-01/);
  await expect(page.locator('.alert-pin')).toHaveCount(3);
  await page.getByTestId('timeline-range').hover();
  await expect(page.getByTestId('timeline-tooltip')).toBeVisible();
  await expect(page.getByTestId('timeline-tooltip')).toContainText(/2027 — /);
  await page.waitForTimeout(400);
  await shot(page, '07-timeline-month');
  await timeline.getByRole('button', { name: 'كل الفترات' }).click();
  await expect(page).not.toHaveURL(/month=/);

  // 9) الشريط الجانبي: توسيع بأسماء الصفحات، ويبقى محفوظًا بعد إعادة التحميل
  await page.getByRole('button', { name: 'توسيع شريط الأيقونات' }).click();
  const rail = page.getByRole('navigation', { name: 'الأقسام' });
  await expect(rail.getByText('سجل التغييرات')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('map-workspace')).toBeVisible();
  await expect(rail.getByText('سجل التغييرات')).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '08-rail-expanded');
  await page.getByRole('button', { name: 'تصغير شريط الأيقونات' }).click();
  await expect(rail).toHaveAttribute('data-expanded', 'false');
  // الأسماء تختفي بانتقال (عرضها يعود إلى صفر)
  await expect.poll(() => rail.locator('.rail-label').first().evaluate((el) => el.getBoundingClientRect().width)).toBe(0);
  expect(consoleErrors).toEqual([]);
});

test('الجوال: لوحة التفاصيل Bottom Sheet تُغلق بـ Esc وبزر ×', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'admin');
  await page.waitForTimeout(600);
  await shot(page, '09-mobile-closed');
  await page.locator('.alert-pin.is-high').first().click();
  const panel = page.getByTestId('detail-panel');
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((d) => d.getAnimations().map((a) => (a as CSSAnimation).animationName))).toContain('sheet-in');
  await settled(page);
  const pb = (await panel.boundingBox())!;
  expect(pb.width).toBeGreaterThan(360);
  expect(pb.y).toBeGreaterThan(200);
  await page.waitForTimeout(500);
  await shot(page, '10-mobile-sheet');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await page.locator('.alert-pin.is-high').first().click();
  await panel.getByRole('button', { name: 'إغلاق لوحة التفاصيل' }).click();
  await expect(panel).toHaveCount(0);
});

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const [w, h] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test(`التوزيع العائم على ${w}×${h}: الخريطة بكامل العرض والطبقات لا تتداخل`, async ({ page, consoleErrors }) => {
    await page.setViewportSize({ width: w, height: h });
    await login(page, 'admin');
    const map = page.locator('.leaflet-container');
    const workspace = page.getByTestId('map-workspace');
    const mapBox = (await map.boundingBox())!;
    const wsBox = (await workspace.boundingBox())!;
    // الخريطة تمتد على كامل مساحة العمل (لا عمود يقلص عرضها)
    expect(Math.abs(mapBox.width - wsBox.width)).toBeLessThan(2);
    expect(Math.abs(mapBox.height - wsBox.height)).toBeLessThan(2);
    // الطبقة اليمنى لا تلتقط الفأرة إلا على البطاقات نفسها
    expect(await page.getByTestId('map-overlay').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
    const zoom = page.locator('.leaflet-control-zoom');
    const timeline = page.getByTestId('map-timeline');
    const queue = page.getByTestId('review-queue-card');
    const legend = page.locator('section[aria-labelledby="legend-title"]');
    const boxes = async () => ({
      zoom: (await zoom.boundingBox())!,
      timeline: (await timeline.boundingBox())!,
      queue: (await queue.boundingBox())!,
      legend: (await legend.boundingBox())!,
      kpi: (await page.getByTestId('kpi-projects').boundingBox())!,
    });
    let b = await boxes();
    for (const [x, y] of [
      ['timeline', 'queue'],
      ['timeline', 'legend'],
      ['timeline', 'zoom'],
      ['zoom', 'queue'],
      ['zoom', 'kpi'],
      ['queue', 'legend'],
    ] as const)
      expect(overlaps(b[x], b[y]), `${x} × ${y}`).toBe(false);
    // مسافة واضحة بين المؤشرات والقائمة
    expect(b.queue.y - (b.kpi.y + b.kpi.height)).toBeGreaterThanOrEqual(60);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}/layout-${w}-default.png` });

    // الخريطة قابلة للسحب والتكبير في المساحة غير المغطاة
    const pinsBefore = await page.locator('.alert-pin').first().boundingBox();
    const cx = mapBox.x + mapBox.width / 2;
    const cy = mapBox.y + mapBox.height / 3;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx - 120, cy + 40, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect((await page.locator('.alert-pin').first().boundingBox())!.x).not.toBeCloseTo(pinsBefore!.x, 0);
    await zoom.getByRole('button', { name: 'تكبير' }).click();
    await page.waitForTimeout(400);

    // فتح تنبيه من القائمة: لوحة يسارية عائمة، والتكبير ينزاح بجانبها، والقائمة تبقى عائمة يمينًا
    await page.getByTestId('review-queue').getByRole('button', { name: /حفر الاتصالات/ }).click();
    const panel = page.getByTestId('detail-panel');
    await expect(panel).toBeVisible();
    await panel.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
    await page.waitForTimeout(700);
    const pb = (await panel.boundingBox())!;
    expect(pb.x).toBeLessThan(120);
    const z2 = (await zoom.boundingBox())!;
    expect(overlaps(pb, z2)).toBe(false);
    expect(overlaps(pb, (await queue.boundingBox())!)).toBe(false);
    if (await timeline.count()) expect(overlaps(pb, (await timeline.boundingBox())!)).toBe(false);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/layout-${w}-alert-open.png` });

    // طي القائمة إلى بادج بالعدد ثم فتحها
    await queue.getByRole('button', { name: 'طي قائمة تحتاج مراجعتك' }).click();
    await expect(queue).toHaveAttribute('data-open', 'false');
    await expect.poll(async () => (await queue.boundingBox())!.height).toBeLessThan(60);
    await page.screenshot({ path: `${OUT}/layout-${w}-queue-badge.png` });
    await expect(queue).toContainText('3');
    await queue.getByRole('button', { name: /فتح قائمة تحتاج مراجعتك/ }).click();
    await expect(queue).toHaveAttribute('data-open', 'true');

    // الإغلاق يعيد الخريطة بكامل عرضها والتكبير إلى مكانه
    await panel.getByRole('button', { name: 'إغلاق لوحة التفاصيل' }).click();
    await expect(panel).toHaveCount(0);
    await page.waitForTimeout(400);
    await expect.poll(async () => Math.abs((await zoom.boundingBox())!.x - b.zoom.x)).toBeLessThan(2);
    b = await boxes();
    expect(overlaps(b.timeline, b.queue)).toBe(false);
    expect(consoleErrors).toEqual([]);
  });
}
