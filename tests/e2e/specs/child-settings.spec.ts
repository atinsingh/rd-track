import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations, sql } from '../quality';
import { childId } from '../requests';
import { holdRules } from '../rules';

/**
 * OK-158 — the Family tab and child settings (FR-14, FR-47, FR-2, FR-4, NFR-9, NFR-15, NFR-16,
 * NFR-22; review S1-3), with OK-144b's Remove dialog. The tests that edit a child hold the rules
 * lock: an edit moves the family's policy revision, and the rules specs save under it.
 */
async function openSettings(page: Page, name: string) {
  await page.goto('/family/members');
  await page.getByRole('region', { name: 'Children' }).getByRole('link', { name: new RegExp(`^${name}\\b`) }).click();
  await expect(page).toHaveURL(/\/family\/children\/[0-9a-f-]{36}\/settings$/);
  await expect(page.getByRole('heading', { level: 1, name: `${name}’s settings` })).toBeVisible();
}

test.describe('The Family tab (OK-158 AC1)', () => {
  test('each child with initial, name, age and device count, and Add a child', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/family/members');
    const kids = page.getByRole('region', { name: 'Children' });
    await expect(kids.getByRole('link', { name: /^Maya\b/ })).toContainText(/12 years old · (\d+ devices?|No devices)$/);
    await expect(kids.getByRole('link', { name: /^Sam\b/ })).toContainText(/15 years old · Teen · (\d+ devices?|No devices)$/);
    await expect(kids.getByRole('link', { name: /^Leo\b/ })).toContainText(/9 years old · (\d+ devices?|No devices)$/);
    await expect(kids.getByRole('link', { name: 'Add a child' })).toHaveAttribute('href', '/family/children/new');
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe('Child settings (OK-158)', () => {
  test('AC2, AC7: edit and save with the keyboard: 200, and child.edited with field names only', async ({ page }) => {
    const release = await holdRules();
    const maya = await childId('Maya');
    try {
      await signIn(page, SEED.ana);
      await openSettings(page, 'Maya');
      const profile = page.getByRole('region', { name: 'Profile' });
      await profile.getByRole('radio', { name: 'Teal' }).check();
      const saved = page.waitForResponse((r) => r.url().endsWith(`/v1/family/children/${maya}`) && r.request().method() === 'PATCH');
      await profile.getByRole('button', { name: 'Save' }).focus();
      await page.keyboard.press('Enter');
      const res = await saved;
      expect(res.status()).toBe(200);
      expect(res.request().postDataJSON()).toEqual({ color: 'teal' });
      await expect(profile.getByRole('status')).toHaveText('Saved.');
      const { rows } = await sql(`SELECT metadata FROM audit_logs WHERE action = 'child.edited' AND target_user_id = $1 ORDER BY id DESC LIMIT 1`, [maya]);
      expect((rows[0] as { metadata: { fields: string[] } }).metadata.fields).toEqual(['color']);
      expect(JSON.stringify(rows[0])).not.toContain('teal');
      expect(await seriousViolations(page)).toEqual([]);
    } finally {
      await page.request.patch(`/v1/family/children/${maya}`, { headers: { 'x-rd-csrf': '1' }, data: { color: 'amber' } });
      await release();
    }
  });

  test('AC3: a birth year that makes Sam less private waits, with Cancel the change', async ({ page }) => {
    const release = await holdRules();
    const sam = await childId('Sam');
    try {
      await signIn(page, SEED.ana);
      await openSettings(page, 'Sam');
      const profile = page.getByRole('region', { name: 'Profile' });
      await profile.getByLabel('Birth year').selectOption('2014');
      const saved = page.waitForResponse((r) => r.url().endsWith(`/v1/family/children/${sam}`) && r.request().method() === 'PATCH');
      await profile.getByRole('button', { name: 'Save' }).click();
      expect((await saved).status()).toBe(202);
      const banner = page.getByRole('region', { name: 'A change is waiting' });
      await expect(banner).toContainText('This change makes Sam’s settings less private. Sam will be told, and it takes effect 7 days after Sam’s device shows it.');
      await expect(banner).toContainText('Waiting for Sam’s device to show this change.');
      // The profile still shows the year in force.
      await expect(profile.getByLabel('Birth year')).toHaveValue('2011');
      const cancelled = page.waitForResponse((r) => r.url().endsWith(`/v1/family/children/${sam}/pending-change`) && r.request().method() === 'DELETE');
      await banner.getByRole('button', { name: 'Cancel the change' }).click();
      expect((await cancelled).status()).toBe(204);
      await expect(banner).toHaveCount(0);
    } finally {
      await page.request.delete(`/v1/family/children/${sam}/pending-change`, { headers: { 'x-rd-csrf': '1' } });
      await release();
    }
  });

  test('AC4, AC7: who looked: Ana’s look at Maya’s day, newest first, with time elements', async ({ page }) => {
    await signIn(page, SEED.ana);
    // Ana opens Maya's day (OK-132 writes the view).
    await page.getByRole('main').getByRole('region', { name: 'Maya', exact: true }).getByRole('link', { name: 'Maya', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Maya’s day' })).toBeVisible();
    await openSettings(page, 'Maya');
    const looked = page.getByRole('region', { name: 'Who looked' });
    const first = looked.getByRole('listitem').filter({ hasText: /^Ana looked at Maya’s day at / }).first();
    await expect(first).toBeVisible();
    await expect(first.locator('time')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/);
  });

  test('AC4: the exact lines, from a mocked list', async ({ page }) => {
    // CR1c-10: the page's clock is pinned (noon in Toronto), and the look is 5 minutes before it,
    // so the "today" form holds at any hour the suite runs (00:00–00:05 included).
    const NOW = new Date('2026-11-03T12:00:00-05:00');
    await page.clock.setFixedTime(NOW);
    await page.route('**/v1/family/children/*/views', (route) =>
      route.fulfill({
        json: {
          child_id: '00000000-0000-4000-8000-000000000000',
          items: [
            { kind: 'view', viewer_name: 'Ana', surface: 'day', at: new Date(NOW.getTime() - 5 * 60_000).toISOString() },
            { kind: 'change', field_names: ['birth_year'], at: '2026-11-02T15:00:00.000Z' },
          ],
        },
      }),
    );
    await signIn(page, SEED.ana);
    await openSettings(page, 'Maya');
    const rows = page.getByRole('region', { name: 'Who looked' }).getByRole('listitem');
    await expect(rows).toHaveText([/^Ana looked at Maya’s day at 11:55\s?a\.m\.$/, 'Birth year changed on Nov 2']);
  });

  test('AC5: Preview what Maya sees: her language (French) and under-13 register, the rules as a definition list', async ({ page }) => {
    await signIn(page, SEED.ana);
    await openSettings(page, 'Maya');
    await page.getByRole('link', { name: 'Preview what Maya sees' }).click();
    await expect(page).toHaveURL(/\/family\/children\/[0-9a-f-]{36}\/preview$/);
    const card = page.locator('[lang="fr-CA"]').filter({ hasText: 'Ce qu’Ana et Marc Moreno peuvent voir' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Les applications que tu utilises et combien de temps chaque jour.');
    await expect(card.locator('dl dt').first()).toBeVisible();
    await expect(card.locator('dl').first()).toContainText('Tu peux demander plus de temps.');
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('AC5: Sam’s preview lists time by category, not apps, sites or videos', async ({ page }) => {
    await signIn(page, SEED.ana);
    await openSettings(page, 'Sam');
    await page.getByRole('link', { name: 'Preview what Sam sees' }).click();
    const main = page.getByRole('main');
    await expect(main).toContainText('How long you spend on screens each day, by category (like games or school).');
    await expect(main).not.toContainText('Which apps you use');
    await expect(main).not.toContainText('Which websites you visit');
    const text = await page.locator('body').innerText();
    const markup = await page.content();
    for (const s of SEED.samDetail) {
      expect(text, s).not.toContain(s);
      expect(markup, s).not.toContain(s);
    }
  });

  test('AC6 (OK-144b): Remove Maya opens the dialog: typed name, Escape returns focus; Remove lands on Family', async ({ page }) => {
    // The DELETE is answered here: the seed's Maya stays.
    let deleted = false;
    await page.route('**/v1/family/children/*', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      deleted = true;
      expect(route.request().postDataJSON()).toEqual({ confirm_name: 'Maya' });
      await route.fulfill({ status: 204, body: '' });
    });
    await signIn(page, SEED.ana);
    await openSettings(page, 'Maya');
    const trigger = page.getByRole('button', { name: 'Remove Maya' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Remove Maya' });
    await expect(dialog).toContainText('Clearkin will turn off on Maya’s devices and delete what it keeps about Maya. Records of your consent stay as the law requires.');
    const remove = dialog.getByRole('button', { name: 'Remove', exact: true });
    await expect(remove).toBeDisabled();
    await dialog.getByLabel('Type Maya to confirm').fill('maya');
    await expect(remove).toBeDisabled();
    expect(await seriousViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await dialog.getByLabel('Type Maya to confirm').fill('Maya');
    await remove.click();
    await expect(page).toHaveURL(/\/family\/members$/);
    await expect(page.getByText('Maya was removed.')).toBeVisible();
    expect(deleted).toBe(true);
  });
});

test.describe('Child settings in French (OK-158 AC7)', () => {
  test.use({ locale: 'fr-CA' });
  test('sections, who looked and the preview link in French; no key is missing', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await signIn(page, SEED.ana, 'fr');
    await page.goto('/family/members');
    await page.getByRole('region', { name: 'Enfants' }).getByRole('link', { name: /^Maya\b/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Réglages de Maya' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Qui a regardé' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Aperçu de ce que voit Maya' })).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(RAW_KEY);
    expect(warnings).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
  });
});
