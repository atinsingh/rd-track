import { expect, test } from '@playwright/test';
import { SEED, signIn } from '../helpers';

/**
 * Journeys that need Batch 2+ screens (stories §10.5 and slices 2a–2f). Each is written from the
 * story's acceptance criteria with role and label selectors, and marked `test.fixme` until its
 * screen lands; remove the `.fixme` in the story's PR. Steps and expected results are the AC.
 */

test.describe('Rules (OK-114, Batch 2)', () => {
  test.fixme('tabs per child, and a child override with "Reset to family"', async ({ page }) => {
    // AC1: tabs read Everyone | Maya | Leo | Sam. AC2: Maya tab → Saturday 4 h → Save →
    // "Saved. Maya's devices will use the new rules within a minute." and "Maya differs" on Saturday.
    await signIn(page, SEED.ana);
    await page.goto('/family/rules');
    const tabs = page.getByRole('tablist');
    await expect(tabs.getByRole('tab')).toHaveText(['Everyone', 'Maya', 'Leo', 'Sam']);
    await tabs.getByRole('tab', { name: 'Maya' }).click();
    await page.getByRole('combobox', { name: 'Sat' }).selectOption({ label: '4 h' });
    await page.getByRole('button', { name: 'Save rules' }).click();
    await expect(page.getByRole('status')).toContainText('Saved. Maya’s devices will use the new rules within a minute.');
    await expect(page.getByText('Maya differs')).toBeVisible();
    await page.getByRole('button', { name: 'Reset to family' }).click();
    await expect(page.getByText('Maya differs')).toHaveCount(0);
  });

  test.fixme('a stale save shows Reload and overwrites nothing (shared DoD 8)', async ({ page }) => {
    // AC4: Marc saves first → Ana's save → "These rules changed since you opened them. Reload to see Marc's changes." + Reload.
    await signIn(page, SEED.ana);
    await page.goto('/family/rules');
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  });
});

test.describe('A child’s day (OK-131, slice 2b)', () => {
  test.fixme('under-13: Maya’s day lists apps with rule notes and time', async ({ page }) => {
    // AC1: "Screen time 2 h 35 of 3 h" meter, "Apps today" with rule note and time, devices line,
    // links to Maya's activity and rules.
    await signIn(page, SEED.ana);
    await page.getByRole('link', { name: 'Open Maya' }).click();
    await expect(page.getByRole('heading', { name: 'Apps today' })).toBeVisible();
    await expect(page.getByRole('list').getByRole('listitem').filter({ hasText: 'Minecraft' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Maya’s activity/ })).toBeVisible();
  });

  test.fixme('teen: Sam’s day shows categories only, no seeded app string in the DOM', async ({ page }) => {
    // AC2: time against budget and time per category; DOM tier test.
    await signIn(page, SEED.ana);
    await page.getByRole('link', { name: 'Open Sam' }).click();
    await expect(page.getByText(/Games/)).toBeVisible();
    const text = await page.locator('body').innerText();
    for (const s of SEED.samDetail) expect(text).not.toContain(s);
  });
});

test.describe('Requests and alerts (OK-124, OK-135)', () => {
  test.fixme('answer Maya’s time request with +15 min', async ({ page }) => {
    // OK-124 AC1–AC2 (needs seed v2 OK-147 or a device request from OK-122): the card reads
    // "Maya asks for more time" with +15/+30/+60 min and Not now; +15 → "You said yes: +15 min"
    // and the Today banner disappears. AC6: the buttons are a group "Answer Maya's request".
    await signIn(page, SEED.ana);
    await page.getByRole('button', { name: 'Answer' }).click();
    const group = page.getByRole('group', { name: 'Answer Maya’s request' });
    await group.getByRole('button', { name: '+15 min' }).click();
    await expect(page.getByText('You said yes: +15 min')).toBeVisible();
  });

  test.fixme('Leo’s unblock request: Allow adds it to the always-allowed list', async ({ page }) => {
    // OK-135 AC1: "Leo asks to unblock scratch.mit.edu" → Allow → "You allowed it. It is on the always-allowed list now."
    await signIn(page, SEED.ana);
    await expect(page.getByText('Leo asks to unblock scratch.mit.edu')).toBeVisible();
    await page.getByRole('button', { name: 'Allow' }).click();
    await expect(page.getByRole('alert')).toContainText('You allowed it. It is on the always-allowed list now.');
  });
});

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

test.describe('Connect devices (OK-145, OK-109b, slice 2f)', () => {
  test.fixme('four device options with their status in the name', async ({ page }) => {
    // OK-145 AC1–AC2: "Mac or Windows computer", "Android phone or tablet, coming soon", "iPhone or iPad,
    // coming soon", "Chromebook, coming later"; "One device belongs to one child".
    await signIn(page, SEED.ana);
    await page.goto('/family/connect');
    await expect(page.getByRole('link', { name: /Mac or Windows computer/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Android phone or tablet, coming soon' })).toBeVisible();
    await expect(page.getByText('One device belongs to one child')).toBeVisible();
  });

  test.fixme('approve a link code for Maya on /connect (keyboard only)', async ({ page }) => {
    // OK-109b AC1, AC3, AC5: "Is this code ABCD-EFGH? …", pick Maya, tick the statement, Approve →
    // "Maya's computer is connected." Needs a link code from OK-109a's API.
    await signIn(page, SEED.ana);
    await page.goto('/connect?code=ABCD-EFGH');
    await page.getByRole('radio', { name: 'Maya' }).check();
    await page.getByRole('checkbox', { name: /used by my child, Maya, who is under 18/ }).check();
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('Maya’s computer is connected.')).toBeVisible();
  });
});
