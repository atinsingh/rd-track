import { expect, test } from '@playwright/test';
import { SEED, openNav, signIn } from '../helpers';

/**
 * Journey 5 — English and French (PRD NFR-16; shared DoD item 4). Ana has no language of her
 * own and the family none either, so the browser's fr-CA decides.
 */
test.describe('French', () => {
  test.use({ locale: 'fr-CA' });

  test('the sign-in and Today pages render in French', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1, name: 'Connexion' })).toBeVisible();

    await signIn(page, SEED.ana, 'fr');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();
    // Today (OK-121): the cards' own copy in French.
    await expect(main.getByRole('region', { name: 'Sam' }).getByText('Ado', { exact: true })).toBeVisible();
    await expect(main.getByRole('region', { name: 'Sam' })).toContainText('restantes sur');
    await expect(main.getByRole('region', { name: 'Leo' }).getByText('Aucun appareil pour l’instant.', { exact: false })).toBeVisible();
    await expect(main.getByRole('region', { name: 'Leo' }).getByRole('link', { name: 'Connecter des appareils' })).toBeVisible();
    await expect(main.getByRole('region', { name: 'Maya' }).getByRole('meter', { name: 'Temps restant aujourd’hui pour Maya' })).toBeVisible();
    await openNav(page, 'fr');
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Aujourd’hui' })).toBeVisible();
    await expect(page.getByRole('navigation').getByRole('button', { name: 'Se déconnecter' })).toBeVisible();

    // No English left over, and no raw catalogue key.
    const text = await main.innerText();
    for (const en of ['Teen', 'left of', 'No devices yet', 'Connect devices', 'Apps today']) expect(text).not.toContain(en);
    expect(text).not.toMatch(/\bfam\.[a-z]+\.[a-zA-Z]+/);
  });

  test('the page declares its language as French (lang="fr-CA")', async ({ page }) => {
    await signIn(page, SEED.ana, 'fr');
    await expect(page.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
  });

  test('OK-121 AC8: durations follow the fr-CA format ("1 h 30", "25 min")', async ({ page }) => {
    // Steps: fr-CA browser, sign in as Ana → /family.
    // Expected (shared DoD 4, OK-121 AC8): Sam's line uses the catalogue formatter, e.g. "3 h 30", never "3h 30m".
    await signIn(page, SEED.ana, 'fr');
    const sam = page.getByRole('region', { name: 'Sam' });
    await expect(sam).toContainText(/(\d+ h( \d\d)?|\d+ min) restantes sur \d+ h/);
    await expect(sam).not.toContainText(/\d+h \d+m/);
  });
});
