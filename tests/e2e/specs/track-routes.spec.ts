import { expect, test } from '@playwright/test';
import { SEED, signIn } from '../helpers';

/**
 * Journey 3 — a family can't reach Track's workforce features (PRD RK-9; OK-102, Batch 1:
 * route audiences, 403 `not_available`; the web shell sends a family to /family).
 */
test.describe('Track routes for a family', () => {
  test('the API answers 403 not_available to a parent session on Track routes', async ({ page }) => {
    await signIn(page, SEED.ana);
    for (const route of ['/v1/projects', '/v1/teams', '/v1/me/sessions']) {
      const res = await page.request.get(route);
      expect(res.status(), route).toBe(403);
      expect((await res.json()).error.code, route).toBe('not_available');
    }
  });

  test('opening a Track page lands a family parent on /family', async ({ page }) => {
    await signIn(page, SEED.ana);
    for (const path of ['/timesheets', '/projects', '/team']) {
      await page.goto(path);
      await expect(page, `${path} should send a family home`).toHaveURL(/\/family$/);
      await expect(page.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();
    }
  });
});
