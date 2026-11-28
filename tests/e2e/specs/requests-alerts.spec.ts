import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations, sql } from '../quality';
import { answerArea, cardOf, childId, holdRequests } from '../requests';

/**
 * OK-135 — Requests and alerts: unblock requests and the alerts list (PRD FR-36, FR-37, FR-35,
 * NFR-15, NFR-16, NFR-22; board Requests.dc.html). The unblock answers and the error states
 * mock the request list and the answer; the alerts list reads real alerts, written as the alerts
 * module stores them (a teen's in category form), and mocks only the paging and the empty state.
 * The tests that write alerts hold the requests write lock, so the projects don't see each
 * other's copies (the bell spec and the answering specs hold it too).
 */
test.describe.configure({ timeout: 120_000 });
test.use({ serviceWorkers: 'block' });

const LEO_REQ = '33333333-3333-4333-8333-333333333333';
const ALERTS = /\/v1\/family\/alerts(\?.*)?$/;
const REQUESTS = /\/v1\/family\/requests(\?.*)?$/;

/** Leo's open unblock request, and an answer that goes nowhere real (or the given refusal). */
async function mockUnblock(page: Page, answer?: 'abort' | { status: number; json: unknown }) {
  const leo = await childId('Leo');
  const item = {
    id: LEO_REQ,
    child_id: leo,
    kind: 'unblock_site',
    target: 'scratch.mit.edu',
    status: 'open',
    created_at: new Date(Date.now() - 3 * 60_000).toISOString(),
    expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
  };
  await page.route(REQUESTS, (r) => r.fulfill({ json: { items: [item] } }));
  const sent: unknown[] = [];
  await page.route(`**/v1/family/requests/${LEO_REQ}/answer`, async (r) => {
    sent.push(r.request().postDataJSON());
    if (answer === 'abort') return r.abort('failed');
    if (answer) return r.fulfill({ status: answer.status, json: answer.json });
    const body = r.request().postDataJSON() as { decision: string };
    return r.fulfill({
      json: { ...item, status: body.decision === 'approve' ? 'approved' : 'not_now', answer: { decision: body.decision }, answered_by_name: 'Ana', answered_at: new Date().toISOString() },
    });
  });
  return sent;
}

const TITLE = 'Leo asks to unblock scratch.mit.edu';

test.describe('Unblock requests (OK-135 AC1, AC8)', () => {
  test('"Leo asks to unblock scratch.mit.edu" with Allow and Not now; Allow → "You allowed it. It is on the always-allowed list now." (AC1)', async ({ page }) => {
    const sent = await mockUnblock(page);
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${LEO_REQ}`);
    await expect(cardOf(page, LEO_REQ).getByRole('heading', { name: TITLE })).toBeVisible();
    const area = await answerArea(page, LEO_REQ, TITLE);
    const group = area.getByRole('group', { name: 'Answer Leo’s request' });
    await expect(group.getByRole('button')).toHaveText(['Allow', 'Not now']);
    await group.getByRole('button', { name: 'Allow' }).click();
    await expect(cardOf(page, LEO_REQ)).toContainText('You allowed it. It is on the always-allowed list now.');
    expect(sent).toEqual([{ decision: 'approve' }]);
  });

  test('Allow fails: "That didn’t work. Nothing changed. Try again in a moment." and the buttons stay enabled (AC8)', async ({ page }) => {
    await mockUnblock(page, { status: 503, json: { error: { code: 'unavailable', message: 'Unavailable' } } });
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${LEO_REQ}`);
    const area = await answerArea(page, LEO_REQ, TITLE);
    const allow = area.getByRole('button', { name: 'Allow' });
    await allow.click();
    await expect(area.getByRole('alert')).toHaveText('That didn’t work. Nothing changed. Try again in a moment.');
    await expect(allow).toBeEnabled();
  });

  for (const [decision, words] of [
    ['approve', 'Marc already allowed it.'],
    ['not_now', 'Marc said not now.'],
  ] as const) {
    test(`Marc answered first (409): "${words}" and no buttons (AC8)`, async ({ page }) => {
      await mockUnblock(page, {
        status: 409,
        json: {
          error: {
            code: 'already_answered',
            message: 'Marc Moreno already answered.',
            details: { answered_by_name: 'Marc Moreno', answer: decision === 'approve' ? 'Allowed' : 'Not now', decision, answered_at: new Date().toISOString() },
          },
        },
      });
      await signIn(page, SEED.ana, 'en', `/family/requests?request=${LEO_REQ}`);
      const area = await answerArea(page, LEO_REQ, TITLE);
      await area.getByRole('button', { name: decision === 'approve' ? 'Not now' : 'Allow' }).click();
      await expect(cardOf(page, LEO_REQ)).toContainText(words);
      await expect(cardOf(page, LEO_REQ).getByRole('button')).toHaveCount(0);
    });
  }
});

/**
 * Real alerts, as the writer stores them; returns their ids and the instant they are seeded before
 * (`at`). CR1c-10: `at` is now, or 00:10 in Toronto when the suite runs between midnight and then,
 * so every alert falls on the same local day as `at`; a test pins the page's clock to it, and
 * "Earlier today" holds at any hour.
 */
async function seedAlerts(): Promise<{ ids: { silent: string; samLimit: string; mayaLimit: string }; at: Date }> {
  const [maya, sam] = [await childId('Maya'), await childId('Sam')];
  const anchor = (
    (await sql(`SELECT greatest(now(), (date_trunc('day', now() AT TIME ZONE 'America/Toronto') + interval '10 minutes') AT TIME ZONE 'America/Toronto') AS t`)).rows[0] as { t: Date }
  ).t;
  const device = ((await sql(`SELECT id FROM devices WHERE user_id = $1 ORDER BY name LIMIT 1`, [maya])).rows[0] as { id: string } | undefined)?.id ?? null;
  const insert = async (child: string, kind: string, data: object, tier: string, ago: number, extra: { device?: string | null; closedAgo?: number } = {}) =>
    (
      (
        await sql(
          `INSERT INTO family_alerts (organization_id, child_id, device_id, kind, data, tier_at_write, dedupe_key, created_at, closed_at, closed_reason)
           SELECT organization_id, id, $2, $3, $4, $5, 'e2e-ok135:' || gen_random_uuid() || CASE WHEN $3 = 'limit_reached' THEN ':app_limit:' || ($4::jsonb->>'category') ELSE '' END, $8::timestamptz - make_interval(secs => $6),
                  CASE WHEN $7::int IS NULL THEN NULL ELSE $8::timestamptz - make_interval(secs => $7::int) END, CASE WHEN $7::int IS NULL THEN NULL ELSE 'device_back' END
             FROM users WHERE id = $1 RETURNING id`,
          [child, extra.device ?? null, kind, JSON.stringify(data), tier, ago, extra.closedAgo ?? null, anchor],
        )
      ).rows[0] as { id: string }
    ).id;
  const silent = await insert(maya, 'device_silent', {}, 'detail', 300, { device, closedAgo: 120 });
  const samLimit = await insert(sam, 'limit_reached', { rule_kind: 'app_limit', category: 'games' }, 'category', 200);
  const mayaLimit = await insert(maya, 'limit_reached', { rule_kind: 'app_limit', app: 'com.mojang.minecraft', minutes: 90, category: 'games' }, 'detail', 100);
  return { ids: { silent, samLimit, mayaLimit }, at: new Date(anchor) };
}
const dropAlerts = (ids: string[]) => sql(`DELETE FROM family_alerts WHERE id = ANY($1::uuid[])`, [ids]);
const alertsList = (page: Page) => page.getByRole('region', { name: 'Alerts' });

test.describe('The alerts list (OK-135 AC3, AC7)', () => {
  test('"Earlier today", newest first, each a list item with a time and a named dot; Sam’s in category form (AC3, AC7)', async ({ page }) => {
    const release = await holdRequests('write');
    const { ids, at: seededAt } = await seedAlerts();
    try {
      await page.clock.setFixedTime(seededAt);
      await signIn(page, SEED.ana, 'en', `/family/requests?alert=${ids.silent}`);
      const list = alertsList(page);
      await expect(list.getByRole('heading', { name: 'Earlier today' })).toBeVisible();
      const items = list.getByRole('listitem');
      const maya = items.filter({ hasText: 'Maya reached the Minecraft limit (1 h 30)' });
      const sam = items.filter({ hasText: 'Sam reached a Games limit' });
      const silent = items.filter({ hasText: /stopped checking in/ });
      for (const it of [maya, sam, silent]) {
        await expect(it).toHaveCount(1);
        await expect(it.locator('time')).toHaveCount(1);
        await expect(it.getByRole('img')).toHaveCount(1);
      }
      await expect(sam.getByRole('img')).toHaveAccessibleName('Sam');
      await expect(silent).toContainText('It may be off or out of battery. Back online at');
      await expect(silent).toHaveAttribute('aria-current', 'true');
      // Newest first.
      const order = await items.evaluateAll((els) => els.map((e) => e.textContent ?? ''));
      const at = (re: RegExp) => order.findIndex((t) => re.test(t));
      expect(at(/Minecraft limit/)).toBeLessThan(at(/Games limit/));
      expect(at(/Games limit/)).toBeLessThan(at(/stopped checking in/));
      // The DOM tier test: none of Sam's apps or sites in the alerts.
      const dom = await list.evaluate((el) => `${el.textContent}\n${el.innerHTML}`);
      for (const s of SEED.samDetail) expect(dom).not.toContain(s);
      expect(await seriousViolations(page)).toEqual([]);
    } finally {
      await dropAlerts(Object.values(ids));
      await release();
    }
  });

  test('more than 20: "Show earlier" loads the next page with the before= cursor (AC4)', async ({ page }) => {
    const maya = await childId('Maya');
    const at = (i: number) => new Date(Date.now() - (i + 1) * 60_000).toISOString();
    const item = (i: number) => ({ tier: 'detail', id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, kind: 'device_back', child_id: maya, created_at: at(i) });
    const befores: (string | null)[] = [];
    await page.route(ALERTS, (r) => {
      const before = new URL(r.request().url()).searchParams.get('before');
      befores.push(before);
      if (!before) return r.fulfill({ json: { items: Array.from({ length: 20 }, (_, i) => item(i)), next_before: item(19).id } });
      return r.fulfill({ json: { items: [20, 21, 22].map(item) } });
    });
    await signIn(page, SEED.ana, 'en', '/family/requests');
    const list = alertsList(page);
    await expect(list.getByRole('listitem')).toHaveCount(20);
    await list.getByRole('button', { name: 'Show earlier' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(23);
    await expect(list.getByRole('button', { name: 'Show earlier' })).toHaveCount(0);
    expect(befores).toEqual([null, item(19).id]);
  });

  test('no requests and no alerts: "Nothing needs you right now." (AC5)', async ({ page }) => {
    await page.route(REQUESTS, (r) => r.fulfill({ json: { items: [] } }));
    await page.route(ALERTS, (r) => r.fulfill({ json: { items: [] } }));
    await signIn(page, SEED.ana, 'en', '/family/requests');
    await expect(page.getByText('Nothing needs you right now.')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe('Requests and alerts in French (OK-135 AC7)', () => {
  test.use({ locale: 'fr-CA' });
  test('the alerts come from the FR catalogue', async ({ page }) => {
    const warnings = i18nWarnings(page);
    const release = await holdRequests('write');
    const { ids, at: seededAt } = await seedAlerts();
    try {
      await page.clock.setFixedTime(seededAt);
      await signIn(page, SEED.ana, 'fr', '/family/requests');
      const list = page.getByRole('region', { name: 'Alertes' });
      await expect(list.getByRole('heading', { name: 'Plus tôt aujourd’hui' })).toBeVisible();
      await expect(list.getByText('Sam a atteint une limite Jeux').first()).toBeVisible();
      expect(await page.getByRole('main').innerText()).not.toMatch(RAW_KEY);
      expect(warnings).toEqual([]);
    } finally {
      await dropAlerts(Object.values(ids));
      await release();
    }
  });
});
