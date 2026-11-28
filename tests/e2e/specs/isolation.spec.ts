import { expect, test } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { childId } from '../requests';

/**
 * Fail-closed tenancy through the running stack (OK-101a, ADR-0014; UAT-30 step 5, found in the
 * Batch 2b UAT dry-run, 06 scripts §4.4 F-B2B-1). The Batch 2b child routes (a child's day,
 * Activity, who looked) find the child through row-level security alone, as the architecture
 * means them to. The suite's API must therefore run as `rd_app`, never as the database owner: a
 * superuser bypasses RLS, and the Lees' parent then got 500 (the day and Activity) and 200 (who
 * looked) for the Morenos' child instead of 404. Read-only.
 */
test.describe('Another family’s child (OK-101a, OK-130 AC4, OK-136 AC6, OK-132 AC3)', () => {
  test('the Lees’ parent gets 404 for Maya’s day, Activity, who looked, preview and rules', async ({ page }) => {
    const maya = await childId('Maya');
    await signIn(page, SEED.jin);
    for (const p of ['day', 'activity?range=today', 'activity?range=7d', 'views', 'transparency', 'rules']) {
      const res = await page.request.get(`/v1/family/children/${maya}/${p}`);
      expect(res.status(), p).toBe(404);
    }
  });
});
