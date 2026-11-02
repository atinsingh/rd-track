import { expect, test } from '@playwright/test';
import { SEED, signIn } from '../helpers';

/**
 * Journey 1 — a parent signs in and sees the family's day (PRD journey "Ana checks the day";
 * OK-120 Today API, Batch 1; the screen is rebuilt in OK-121, Batch 2).
 */
test.describe('Today', () => {
  test('a parent signs in and sees one card per child, with Sam (a teen) category-only', async ({ page }) => {
    await signIn(page, SEED.ana);

    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();

    const maya = main.getByRole('region', { name: 'Maya' });
    const sam = main.getByRole('region', { name: 'Sam' });
    const leo = main.getByRole('region', { name: 'Leo' });
    await expect(maya.getByRole('heading', { name: 'Maya' })).toBeVisible();
    await expect(sam.getByRole('heading', { name: 'Sam' })).toBeVisible();
    await expect(leo.getByRole('heading', { name: 'Leo' })).toBeVisible();

    // Each card has screen time against the day's budget, as a meter with a text equivalent.
    await expect(maya.getByRole('img', { name: /today/ })).toBeVisible();
    await expect(sam.getByRole('img', { name: /today/ })).toBeVisible();

    // Sam is 15: the teen badge, and no app, site or blocked target anywhere on the page.
    await expect(sam.getByText('Teen', { exact: true })).toBeVisible();
    await expect(maya.getByText('Teen', { exact: true })).toHaveCount(0);
    const text = await page.locator('body').innerText();
    for (const s of SEED.samDetail) expect(text, `"${s}" (Sam's detail) must not render`).not.toContain(s);

    // Leo has no computer (seed): the card says so.
    await expect(leo.getByText('No computer connected yet')).toBeVisible();
  });

  test('the Today data behind the screen: app cards for Maya, category cards for Sam', async ({ page }) => {
    await signIn(page, SEED.ana);
    const res = await page.request.get('/v1/family/today');
    expect(res.status()).toBe(200);
    // TodayDTO (packages/contracts/src/visibility.ts): `top_apps` for the detail tier, `categories` for a teen.
    const today = (await res.json()) as { family_name: string; children: { tier: 'detail' | 'category'; top_apps?: { name: string }[] }[] };
    expect(today.family_name).toBe(SEED.family);
    const raw = JSON.stringify(today);
    const byTier = Object.groupBy(today.children, (c) => c.tier);
    expect(byTier.detail?.length).toBeGreaterThanOrEqual(1);
    expect(byTier.category).toHaveLength(1);
    const mayaApps = byTier.detail!.flatMap((c) => c.top_apps ?? []).map((a) => a.name);
    expect(mayaApps).toContain('Minecraft');
    expect(byTier.category![0]).not.toHaveProperty('top_apps');
    for (const s of SEED.samDetail) expect(raw).not.toContain(s);
  });

  test.fixme('OK-121 (Batch 2): Maya’s card lists up to three apps with time; Sam’s card lists categories only', async ({ page }) => {
    // Steps: sign in as Ana → /family.
    // Expected (OK-121 AC1–AC3): Maya's card lists up to three apps with time ("Minecraft 1 h 10");
    // Sam's card reads "… left of … · Social, Games, …"; the DOM has no seeded app, site or title for Sam;
    // each meter has role="meter" and aria-valuetext "25 minutes left of 3 hours".
    await signIn(page, SEED.ana);
    const maya = page.getByRole('region', { name: 'Maya' });
    await expect(maya.getByRole('listitem').filter({ hasText: 'Minecraft' })).toBeVisible();
    await expect(maya.getByRole('meter')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Sam' }).getByText(/Games/)).toBeVisible();
  });
});
