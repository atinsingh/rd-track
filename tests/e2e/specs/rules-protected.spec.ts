import { expect, test } from '@playwright/test';
import { SEED, signIn } from '../helpers';

/**
 * Journey 2 — the crisis and health exclusion on the Rules screen (PRD FR-77; OK-106 and OK-112
 * AC5, Batch 1: a block-list save naming a protected resource is refused with 422
 * `protected_resource`). The screen must show the refusal and keep the parent's edits.
 *
 * OK-128: the Websites editor refuses a help line inline before anything is sent (rules-web.spec).
 * Here the screen doesn't know the list (its request is answered empty), so the API's refusal is
 * what the parent sees: the server is the guard, the inline check only a courtesy.
 */
test.describe('Rules: protected resources', () => {
  test('saving a block list with kidshelpphone.ca/chat is refused with the help-line message', async ({ page }) => {
    await page.route('**/v1/family/protected-resources', (r) => r.fulfill({ json: { items: [] } }));
    await signIn(page, SEED.ana);
    await page.goto('/family/rules');
    await expect(page.getByRole('heading', { level: 1, name: 'Rules' })).toBeVisible();

    const web = page.getByRole('tabpanel', { name: 'Everyone' }).getByRole('region', { name: 'Websites' });
    await web.getByRole('button', { name: 'Edit websites' }).click();
    await web.getByRole('textbox', { name: 'Sites that aren’t allowed', exact: true }).fill('kidshelpphone.ca/chat');
    await web.getByRole('button', { name: 'Add to Sites that aren’t allowed' }).click();
    const listed = web.getByRole('list', { name: 'Sites that aren’t allowed', exact: true }).getByRole('listitem');
    await expect(listed).toHaveText(['kidshelpphone.ca']);

    const save = page.getByRole('region', { name: 'Save the rules' }).first();
    const refused = page.waitForResponse((r) => r.url().endsWith('/v1/family/rules') && r.request().method() === 'PUT');
    await save.getByRole('button', { name: 'Save rules' }).click();
    const res = await refused;
    expect(res.status()).toBe(422);
    expect((await res.json()).error.code).toBe('protected_resource');

    await expect(save.getByRole('alert')).toContainText('This is a help line. Clearkin keeps help lines open for every child.');
    // Nothing saved, and the parent's edit is kept so they can change it.
    await expect(save.getByRole('status')).toHaveText('Unsaved changes.');
    await expect(listed).toHaveText(['kidshelpphone.ca']);

    await page.reload();
    await expect(page.getByRole('tabpanel', { name: 'Everyone' }).getByRole('region', { name: 'Websites' })).not.toContainText('kidshelpphone');
  });
});
