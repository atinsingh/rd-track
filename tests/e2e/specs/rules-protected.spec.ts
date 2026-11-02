import { expect, test } from '@playwright/test';
import { SEED, signIn } from '../helpers';

/**
 * Journey 2 — the crisis and health exclusion on the Rules screen (PRD FR-77; OK-106 and OK-112
 * AC5, Batch 1: a block-list save naming a protected resource is refused with 422
 * `protected_resource`). The screen must show the refusal and keep the parent's edits.
 */
test.describe('Rules: protected resources', () => {
  test('saving a block list with kidshelpphone.ca/chat is refused with the help-line message', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/family/rules');
    await expect(page.getByRole('heading', { level: 1, name: 'Family rules' })).toBeVisible();

    const sites = page.getByRole('region', { name: 'Websites' }).getByRole('textbox', { name: 'Sites that aren’t allowed' });
    await sites.fill('kidshelpphone.ca/chat');

    const save = page.getByRole('region', { name: 'Save the rules' });
    const refused = page.waitForResponse((r) => r.url().endsWith('/v1/family/rules') && r.request().method() === 'PUT');
    await save.getByRole('button', { name: 'Save rules' }).click();
    const res = await refused;
    expect(res.status()).toBe(422);
    expect((await res.json()).error.code).toBe('protected_resource');

    await expect(save.getByRole('alert')).toContainText('This is a help line. Openkin keeps help lines open for every child.');
    // Nothing saved, and the parent's edit is kept so they can change it.
    await expect(save.getByRole('status')).toHaveText('Unsaved changes.');
    await expect(sites).toHaveValue('kidshelpphone.ca/chat');

    await page.reload();
    await expect(page.getByRole('region', { name: 'Websites' }).getByRole('textbox', { name: 'Sites that aren’t allowed' })).not.toHaveValue(/kidshelpphone/);
  });
});
