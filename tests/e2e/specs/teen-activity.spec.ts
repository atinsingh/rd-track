import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations } from '../quality';

/**
 * OK-138 — the teen activity screen (FR-44, FR-5, NFR-2, RK-16; board TeenActivity.dc.html), on
 * the category variant of `GET /v1/family/children/:id/activity` (OK-136).
 */
interface TeenActivity {
  tier: 'category';
  total: number;
  budget: { minutes: number | null; bonus_minutes: number };
  blocked_count: number;
  badge: { age: number };
}
const dur = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m / 60} h`);

async function openActivity(page: Page, name: string, lang: 'en' | 'fr' = 'en') {
  await page.getByRole('main').getByRole('region', { name, exact: true }).getByRole('link', { name, exact: true }).click();
  const title = lang === 'en' ? `${name}’s activity` : `Activité de ${name}`;
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

test.describe('Teen activity (OK-138)', () => {
  test('AC1, AC2, AC5, AC6: badge, the line on what is seen, total against the budget, categories with text values, the blocked count', async ({ page }) => {
    await signIn(page, SEED.ana);
    const loaded = page.waitForResponse((r) => /\/activity\?range=today$/.test(r.url()));
    await openActivity(page, 'Sam');
    const a = (await (await loaded).json()) as TeenActivity;
    expect(a.tier).toBe('category');
    const main = page.getByRole('main');
    await expect(main.getByText(`TEEN · ${a.badge.age}`, { exact: true })).toBeVisible();
    await expect(main.getByText('Since Sam turned 13 you see time by category only: not the apps, sites or videos.')).toBeVisible();
    await expect(main.getByText(`${dur(a.total)} of ${dur(a.budget.minutes! + a.budget.bonus_minutes)}`, { exact: true })).toBeVisible();
    const cats = main.getByRole('list', { name: 'Time by category' });
    await expect(cats.getByRole('img', { name: /^Games, \d+ (h|min)[^,]*, \d+%$/ })).toBeVisible();
    const tries = a.blocked_count === 1 ? '1 try' : `${a.blocked_count} tries`;
    await expect(main.getByText(a.blocked_count ? `Blocked today: ${tries} · Sam saw the block page` : 'Blocked today: none')).toBeVisible();
    await expect(main.getByRole('link', { name: /Talk about it/ })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('AC3: no seeded app, site, title or blocked-category string anywhere on the page, today or 7 days', async ({ page }) => {
    await signIn(page, SEED.ana);
    await openActivity(page, 'Sam');
    for (const range of ['Today', '7 days']) {
      await page.getByRole('main').getByRole('radio', { name: range }).check();
      await expect(page.getByRole('main').getByRole('list', { name: 'Time by category' })).toBeVisible();
      const text = await page.locator('body').innerText();
      const markup = await page.content();
      for (const s of [...SEED.samDetail, 'adult']) {
        expect(text.toLowerCase(), `${range}: ${s}`).not.toContain(s.toLowerCase());
        expect(markup.toLowerCase(), `${range}: ${s}`).not.toContain(s.toLowerCase());
      }
    }
  });

  test('AC4: Maya in Québec after her switch reads “Since Maya turned 14”', async ({ page }) => {
    await page.route('**/v1/family/children/*/activity*', async (route) => {
      const real = (await (await route.fetch()).json()) as { child_id: string; range: string; from: string; to: string };
      await route.fulfill({
        json: {
          tier: 'category',
          child_id: real.child_id,
          range: real.range,
          from: real.from,
          to: real.to,
          total: 190,
          footer_facts: ['messages_never_shown'],
          badge: { age: 14 },
          teen_age: 14,
          budget: { minutes: 240, bonus_minutes: 0 },
          categories: [{ category: 'social', minutes: 65, pct: 100 }],
          blocked_count: 0,
        },
      });
    });
    await signIn(page, SEED.ana);
    await openActivity(page, 'Maya');
    await expect(page.getByText('Since Maya turned 14 you see time by category only', { exact: false })).toBeVisible();
    await expect(page.getByText('TEEN · 14', { exact: true })).toBeVisible();
    await expect(page.getByRole('tablist')).toHaveCount(0);
  });
});

test.describe('Teen activity in French (OK-138 AC6)', () => {
  test.use({ locale: 'fr-CA' });
  test('French words and durations; no key is missing', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await signIn(page, SEED.ana, 'fr');
    await openActivity(page, 'Sam', 'fr');
    const main = page.getByRole('main');
    await expect(main.getByText('Depuis que Sam a eu 13 ans, vous voyez le temps par catégorie seulement', { exact: false })).toBeVisible();
    await expect(main.getByText(/^Bloqué aujourd’hui : /)).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(RAW_KEY);
    expect(warnings).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
  });
});
