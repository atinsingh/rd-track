import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations, sql } from '../quality';
import { CSRF } from '../rules';
import { childId, holdRequests, openRequest, removeRequest } from '../requests';

/**
 * OK-134 — the bell (PRD FR-37, FR-39, FR-5, NFR-21; ADR-0006, ADR-0009). The rows are written
 * as the server writes them (catalogue keys and a reference, never text), so the bell's words
 * come from the read-time shape: "Maya asked for 15 more minutes" (detail), "Sam reached a Games
 * limit" (a teen: a category, never an app). Ana's bell is shared by the three projects, and
 * answering a real request changes it, so each test holds the requests write lock.
 */
test.describe.configure({ timeout: 120_000 });
test.use({ serviceWorkers: 'block' });

const userId = async (email: string) => (await sql(`SELECT id, organization_id FROM users WHERE email = $1`, [email])).rows[0] as { id: string; organization_id: string };

/** A family notification row exactly as `notify()` stores it (OK-107): keys, a template and a reference. */
async function notifyRow(email: string, kind: string, template: 'new_request' | 'needs_attention', ref: { type: string; id: string }, link: string) {
  const u = await userId(email);
  await sql(
    `INSERT INTO notifications (organization_id, user_id, kind, category, title, body, link, in_app, email_template, ref_type, ref_id)
     VALUES ($1, $2, $3, 'approvals', $4, $5, $6, true, $7, $8, $9)`,
    [u.organization_id, u.id, kind, `notify.family.${template}.title`, `notify.family.${template}.body`, link, template, ref.type, ref.id],
  );
}

/** A teen's limit alert as the writer stores it: the category form only. */
async function samLimit(): Promise<string> {
  const sam = await childId('Sam');
  const { rows } = await sql(
    `INSERT INTO family_alerts (organization_id, child_id, kind, data, tier_at_write, dedupe_key, created_at)
     SELECT organization_id, id, 'limit_reached', '{"rule_kind":"app_limit","category":"games"}', 'category', 'e2e-bell:' || gen_random_uuid() || ':app_limit:games', now() - interval '5 minutes'
       FROM users WHERE id = $1 RETURNING id`,
    [sam],
  );
  return (rows[0] as { id: string }).id;
}

async function cleanUp(ids: string[]) {
  await sql(`DELETE FROM notifications WHERE ref_id = ANY($1::uuid[])`, [ids]);
  await sql(`DELETE FROM family_alerts WHERE id = ANY($1::uuid[])`, [ids]);
}

async function readAll(page: Page) {
  const r = await page.request.post('/v1/me/notifications/read-all', { headers: CSRF });
  expect(r.ok()).toBe(true);
}

test('a request and a teen’s alert: the count, the shaped words, the request opened and the count going down (AC1, AC3, AC4)', async ({ page }) => {
  const release = await holdRequests('write');
  const ids: string[] = [];
  try {
    await signIn(page, SEED.ana);
    await readAll(page);
    const request = await openRequest('Maya', { minutes: 15 });
    ids.push(request);
    await notifyRow(SEED.ana, 'family.request_created', 'new_request', { type: 'time_request', id: request }, '/family/requests');
    const alert = await samLimit();
    ids.push(alert);
    await notifyRow(SEED.ana, 'family.alert', 'needs_attention', { type: 'family_alert', id: alert }, '/family/requests');

    await page.goto('/family');
    const bell = page.getByRole('button', { name: 'Notifications, 2 unread' });
    await expect(bell).toBeVisible();
    await bell.click();
    const panel = page.getByRole('dialog', { name: 'Notifications' });
    await expect(panel.getByRole('link', { name: /Maya asked for 15 more minutes/ })).toBeVisible();
    await expect(panel.getByRole('link', { name: /Sam reached a Games limit/ })).toBeVisible();
    await expect(panel.getByRole('link', { name: /Sam reached a Games limit/ }).locator('time')).toHaveCount(1);
    // The teen sweep (OK-150a): nothing of Sam's apps or sites in the page.
    const dom = await page.locator('body').evaluate((b) => `${b.innerText}\n${b.innerHTML}`);
    for (const s of SEED.samDetail) expect(dom).not.toContain(s);
    expect(dom).not.toMatch(/notify\.(request|alert|family)\./);
    expect(await seriousViolations(page)).toEqual([]);

    await panel.getByRole('link', { name: /Maya asked for 15 more minutes/ }).click();
    await page.waitForURL(`**/family/requests?request=${request}`);
    await expect(page.locator(`[data-request-id="${request}"]`).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Notifications, 1 unread' })).toBeVisible();
  } finally {
    await cleanUp(ids);
    if (ids[0]) await removeRequest(ids[0]);
    await release();
  }
});

test('keyboard only: Tab to the bell, Enter opens the list, Tab moves through its items (AC4)', async ({ page }) => {
  const release = await holdRequests('write');
  const ids: string[] = [];
  try {
    await signIn(page, SEED.ana);
    await readAll(page);
    const alert = await samLimit();
    ids.push(alert);
    await notifyRow(SEED.ana, 'family.alert', 'needs_attention', { type: 'family_alert', id: alert }, '/family/requests');
    await page.goto('/family');
    const bell = page.getByRole('button', { name: 'Notifications, 1 unread' });
    await expect(bell).toBeVisible();
    for (let i = 0; i < 40 && !(await bell.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(bell).toBeFocused();
    await page.keyboard.press('Enter');
    const item = page.getByRole('dialog', { name: 'Notifications' }).getByRole('link', { name: /Sam reached a Games limit/ });
    await expect(item).toBeVisible();
    for (let i = 0; i < 10 && !(await item.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(item).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForURL(`**/family/requests?alert=${alert}`);
  } finally {
    await cleanUp(ids);
    await release();
  }
});

/**
 * Batch 2b wave D: more than nine unread. The badge reads "9+", and axe's
 * `label-content-name-mismatch` (serious) asks that the visible text be part of the button's name.
 * Marc's bell, not Ana's, so the specs that run axe as Ana meanwhile don't see this state.
 */
async function manyUnread(email: string, n: number): Promise<string[]> {
  const alert = await samLimit();
  for (let i = 0; i < n; i++) await notifyRow(email, 'family.alert', 'needs_attention', { type: 'family_alert', id: alert }, '/family/requests');
  return [alert];
}

for (const lang of ['en', 'fr'] as const) {
  test.describe(`more than nine unread (${lang})`, () => {
    test.use({ locale: lang === 'fr' ? 'fr-CA' : 'en-CA' });
    test('the bell’s name contains its visible "9+", and axe passes', async ({ page }) => {
      const release = await holdRequests('write');
      let ids: string[] = [];
      try {
        await signIn(page, SEED.marc, lang);
        await readAll(page);
        ids = await manyUnread(SEED.marc, 12);
        await page.goto('/family');
        const name = lang === 'fr' ? 'Notifications, 9+ non lues' : 'Notifications, 9+ unread';
        const bell = page.getByRole('button', { name, exact: true });
        await expect(bell).toBeVisible();
        await expect(bell).toHaveText('9+');
        expect(await seriousViolations(page)).toEqual([]);
        // The exact count is in the panel's description.
        await bell.click();
        await expect(page.getByRole('dialog', { name: 'Notifications' })).toHaveAccessibleDescription(lang === 'fr' ? '12 non lues' : '12 unread');
      } finally {
        if (ids.length) await cleanUp(ids);
        await release();
      }
    });
  });
}

test.describe('French', () => {
  test.use({ locale: 'fr-CA' });
  test('"Notifications, 1 non lues" and the shaped words (AC4)', async ({ page }) => {
    const release = await holdRequests('write');
    const warnings = i18nWarnings(page);
    const ids: string[] = [];
    try {
      await signIn(page, SEED.ana, 'fr');
      await readAll(page);
      const alert = await samLimit();
      ids.push(alert);
      await notifyRow(SEED.ana, 'family.alert', 'needs_attention', { type: 'family_alert', id: alert }, '/family/requests');
      await page.goto('/family');
      await page.getByRole('button', { name: 'Notifications, 1 non lues' }).click();
      const panel = page.getByRole('dialog', { name: 'Notifications' });
      await expect(panel.getByRole('link', { name: /Sam a atteint une limite Jeux/ })).toBeVisible();
      expect(await panel.innerText()).not.toMatch(RAW_KEY);
      expect(warnings).toEqual([]);
    } finally {
      await cleanUp(ids);
      await release();
    }
  });
});
