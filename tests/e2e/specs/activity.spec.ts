import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations } from '../quality';

/**
 * OK-137 — the under-13 activity screen (FR-43, FR-46, FR-45, NFR-15, NFR-16, NFR-22; board
 * Activity.dc.html), on `GET /v1/family/children/:id/activity?range=` (OK-136). Opened from the
 * child's day (OK-131).
 */
async function openActivity(page: Page, name: string, lang: 'en' | 'fr' = 'en') {
  await page.getByRole('main').getByRole('region', { name, exact: true }).getByRole('link', { name, exact: true }).click();
  await page.getByRole('link', { name: lang === 'en' ? `${name}’s activity` : `Activité de ${name}` }).click();
  await expect(page).toHaveURL(/\/family\/children\/[0-9a-f-]{36}\/activity$/);
  await expect(page.getByRole('heading', { level: 1, name: lang === 'en' ? `${name}’s activity` : `Activité de ${name}` })).toBeVisible();
}

test.describe('Under-13 activity (OK-137)', () => {
  test('AC1, AC3, AC4, AC7: Maya’s websites, the tabs, the footer; no YouTube tab', async ({ page }) => {
    await signIn(page, SEED.ana);
    await openActivity(page, 'Maya');
    const main = page.getByRole('main');
    const tabs = main.getByRole('tablist');
    await expect(tabs.getByRole('tab')).toHaveText(['Websites', 'Apps and social']);
    await expect(tabs.getByRole('tab', { name: 'Websites' })).toHaveAttribute('aria-selected', 'true');
    const panel = main.getByRole('tabpanel', { name: 'Websites' });
    await expect(panel.getByRole('listitem').filter({ hasText: 'khanacademy.org' })).toBeVisible();
    // A blocked site: its tries and "Blocked" as text, not colour only.
    await expect(panel.getByRole('listitem').filter({ hasText: 'casino.example' })).toContainText(/tr(y|ies)\s*Blocked/);
    await expect(main.getByText('From Maya’s MacBook. Maya can see this same list. Messages and posts are never shown.')).toBeVisible();
    await expect(main.getByRole('tab', { name: 'YouTube' })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    // The keyboard moves between the tabs.
    await tabs.getByRole('tab', { name: 'Websites' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs.getByRole('tab', { name: 'Apps and social' })).toHaveAttribute('aria-selected', 'true');
    await expect(main.getByRole('tabpanel', { name: 'Apps and social' }).getByRole('listitem').filter({ hasText: 'Minecraft' })).toBeVisible();
  });

  test('AC2: Today and 7 days both render, the selected one checked', async ({ page }) => {
    await signIn(page, SEED.ana);
    await openActivity(page, 'Maya');
    const main = page.getByRole('main');
    const today = main.getByRole('radio', { name: 'Today' });
    const week = main.getByRole('radio', { name: '7 days' });
    await expect(today).toBeChecked();
    const asked = page.waitForRequest((r) => /\/activity\?range=7d$/.test(r.url()));
    await week.check();
    await asked;
    await expect(week).toBeChecked();
    await expect(today).not.toBeChecked();
    await expect(main.getByRole('tabpanel', { name: 'Websites' }).getByRole('listitem').filter({ hasText: 'khanacademy.org' })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('AC1: the board’s rows, from a mocked activity', async ({ page }) => {
    await page.route('**/v1/family/children/*/activity*', async (route) => {
      const real = (await (await route.fetch()).json()) as Record<string, unknown>;
      await route.fulfill({
        json: {
          ...real,
          sites: [
            { domain: 'google.com', category: 'browsing', minutes: 12, visits: 3, blocked: false, attempts: 0 },
            { domain: 'roblox.com', category: 'games', minutes: 0, visits: 0, blocked: true, attempts: 2 },
          ],
        },
      });
    });
    await signIn(page, SEED.ana);
    await openActivity(page, 'Maya');
    const rows = page.getByRole('main').getByRole('tabpanel', { name: 'Websites' }).getByRole('listitem');
    await expect(rows).toHaveText([/google\.com\s*Search · SafeSearch on\s*12 min/, /roblox\.com\s*Games · 2 tries\s*Blocked/]);
  });

  test('AC5, AC6: Leo (9) renders the same view, with no activity yet', async ({ page }) => {
    await signIn(page, SEED.ana);
    await openActivity(page, 'Leo');
    await expect(page.getByRole('main').getByRole('tablist').getByRole('tab')).toHaveText(['Websites', 'Apps and social']);
    await expect(page.getByText('No activity yet for this day.')).toBeVisible();
  });
});

test.describe('Under-13 activity in French (OK-137 AC6)', () => {
  test.use({ locale: 'fr-CA' });
  test('the labels and durations are French; no key is missing', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await signIn(page, SEED.ana, 'fr');
    await openActivity(page, 'Maya', 'fr');
    const main = page.getByRole('main');
    await expect(main.getByRole('tablist').getByRole('tab')).toHaveText(['Sites Web', 'Applications et réseaux sociaux']);
    await expect(main.getByRole('radio', { name: '7 jours' })).toBeVisible();
    await expect(main.getByText('Maya peut voir cette même liste.', { exact: false })).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(RAW_KEY);
    expect(warnings).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
  });
});
