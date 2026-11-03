import { expect, test } from '@playwright/test';
import { SEED, signIn } from '../helpers';

/**
 * Journeys that need Batch 2+ screens (stories §10.5 and slices 2a–2f). Each is written from the
 * story's acceptance criteria with role and label selectors, and marked `test.fixme` until its
 * screen lands; remove the `.fixme` in the story's PR. Steps and expected results are the AC.
 */

// OK-114's Rules journeys (tabs, a child override, Reset to family, stale save) are in rules.spec.ts.

// OK-131's day journeys (Maya, Sam, the empty day, a removed child, French) are in child-day.spec.ts.

// OK-124's Requests journeys (answer +15, two parents, expiry, Allow on an unblock) are in requests.spec.ts;
// OK-135 adds the alerts list there.

// OK-137's and OK-138's activity journeys are in activity.spec.ts and teen-activity.spec.ts.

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

// OK-145's Connect devices journeys (the four options, the lines, polling, setup) are in connect-devices.spec.ts;
// OK-109b's approval on /connect (keyboard only, with the attestation) is in connect.spec.ts.
