import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { BASE_URL } from './env';

/**
 * The slice-1 exit run (OK-126): the parent web app in a real browser and the real Rust agent
 * against one API, worker and fresh seeded database. One journey, so one project and one worker;
 * no retry, so a flaky step shows. `pnpm e2e:slice1`; CI job "Slice 1 exit (OK-126)".
 */
// Its own logs, so a run beside the parent web suite does not overwrite them.
process.env.E2E_LOG_DIR ??= path.join(__dirname, '.out/slice1');

const executablePath = process.env.E2E_CHROMIUM_PATH;

export default defineConfig({
  testDir: './slice1',
  outputDir: './.out/slice1/results',
  globalSetup: './slice1/global-setup.ts',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  timeout: 300_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: './.out/slice1/report' }], ['github']] : [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-CA',
    timezoneId: 'America/Toronto',
    serviceWorkers: 'block',
  },
  projects: [{ name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], browserName: 'chromium', launchOptions: executablePath ? { executablePath } : {} } }],
});
