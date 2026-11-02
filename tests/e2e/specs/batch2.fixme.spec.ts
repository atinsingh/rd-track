import { expect, test } from '@playwright/test';
import { SEED, signIn } from '../helpers';

/**
 * Journeys that need Batch 2+ screens (stories §10.5 and slices 2a–2f). Each is written from the
 * story's acceptance criteria with role and label selectors, and marked `test.fixme` until its
 * screen lands; remove the `.fixme` in the story's PR. Steps and expected results are the AC.
 */

// OK-114's Rules journeys (tabs, a child override, Reset to family, stale save) are in rules.spec.ts.

test.describe('A child’s day (OK-131, slice 2b)', () => {
  test.fixme('under-13: Maya’s day lists apps with rule notes and time', async ({ page }) => {
    // AC1: "Screen time 2 h 35 of 3 h" meter, "Apps today" with rule note and time, devices line,
    // links to Maya's activity and rules.
    await signIn(page, SEED.ana);
    // OK-121: the child's name on their Today card opens their day.
    await page.getByRole('region', { name: 'Maya', exact: true }).getByRole('link', { name: 'Maya', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Apps today' })).toBeVisible();
    await expect(page.getByRole('list').getByRole('listitem').filter({ hasText: 'Minecraft' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Maya’s activity/ })).toBeVisible();
  });

  test.fixme('teen: Sam’s day shows categories only, no seeded app string in the DOM', async ({ page }) => {
    // AC2: time against budget and time per category; DOM tier test.
    await signIn(page, SEED.ana);
    await page.getByRole('region', { name: 'Sam', exact: true }).getByRole('link', { name: 'Sam', exact: true }).click();
    await expect(page.getByText(/Games/)).toBeVisible();
    const text = await page.locator('body').innerText();
    for (const s of SEED.samDetail) expect(text).not.toContain(s);
  });
});

// OK-124's Requests journeys (answer +15, two parents, expiry, Allow on an unblock) are in requests.spec.ts;
// OK-135 adds the alerts list there.

test.describe('Activity (OK-137, OK-138, slice 2d)', () => {
  test.fixme('under-13: Maya’s activity has Websites | Apps and social tabs', async ({ page }) => {
    // OK-137 AC1, AC3: tabs read exactly "Websites | Apps and social"; footer "Maya can see this same list."
    await signIn(page, SEED.ana);
    await expect(page.getByRole('tablist').getByRole('tab')).toHaveText(['Websites', 'Apps and social']);
    await expect(page.getByText('Maya can see this same list.', { exact: false })).toBeVisible();
  });

  test.fixme('teen: Sam’s activity is by category, with a blocked count only', async ({ page }) => {
    // OK-138 AC1–AC3: "Since Sam turned 13 you see time by category only…", "Blocked today: N tries ·
    // Sam saw the block page"; no seeded app, site, title or blocked-category string.
    await signIn(page, SEED.ana);
    await expect(page.getByText('Since Sam turned 13 you see time by category only', { exact: false })).toBeVisible();
    const text = await page.locator('body').innerText();
    for (const s of SEED.samDetail) expect(text).not.toContain(s);
  });
});

test.describe('Add a child (OK-141, slice 2e)', () => {
  test.fixme('Québec hint, under-18 limit, then Connect devices (step 2 of 3)', async ({ page }) => {
    // AC1: Québec → "In Québec, teen settings start at 14." AC4: 18+ → "Openkin is for children under 18."
    // and Continue disabled. AC6: Continue → "Connect <Name>'s devices" (Step 2 of 3).
    await signIn(page, SEED.ana);
    await page.getByRole('link', { name: 'Add a child' }).click();
    await page.getByLabel('Name').fill('Zoé');
    await page.getByLabel('Province or territory').selectOption({ label: 'Québec' });
    await expect(page.getByText('In Québec, teen settings start at 14.')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Step 2 of 3')).toBeVisible();
  });
});

test.describe('Connect devices (OK-145, slice 2f)', () => {
  test.fixme('four device options with their status in the name', async ({ page }) => {
    // OK-145 AC1–AC2: "Mac or Windows computer", "Android phone or tablet, coming soon", "iPhone or iPad,
    // coming soon", "Chromebook, coming later"; "One device belongs to one child".
    await signIn(page, SEED.ana);
    await page.goto('/family/connect');
    await expect(page.getByRole('link', { name: /Mac or Windows computer/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Android phone or tablet, coming soon' })).toBeVisible();
    await expect(page.getByText('One device belongs to one child')).toBeVisible();
  });
  // OK-109b's approval on /connect (keyboard only, with the attestation) is in connect.spec.ts.
});
