import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';

/** Journey 6 — accessibility (PRD NFR-15; shared DoD item 5): axe, 0 serious or critical. */
async function seriousViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)) }));
}

test.describe('Accessibility (axe)', () => {
  test('Today has no serious or critical violations', async ({ page }) => {
    await signIn(page, SEED.ana);
    await expect(page.getByRole('region', { name: 'Sam' }).getByRole('meter', { name: /time left today/ })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('Rules has no serious or critical violations', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/family/rules');
    await expect(page.getByRole('region', { name: 'Save the rules' })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

  // OK-162 AC3: the inset grouped list, the large title and (on phones) the tab bar.
  test('Settings has no serious or critical violations', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/me/settings');
    await expect(page.getByRole('region', { name: 'Account', exact: true })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('Sign-in has no serious or critical violations', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});
