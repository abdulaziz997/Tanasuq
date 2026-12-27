import { defineConfig, devices } from '@playwright/test';

// منفذ آخر (E2E_PORT) يشغّل مجموعة اختبارات ثانية بالتوازي على قاعدة مستقلة
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3101);
const SUFFIX = E2E_PORT === 3101 ? '' : `-${E2E_PORT}`;

// الخادم تشغّله الاختبارات نفسها (tests/e2e/server.ts) على قاعدة معزولة،
// حتى نستطيع إيقافه وإعادة تشغيله للتحقق من بقاء البيانات.
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: `test-results/playwright${SUFFIX}`,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: `playwright-report${SUFFIX}` }]],
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    locale: 'ar-SA',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
