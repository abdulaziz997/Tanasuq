import { defineConfig, devices } from '@playwright/test';

// Another port (E2E_PORT) runs a second test suite in parallel on a separate database
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3101);
const SUFFIX = E2E_PORT === 3101 ? '' : `-${E2E_PORT}`;

// The tests themselves start the server (tests/e2e/server.ts) on an isolated database,
// so it can be stopped and restarted to verify data persistence.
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
