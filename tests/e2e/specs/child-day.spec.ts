import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations } from '../quality';

/**
 * OK-131 — a child's day screen, under-13 and teen (FR-32, FR-5, NFR-15, NFR-16, NFR-22; board
 * ChildDay.dc.html), on `GET /v1/family/children/:id/day` (OK-130). Opened from Today (OK-121).
 */
const region = (page: Page, name: string) => page.getByRole('main').getByRole('region', { name, exact: true });

interface Day {
  tier: 'detail' | 'category';
  screen_time: number;
  budget: { minutes: number | null; bonus_minutes: number };
}
const dur = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m / 60} h`);

async function openDay(page: Page, name: string) {
  await region(page, name).getByRole('link', { name, exact: true }).click();
  await expect(page).toHaveURL(/\/family\/children\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: `${name}’s day` })).toBeVisible();
}

async function dayOf(page: Page): Promise<Day> {
  const id = new URL(page.url()).pathname.split('/')[3]!;
  const r = await page.request.get(`/v1/family/children/${id}/day`);
  expect(r.status()).toBe(200);
  return (await r.json()) as Day;
}

test.describe('A child’s day (OK-131)', () => {
  test('AC1, AC4, AC6: Maya’s day: screen time against the budget, Apps today, devices and links; no stretch control', async ({ page }) => {
    await signIn(page, SEED.ana);
    await openDay(page, 'Maya');
    const day = await dayOf(page);
    expect(day.tier).toBe('detail');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'Screen time' })).toBeVisible();
    const budget = day.budget.minutes! + day.budget.bonus_minutes;
    await expect(main.getByText(`${dur(day.screen_time)} of ${dur(budget)}`, { exact: true })).toBeVisible();
    // The meter has a text value.
    await expect(main.getByRole('meter')).toHaveAttribute('aria-valuetext', /used of/);
    // Apps today: a list, each row its name, rule and time, read in order.
    const apps = main.getByRole('list', { name: 'Apps today' });
    await expect(apps.getByRole('listitem').filter({ hasText: 'Minecraft' })).toContainText(/Minecraft.*\d+ (h|min)/);
    await expect(main.getByText(/Maya’s MacBook (online|last seen|not seen)/)).toBeVisible();
    await expect(main.getByRole('link', { name: 'Maya’s rules' })).toHaveAttribute('href', /\/family\/rules\?child=[0-9a-f-]{36}$/);
    for (const s of ['Pause now', '+15 min today']) await expect(page.getByText(s)).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    await main.getByRole('link', { name: 'Maya’s activity' }).click();
    await expect(page).toHaveURL(/\/family\/children\/[0-9a-f-]{36}\/activity$/);
  });

  test('AC1: each app’s rule note and time, as the board writes them', async ({ page }) => {
    await page.route('**/v1/family/children/*/day*', async (route) => {
      const real = await route.fetch();
      const body = (await real.json()) as Record<string, unknown>;
      await route.fulfill({
        json: {
          ...body,
          tier: 'detail',
          screen_time: 155,
          budget: { weekday: 'mon', minutes: 180, bonus_minutes: 0 },
          apps: [
            { app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70, rule_note: { kind: 'limit', minutes: 90 } },
            { app_id: 'org.khanacademy.app', name: 'Khan Academy', category: 'school', minutes: 40, rule_note: { kind: 'always_allowed' } },
            { app_id: 'com.roblox.client', name: 'Roblox', category: 'games', minutes: 0, rule_note: { kind: 'blocked' } },
          ],
        },
      });
    });
    await signIn(page, SEED.ana);
    await openDay(page, 'Maya');
    const main = page.getByRole('main');
    await expect(main.getByText('2 h 35 of 3 h', { exact: true })).toBeVisible();
    const rows = main.getByRole('list', { name: 'Apps today' }).getByRole('listitem');
    await expect(rows).toHaveText([/Minecraft\s*Limit 1 h 30 a day\s*1 h 10/, /Khan Academy\s*Always allowed\s*40 min/, /Roblox\s*Not allowed\s*0 min/]);
  });

  test('AC2: Sam’s day: time against the budget and by category, rules without apps; no seeded app string in the DOM', async ({ page }) => {
    await signIn(page, SEED.ana);
    await openDay(page, 'Sam');
    const day = await dayOf(page);
    expect(day.tier).toBe('category');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'Time by category' })).toBeVisible();
    await expect(main.getByRole('list', { name: 'Time by category' }).getByRole('listitem').filter({ hasText: 'Games' })).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Apps today' })).toHaveCount(0);
    const text = await page.locator('body').innerText();
    const markup = await page.content();
    for (const s of SEED.samDetail) {
      expect(text, s).not.toContain(s);
      expect(markup, s).not.toContain(s);
    }
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('AC3: a day with nothing used', async ({ page }) => {
    // Leo has no device and no usage in the seed.
    await signIn(page, SEED.ana);
    await page.getByRole('main').getByRole('region', { name: 'Leo', exact: true }).getByRole('link', { name: 'Leo', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Leo’s day' })).toBeVisible();
    await expect(page.getByText('Nothing used yet today.')).toBeVisible();
  });

  test('AC5: a child no longer in the family', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/family/children/00000000-0000-4000-8000-000000000000');
    await expect(page.getByText('This child is no longer in your family.')).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Today' }).click();
    await expect(page).toHaveURL(/\/family$/);
  });
});

test.describe('A child’s day in French (OK-131 AC6)', () => {
  test.use({ locale: 'fr-CA' });
  test('the labels and durations are French; no key is missing', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await signIn(page, SEED.ana, 'fr');
    await openDayFr(page);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'Temps d’écran' })).toBeVisible();
    await expect(main.getByRole('list', { name: 'Applications aujourd’hui' })).toBeVisible();
    await expect(main.getByText(/\d+ (h|min).* sur \d+ h/).first()).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(RAW_KEY);
    expect(warnings).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
  });
});

async function openDayFr(page: Page) {
  await region(page, 'Maya').getByRole('link', { name: 'Maya', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'La journée de Maya' })).toBeVisible();
}
