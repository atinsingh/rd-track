import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations, sql } from '../quality';
import { CSRF, holdRules } from '../rules';

/**
 * OK-144b — Remove a child: the confirmation dialog on child settings (FR-14, NFR-15, NFR-16;
 * OK-158 AC6 opens it). The removal test adds a child to the Lees (Jin) and removes them for real
 * through the dialog (OK-144a's DELETE), holding the rules lock (the rules specs list the Lees'
 * children under it, as add-child.spec does); the other tests answer the DELETE themselves, so
 * the seed's Maya stays. Clearkin stores no gender, so the sentence names the child twice.
 */
const BODY = (name: string) =>
  `Clearkin will turn off on ${name}’s devices and delete what it keeps about ${name}. Records of your consent stay as the law requires.`;

async function openSettings(page: Page, name: string, region = 'Children') {
  await page.goto('/family/members');
  await page.getByRole('region', { name: region }).getByRole('link', { name: new RegExp(`^${name}\\b`) }).click();
  await expect(page).toHaveURL(/\/family\/children\/[0-9a-f-]{36}\/settings$/);
}

/**
 * Opens the Remove dialog by its button. Under the full suite's load the button can be painted
 * before the page has hydrated, so a click may land with no handler yet: click again until the
 * dialog is open (a click on an open dialog's page is never needed).
 */
async function openRemoveDialog(page: Page, button: string, dialogName: string) {
  const dialog = page.getByRole('dialog', { name: dialogName });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.getByRole('button', { name: button }).click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  return dialog;
}

test.describe('Remove a child (OK-144b)', () => {
  test('AC1–AC3, keyboard only: the dialog explains, focus stays in it, the typed name enables Remove, and the child is removed', async ({ page }, info) => {
    const release = await holdRules();
    let id: string | null = null;
    let removed = false;
    try {
      await signIn(page, SEED.jin);
      const created = await page.request.post('/v1/family/children', {
        headers: CSRF,
        data: { display_name: 'Noa', birth_year: 2017, birth_month: 1, jurisdiction: 'CA-QC', color: 'teal' },
      });
      expect(created.status(), await created.text()).toBe(201);
      id = ((await created.json()) as { id: string }).id;
      await page.goto(`/family/children/${id}/settings`);
      const trigger = page.getByRole('button', { name: 'Remove Noa' });
      await trigger.focus();
      await page.keyboard.press('Enter');

      // AC1: the explanation is the dialog's description, and the dialog asks for the name.
      const dialog = page.getByRole('dialog', { name: 'Remove Noa' });
      await expect(dialog).toHaveAccessibleDescription(BODY('Noa'));
      const field = dialog.getByLabel('Type Noa to confirm');
      // The field to type in has focus when the dialog opens.
      await expect(field).toBeFocused();

      // AC3: focus is trapped: Tab and Shift+Tab past either end never leave the dialog.
      const inDialog = () => page.evaluate(() => !!document.activeElement?.closest('dialog[open]'));
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab');
        expect(await inDialog(), `Tab ${i + 1}`).toBe(true);
      }
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Shift+Tab');
        expect(await inDialog(), `Shift+Tab ${i + 1}`).toBe(true);
      }

      // AC2: a wrong name keeps Remove disabled; the right one enables it.
      const remove = dialog.getByRole('button', { name: 'Remove', exact: true });
      await field.focus();
      await page.keyboard.type('Noah');
      await expect(remove).toBeDisabled();
      await page.keyboard.press('Backspace');
      await expect(remove).toBeEnabled();
      // Shared DoD 5: the primary action is at least 44 × 44 on phones.
      if (info.project.name !== 'desktop-chromium') {
        const box = (await remove.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
      }
      expect(await seriousViolations(page)).toEqual([]);

      // Enter in the field removes, as the Remove button does.
      const deleted = page.waitForResponse((r) => r.url().endsWith(`/v1/family/children/${id}`) && r.request().method() === 'DELETE');
      await page.keyboard.press('Enter');
      const res = await deleted;
      expect(res.status()).toBe(204);
      expect(res.request().postDataJSON()).toEqual({ confirm_name: 'Noa' });
      removed = true;
      await expect(page).toHaveURL(/\/family\/members$/);
      await expect(page.getByRole('status').filter({ hasText: 'Noa was removed.' })).toBeVisible();
      const kids = page.getByRole('region', { name: 'Children' });
      await expect(kids.getByRole('link', { name: /^Ada\b/ })).toBeVisible();
      await expect(kids.getByRole('link', { name: /^Noa\b/ })).toHaveCount(0);
      // OK-144a did it: the family no longer has Noa, and the removal is audited.
      const list = (await (await page.request.get('/v1/family/children')).json()) as { items: { id: string }[] };
      expect(list.items.map((k) => k.id)).not.toContain(id);
      const { rows } = await sql(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'child.removed' AND target_user_id = $1`, [id]);
      expect((rows[0] as { n: number }).n).toBe(1);
    } finally {
      if (id && !removed) await page.request.delete(`/v1/family/children/${id}`, { headers: CSRF, data: { confirm_name: 'Noa' } });
      await release();
    }
  });

  for (const failure of ['a 5xx', 'the network'] as const) {
    test(`AC4: when ${failure} fails the removal, nothing changes and the dialog stays open with the name kept`, async ({ page }) => {
      await page.route('**/v1/family/children/*', async (route) => {
        if (route.request().method() !== 'DELETE') return route.fallback();
        if (failure === 'a 5xx') return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Try again.' } } });
        return route.abort('internetdisconnected');
      });
      await signIn(page, SEED.ana);
      await openSettings(page, 'Maya');
      const dialog = await openRemoveDialog(page, 'Remove Maya', 'Remove Maya');
      await dialog.getByLabel('Type Maya to confirm').fill('Maya');
      const remove = dialog.getByRole('button', { name: 'Remove', exact: true });
      await remove.click();
      await expect(dialog.getByRole('alert')).toHaveText('That didn’t work. Nothing changed. Try again in a moment.');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel('Type Maya to confirm')).toHaveValue('Maya');
      await expect(remove).toBeEnabled();
      await expect(page).toHaveURL(/\/settings$/);
      expect(await seriousViolations(page)).toEqual([]);
    });
  }
});

test.describe('Remove a child in French (OK-144b AC3)', () => {
  test.use({ locale: 'fr-CA' });
  test('the dialog and the line on the Family tab in French; no key is missing', async ({ page }) => {
    await page.route('**/v1/family/children/*', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      await route.fulfill({ status: 204, body: '' });
    });
    const warnings = i18nWarnings(page);
    await signIn(page, SEED.ana, 'fr');
    await openSettings(page, 'Maya', 'Enfants');
    const dialog = await openRemoveDialog(page, 'Retirer Maya', 'Retirer Maya');
    await expect(dialog).toHaveAccessibleDescription(
      'Clearkin se désactivera sur les appareils de Maya et supprimera ce qu’il conserve au sujet de Maya. Les preuves de votre consentement sont gardées comme la loi l’exige.',
    );
    const remove = dialog.getByRole('button', { name: 'Retirer', exact: true });
    await expect(remove).toBeDisabled();
    await dialog.getByLabel('Tapez Maya pour confirmer').fill('Maya');
    expect(await seriousViolations(page)).toEqual([]);
    await remove.click();
    await expect(page).toHaveURL(/\/family\/members$/);
    await expect(page.getByRole('status').filter({ hasText: 'Maya ne fait plus partie de la famille.' })).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(RAW_KEY);
    expect(warnings).toEqual([]);
  });
});
