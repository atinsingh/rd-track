import AxeBuilder from '@axe-core/playwright';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { DATABASE_URL, ROOT } from '../env';
import { SEED, signIn } from '../helpers';
import { holdRemoval } from '../requests';

/**
 * OK-164 — removal protection screens (PRD FR-7, FR-87, NFR-21, NFR-22; boards Protection,
 * AllowRemoval, Rules). A parent whose sign-in is more than 5 minutes old turns protection on
 * for a seeded computer through "Confirm it's you", allows its removal for 10 minutes and sees
 * the expiry, then shows a one-time parent code (8 digits) that is gone once the sheet closes.
 *
 * The three projects run in parallel against one seed, so each works on its own computer (and
 * signs in as a parent of that computer's family): nothing one project changes is read by
 * another.
 */
const require = createRequire(path.join(ROOT, 'apps/api/package.json'));
const { Client } = require('pg') as typeof import('pg');

const BY_PROJECT: Record<string, { email: string; device: string }> = {
  'desktop-chromium': { email: SEED.ana, device: 'Maya’s MacBook' },
  'iPhone 14': { email: SEED.marc, device: 'Sam’s Windows laptop' },
  'Pixel 7': { email: SEED.jin, device: 'Ada’s laptop' },
};

async function sql(text: string, args: unknown[]) {
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  try {
    return await c.query(text, args);
  } finally {
    await c.end();
  }
}

/** This browser's session last authenticated 10 minutes ago: the removal routes need step-up. */
async function ageSession(context: BrowserContext) {
  const cookie = (await context.cookies()).find((c) => c.name === 'rd_session');
  expect(cookie, 'session cookie').toBeTruthy();
  const hash = createHash('sha256').update(cookie!.value).digest('hex');
  const r = await sql(`UPDATE user_sessions SET authenticated_at = now() - interval '10 minutes' WHERE token_hash = $1`, [hash]);
  expect(r.rowCount).toBe(1);
}

async function seriousViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)) }));
}

test.describe('Removal protection (OK-164)', () => {
  test('turn on through "Confirm it’s you", allow for 10 minutes, show a code that goes when the sheet closes', async ({ page, context }, info) => {
    const { email, device } = BY_PROJECT[info.project.name]!;
    // CCc-6: removal-review.spec also writes approvals on Maya's MacBook.
    const release = device === 'Maya’s MacBook' ? await holdRemoval() : async () => undefined;
    try {
    // A retry starts from the seed's state: protection off, no approval open.
    await sql(`UPDATE devices SET removal_protection = 'off', protection_state = NULL, protection_reason = NULL WHERE name = $1`, [device]);
    await sql(`DELETE FROM device_removal_approvals WHERE device_id IN (SELECT id FROM devices WHERE name = $1)`, [device]);

    await signIn(page, email);
    await ageSession(context);
    await page.goto('/family/protection');
    await expect(page.getByRole('heading', { level: 1, name: 'Removal protection' })).toBeVisible();
    await expect(page.getByText('Only a parent can remove Clearkin from a protected device.', { exact: false })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);

    // Turn on: a confirmation that names the device, then step-up.
    await page.getByRole('button', { name: `Turn on removal protection for ${device}` }).click();
    const confirm = page.getByRole('dialog', { name: `Turn on removal protection for ${device}?` });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Turn on', exact: true }).click();

    const stepUp = page.getByRole('dialog', { name: 'Confirm it’s you' });
    await expect(stepUp).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    // A wrong password is refused in the sheet; the parent stays signed in.
    await stepUp.getByLabel('Password').fill('not-the-password');
    await stepUp.getByRole('button', { name: 'Confirm' }).click();
    await expect(stepUp.getByRole('alert')).toHaveText('That isn’t right. Try again.');
    await expect(page).toHaveURL(/\/family\/protection$/);
    await stepUp.getByLabel('Password').fill(SEED.password);
    await stepUp.getByRole('button', { name: 'Confirm' }).click();
    await expect(stepUp).toBeHidden();

    await expect(page.getByRole('status').filter({ hasText: `Removal protection is on for ${device}.` })).toBeVisible();
    // CC-2: "Protected" only once the device says so; until its heartbeat does, it is waiting.
    await expect(page.getByText(`Waiting for ${device} to confirm protection.`, { exact: false })).toBeVisible();
    // The device's heartbeat reports protection {state: 'on'} (as POST /v1/device/heartbeat stores it).
    await sql(`UPDATE devices SET protection_state = 'on' WHERE name = $1`, [device]);
    await page.reload();
    await expect(page.getByText(`Waiting for ${device} to confirm protection.`, { exact: false })).toHaveCount(0);
    await expect(page.getByText(/^Protected\. Only a parent can remove Clearkin/).first()).toBeVisible();
    const allow = page.getByRole('button', { name: `Allow removal of Clearkin from ${device}` });
    await expect(allow).toBeVisible();
    await expect(page.getByRole('button', { name: `Turn off removal protection for ${device}` })).toBeVisible();

    // Allow removal: for 10 minutes, and the expiry.
    await allow.click();
    const sheet = page.getByRole('dialog', { name: 'Allow removal?' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('radio', { name: 'Allow for 10 minutes on this device' })).toBeChecked();
    expect(await seriousViolations(page)).toEqual([]);
    await sheet.getByRole('button', { name: 'Allow for 10 minutes', exact: true }).click();
    await expect(sheet.getByRole('status')).toContainText(/Removal allowed until \d{1,2}:\d{2}/);
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText(/Removal allowed until \d{1,2}:\d{2}/).first()).toBeVisible();

    // Show a one-time parent code: 8 digits on screen, never in the URL or storage.
    await page.getByRole('button', { name: `Show a one-time parent code ${device}` }).click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('radio', { name: 'Show a one-time parent code' })).toBeChecked();
    await sheet.getByRole('button', { name: 'Show a one-time parent code', exact: true }).click();
    const shown = sheet.locator('[data-parent-code]');
    await expect(shown).toHaveText(/^\d{4} \d{4}$/);
    const code = (await shown.textContent())!.replace(/\D/g, '');
    expect(code).toHaveLength(8);
    await expect(sheet.getByText(/Expires in \d{2}:\d{2}/)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(page.url()).not.toContain(code);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    expect(stored).not.toContain(code);

    // Closing the sheet takes the code off the page.
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('[data-parent-code]')).toHaveCount(0);
    expect(await page.content()).not.toContain(code.slice(0, 4) + ' ' + code.slice(4));

    // The co-parent's notices this test caused (turned on, a code viewed, and since OK-163b CC-9
    // a removal allowed) are read, so another project's bell isn't changed by this one.
    await sql(
      `UPDATE notifications SET read_at = now() WHERE read_at IS NULL AND ref_type = 'device' AND ref_id IN (SELECT id FROM devices WHERE name = $1)`,
      [device],
    );
    } finally {
      await release();
    }
  });

  test('Rules › Removal protection shows the summary and opens the screen', async ({ page }, info) => {
    const { email } = BY_PROJECT[info.project.name]!;
    await signIn(page, email);
    await page.goto('/family/rules');
    const row = page.getByRole('region', { name: 'Protection' }).getByRole('link', { name: /^Removal protection/ });
    await expect(row).toContainText(/On|Off|On for \d+ of \d+ devices/);
    await row.click();
    await expect(page).toHaveURL(/\/family\/protection$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Removal protection' })).toBeVisible();
    // DEF-UAT-2G-03: the selected sidebar row (desktop) or tab (phones) is Rules, not Today.
    const current = page.getByRole('navigation', { name: 'Main' }).locator('a[aria-current="page"]:visible');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText(/Rules/);
  });
});
