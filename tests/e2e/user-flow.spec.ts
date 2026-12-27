import { API, expect, kpi, login, nav, startServer, stopServer, test } from './server.js';

test.beforeAll(() => startServer({ fresh: true, mock: false }));
test.afterAll(() => stopServer());

test('مستخدم جهة المياه: نطاق جهته، قراءة فقط لغيرها، ومنع من الخادم', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'water');
  await expect(page.getByText('مؤشرات خاصة بـجهة المياه')).toBeVisible();
  await expect(await kpi(page, 'مشاريع جهتي')).toHaveText('3');
  await expect(await kpi(page, 'تعارضات عالية')).toHaveText('1');
  await expect(nav(page, 'الحسابات')).toHaveCount(0);

  await nav(page, 'مشاريع جهتي').click();
  const table = page.getByTestId('projects-table');
  await expect(table.locator('tbody tr')).toHaveCount(3);
  await page.getByRole('radio', { name: 'كل الجهات (ملخص)' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(12);
  const p02 = table.getByRole('row').filter({ hasText: 'P02' });
  await expect(p02.getByRole('button', { name: 'تعديل P02' })).toHaveCount(0);
  await p02.getByRole('link', { name: 'صيانة إنارة الطريق' }).click();
  await expect(page.getByTestId('project-page')).toContainText('ملخص تنسيق للقراءة فقط');
  await expect(page.getByTestId('project-page')).not.toContainText('حالة تداخل زمني');
  await expect(page.getByRole('heading', { name: 'السجل' })).toHaveCount(0);

  // Going back keeps the selected scope (from the URL)
  await page.goBack();
  await expect(page).toHaveURL(/scope=all/);
  await expect(table.locator('tbody tr')).toHaveCount(12);
  // Selecting a row opens the project preview: location, duration and related alerts
  await table.getByRole('button', { name: 'معاينة P01' }).click();
  await expect(page).toHaveURL(/selected=P01/);
  const preview = page.getByTestId('project-preview');
  await expect(preview).toContainText('تمديد شبكة مياه');
  await expect(preview).toContainText('المقطع 1');
  await expect(preview).toContainText('التنبيهات المرتبطة (1)');
  await page.screenshot({ path: 'test-results/screens/user-projects-preview.png' });

  await nav(page, 'تنبيهات جهتي').click();
  await expect(page.getByTestId('alert-card')).toHaveCount(1);
  const card = page.getByTestId('alert-card').first();
  await expect(card.getByRole('button', { name: 'اسأل المساعد' })).toHaveCount(0);
  await card.getByRole('button').first().click();
  const detail = page.getByTestId('alert-detail');
  await expect(detail).toContainText('قرار الحالة للمسؤول');
  await expect(detail.getByRole('button', { name: 'اسأل المساعد' })).toHaveCount(1);
  await detail.getByLabel('ملاحظة تنسيق').fill('نقترح نقل أعمال الإنارة بعد 20 يناير');
  await detail.getByRole('button', { name: 'إضافة' }).click();
  await expect(detail).toContainText('نقترح نقل أعمال الإنارة');
  // The note count appears in the compact row
  await expect(card).toContainText('1');
  await detail.getByRole('button', { name: 'جرّب حلًا' }).click();
  const drawer = page.getByRole('dialog', { name: 'جرّب حلًا' });
  await expect(drawer.getByLabel('المشروع المراد نقله')).toHaveValue('P01');
  await page.keyboard.press('Escape');

  // The assistant in demo mode: the context of the user's agency only
  await page.goto('/#/assistant');
  await expect(page.getByTestId('assistant-status')).toHaveText('وضع العرض');
  await page.getByRole('button', { name: 'لخّص الوضع' }).click();
  await expect(page.getByTestId('assistant-reply')).toContainText('لديك 1 تنبيهات');
  await expect(page.getByTestId('assistant-reply')).not.toContainText('P03');

  // Rejected by the server: editing another agency's project, its alternatives, and another agency's document
  const r = await page.evaluate(async (api) => {
    const me = await (await fetch(`${api}/auth/me`)).json();
    const h = { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken };
    const put = await fetch(`${api}/projects/P02`, { method: 'PUT', headers: h, body: JSON.stringify({ project_name: 'x' }) });
    const opts = await fetch(`${api}/projects/P02/options`);
    const doc = await fetch(`${api}/documents/00000000-0000-0000-0000-000000000000/text`);
    const act = await (await fetch(`${api}/projects/P02/activity`)).json();
    return [put.status, opts.status, doc.status, act.audit, act.documents];
  }, API);
  expect(r).toEqual([403, 403, 404, null, null]);

  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('مستخدم جهة الإنارة: يعدّل مشروعه ويحدد «يتطلب حفرًا»، والتعديل غير المحفوظ محمي', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'lighting');
  await page.goto('/#/projects/view?id=P02');
  await expect(page.getByTestId('project-page')).toContainText('يتطلب حفرًا');
  await page.getByRole('button', { name: 'تعديل' }).click();
  const dialog = page.getByRole('dialog', { name: 'تعديل المشروع P02' });
  await dialog.getByLabel('اسم المشروع').fill('صيانة إنارة الطريق - تعديل');
  // Escape with unsaved changes asks for confirmation; dismiss it and the dialog stays
  page.once('dialog', (d) => void d.dismiss());
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('يتطلب حفرًا؟').selectOption({ label: 'نعم' });
  await dialog.getByLabel('اسم المشروع').fill('صيانة إنارة الطريق');
  await dialog.getByRole('button', { name: 'حفظ التعديلات' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('project-page')).toContainText('نعم');
  // The log on the project page shows before/after
  await expect(page.getByRole('heading', { name: 'السجل' })).toBeVisible();
  await page.getByText('تعديل مشروع').first().click();
  await expect(page.getByText('بعد: نعم').first()).toBeVisible();

  // The export includes the new field
  const [download] = await Promise.all([page.waitForEvent('download'), page.goto('/#/projects').then(() => page.getByRole('button', { name: 'تصدير CSV' }).click())]);
  const csv = await (await download.createReadStream()).toArray();
  const text = Buffer.concat(csv as Buffer[]).toString('utf8');
  expect(text.split('\r\n')[0]).toContain('requires_excavation');
  expect(text).toMatch(/P02,.*,yes/);
  expect(consoleErrors).toEqual([]);
});
