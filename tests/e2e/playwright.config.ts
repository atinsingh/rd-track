import { defineConfig, devices } from '@playwright/test';
import { BASE_URL } from './env';

/**
 * Parent web E2E (Phase 5). Three projects, as the stories' shared DoD asks: desktop Chromium,
 * and the iPhone 14 and Pixel 7 emulations. All three run on Chromium (the iPhone descriptor
 * defaults to WebKit; we keep its viewport, touch and user agent but run it on Chromium, so
 * the suite needs only the one browser that CI and this container have).
 */
// Playwright finds its browsers through PLAYWRIGHT_BROWSERS_PATH (or `npx playwright install` in
// CI). E2E_CHROMIUM_PATH points it at another binary, e.g. /opt/pw-browsers/chromium.
const executablePath = process.env.E2E_CHROMIUM_PATH;
const chromium = { browserName: 'chromium' as const, launchOptions: executablePath ? { executablePath } : {} };

export default defineConfig({
  testDir: './specs',
  outputDir: './.out/results',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: './.out/report' }], ['github']] : [['list']],
  use: {
    baseURL: BASE_URL,
    // Traces only on the retry: the CI runner (and this container) are short on disk.
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    locale: 'en-CA',
    timezoneId: 'America/Toronto',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], ...chromium } },
    { name: 'iPhone 14', use: { ...devices['iPhone 14'], ...chromium } },
    { name: 'Pixel 7', use: { ...devices['Pixel 7'], ...chromium } },
  ],
});
