import { expect, test } from '@playwright/test';
import { SEED, signIn, signOut } from '../helpers';

/** Journey 4 — sign-out, and what a signed-out visitor gets. */
test.describe('Signed out', () => {
  for (const path of ['/family', '/family/rules', '/me/settings']) {
    test(`opening ${path} signed out goes to sign-in and comes back after it`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(`/login?next=${encodeURIComponent(path)}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();

      await page.getByLabel('Email').fill(SEED.ana);
      await page.getByLabel('Password').fill(SEED.password);
      await page.getByRole('button', { name: /^Sign in/ }).click();
      await expect(page).toHaveURL(path);
    });
  }

  test('a wrong password is refused and no session is made', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(SEED.ana);
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: /^Sign in/ }).click();
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
    expect((await page.request.get('/v1/me')).status()).toBe(401);
  });
});

test.describe('Sign out', () => {
  test('signing out ends the session: the family pages need sign-in again', async ({ page }) => {
    await signIn(page, SEED.marc);
    await expect(page.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();

    await signOut(page);
    await expect(page).toHaveURL(/\/login$/);
    expect((await page.request.get('/v1/me')).status()).toBe(401);

    await page.goto('/family');
    await expect(page).toHaveURL('/login?next=%2Ffamily');
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: SEED.family })).toHaveCount(0);
  });
});
