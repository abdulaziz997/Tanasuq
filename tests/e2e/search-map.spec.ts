import { expect, login, startServer, stopServer, test } from './server.js';

test.beforeAll(() => startServer({ fresh: true, mock: false }));
test.afterAll(() => stopServer());

test('البحث السريع يعمل: مشاريع وتنبيهات وصفحات، ويفتح التفاصيل على الخريطة', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'admin');

  // Ctrl+K يفتح البحث
  await page.keyboard.press('Control+k');
  const search = page.getByTestId('quick-search');
  await expect(search).toBeVisible();
  const box = search.getByRole('combobox');
  await box.fill('P02');
  await expect(search.getByRole('option').first()).toContainText('P02');
  await page.screenshot({ path: 'test-results/screens/quick-search-1440.png' });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/project=P02/);
  const panel = page.getByTestId('detail-panel');
  await expect(panel).toContainText('صيانة إنارة الطريق');
  await expect(panel).toContainText('تنبيهات المشروع (1)');

  // تنبيه بالكلمة، ثم فتح «جرّب حلًا» من اللوحة
  await page.getByRole('button', { name: 'بحث سريع عن مشروع أو تنبيه أو صفحة' }).click();
  await box.fill('تداخل');
  await search.getByRole('option', { name: /تداخل المياه والإنارة/ }).click();
  await expect(panel).toContainText('سبب التعارض');
  await panel.getByRole('button', { name: 'جرّب حلًا' }).click();
  const drawer = page.getByRole('dialog', { name: 'جرّب حلًا' });
  await expect(drawer.getByTestId('schedule-change').first()).toBeVisible();
  await page.keyboard.press('Escape');

  // صفحة بالاسم
  await page.keyboard.press('Control+k');
  await box.fill('سجل');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'سجل التغييرات' })).toBeVisible();

  // لا نتائج: رسالة مفيدة
  await page.keyboard.press('Control+k');
  await box.fill('كلمة غير موجودة إطلاقًا');
  await expect(search).toContainText('لا نتائج');
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test('مستخدم جهة: البحث يعرض تنبيهات جهته فقط، والخريطة تفتح لوحة المقطع على الجوال', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'water');
  await page.getByRole('button', { name: 'بحث سريع عن مشروع أو تنبيه أو صفحة' }).click();
  const search = page.getByTestId('quick-search');
  await search.getByRole('combobox').fill('سفلتة');
  // تنبيه P03/P04 لا يخص جهة المياه فلا يظهر
  await expect(search.getByRole('option', { name: /حفر الاتصالات بعد السفلتة/ })).toHaveCount(0);
  await expect(search.getByRole('option', { name: /P03/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.goto('/#/?segment=S01');
  const panel = page.getByTestId('detail-panel');
  await expect(panel).toContainText('مشاريع المقطع');
  await panel.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
  const b = (await panel.boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(391);
  await page.screenshot({ path: 'test-results/screens/390-map-panel.png' });
});

const dayNum = (iso: string) => String(Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000));
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('الشريط الزمني: اليوم المختار يحدّث المقاطع والتنبيهات، والاختيار من الجدول يفتح المشروع على الخريطة', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'admin');
  const timeline = page.getByTestId('map-timeline');
  await expect(timeline).toContainText('كل الفترات');
  await expect(page.locator('.alert-pin')).toHaveCount(3);

  // 18 يناير: P01 وP02 وP06 وP12 نشطة؛ تنبيه P03/P04 لا مشروع نشطًا فيه فيختفي
  await page.getByTestId('timeline-range').fill(dayNum('2027-01-18'));
  await expect(page).toHaveURL(/date=2027-01-18/);
  await expect(page.getByTestId('timeline-date')).toHaveText('2027-01-18');
  await expect(timeline).toContainText('4 مشاريع نشطة، تنبيهان');
  await expect(page.locator('.alert-pin')).toHaveCount(2);

  // 5 مارس: P07 وP08 فقط ولا تنبيهات
  await page.getByTestId('timeline-range').fill(dayNum('2027-03-05'));
  await expect(timeline).toContainText('مشروعان نشطان، لا تنبيهات');
  await expect(page.locator('.alert-pin')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screens/timeline-march-1440.png' });

  // اختيار تنبيه غير نشط في اليوم ينقل الشريط إلى أول يوم نشط له ويفتح التفاصيل
  await page.getByTestId('review-queue').getByRole('button').filter({ hasText: 'حفر الاتصالات بعد السفلتة' }).click();
  await expect(page).toHaveURL(/date=2027-01-01/);
  const panel = page.getByTestId('detail-panel');
  await expect(panel).toContainText('حفر الاتصالات بعد السفلتة');
  await expect(page.locator('.alert-pin.is-selected')).toHaveCount(1);
  // الشريط لا يغطي اللوحة ولا المؤشرات ولا أزرار التكبير
  await panel.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
  await page.waitForTimeout(250);
  const tb = (await timeline.boundingBox())!;
  for (const other of [panel, page.getByTestId('review-queue-card'), page.locator('.leaflet-control-zoom')]) {
    expect(overlaps(tb, (await other.boundingBox())!)).toBe(false);
  }
  // الإجراءات مثبّتة أسفل اللوحة أثناء التمرير
  const actions = page.getByTestId('detail-actions');
  await panel.locator('.overflow-y-auto').evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(actions.getByRole('button', { name: 'جرّب حلًا' })).toBeInViewport();
  await panel.locator('.overflow-y-auto').evaluate((el) => el.scrollTo({ top: 0 }));
  await expect(actions.getByRole('button', { name: 'جرّب حلًا' })).toBeInViewport();
  await page.screenshot({ path: 'test-results/screens/timeline-alert-1440.png' });

  await timeline.getByRole('button', { name: 'كل الفترات' }).click();
  await expect(page).not.toHaveURL(/date=/);
  await expect(page.locator('.alert-pin')).toHaveCount(3);

  // من جدول المشاريع إلى الخريطة: يتمركز على المشروع ويفتح تفاصيله
  await page.goto('/#/projects');
  await page.getByRole('link', { name: 'عرض P05 على الخريطة' }).click();
  await expect(page).toHaveURL(/project=P05/);
  await expect(panel).toContainText('تمديد خط صرف صحي');
  await expect(panel).toContainText('تنبيهات المشروع (1)');
  expect(consoleErrors).toEqual([]);
});

test('الشريط الزمني على الجوال: فوق شريط التنقل دون تغطية، ويختفي عند فتح التفاصيل', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'admin');
  const timeline = page.getByTestId('map-timeline');
  await expect(timeline).toBeVisible();
  await page.getByTestId('timeline-range').fill(dayNum('2027-01-18'));
  await expect(page.locator('.alert-pin')).toHaveCount(2);
  const tb = (await timeline.boundingBox())!;
  expect(tb.x).toBeGreaterThanOrEqual(0);
  expect(tb.x + tb.width).toBeLessThanOrEqual(391);
  const nav = page.getByRole('navigation').last();
  expect(overlaps(tb, (await nav.boundingBox())!)).toBe(false);
  expect(overlaps(tb, (await page.locator('.leaflet-control-zoom').boundingBox())!)).toBe(false);
  await page.screenshot({ path: 'test-results/screens/timeline-390.png' });
  await page.locator('.alert-pin').first().click();
  await expect(page.getByTestId('detail-panel')).toBeVisible();
  await expect(timeline).toHaveCount(0);
  await expect(page).toHaveURL(/date=2027-01-18/);
});
