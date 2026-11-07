import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { API_PORT } from '../env';
import { SEED, signIn } from '../helpers';
import { i18nWarnings, seriousViolations, sql } from '../quality';

/**
 * OK-109b — the `/connect` approval page (PRD FR-18, FR-78, NFR-15, NFR-16, NFR-21). Each test
 * asks for its own link code through OK-109a's API, as the computer app does, so the three
 * projects never share a request. The approval is checked through the app's own token call:
 * an approved request hands out its enrolment code once.
 */
const API = `http://127.0.0.1:${API_PORT}`;

interface Link {
  request_id: string;
  user_code: string;
  poll_secret: string;
  approve_url: string;
}

/**
 * Each simulated computer has its own address on this machine's /24, as computers on one home
 * network do: the API's per-address limit on new codes (20 a minute) then applies per computer,
 * and the network check still matches the parent's.
 */
const computer = () => ({ 'x-forwarded-for': `127.0.0.${2 + Math.floor(Math.random() * 250)}` });

/** What the computer app does first (OK-109a AC1): ask the API, not the web app, for a code. */
async function newLink(request: APIRequestContext, device = 'Maya’s MacBook'): Promise<Link> {
  const r = await request.post(`${API}/v1/devices/link-requests`, { headers: computer(), data: { device_name: device, os: 'macos', install_fingerprint: randomBytes(32).toString('hex') } });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as Link;
}
const approvePath = (l: Link) => {
  const u = new URL(l.approve_url);
  return `${u.pathname}${u.search}`;
};
const token = (request: APIRequestContext, l: Link) =>
  request.post(`${API}/v1/devices/link-requests/${l.request_id}/token`, { headers: computer(), data: { poll_secret: l.poll_secret } });

/** Presses Tab until `target` has the focus (keyboard only; no clicks, no focus()). */
async function tabTo(page: Page, target: Locator, max = 60) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}

const phone = (page: Page) => page.viewportSize()!.width < 600;

test.describe('/connect approval (OK-109b)', () => {
  test('approve a link code for Maya with the attestation, keyboard only (AC1, AC3, AC5)', async ({ page, request }) => {
    const link = await newLink(request);
    const warnings = i18nWarnings(page);
    // Sign in with the keyboard, as the computer app's browser opens it.
    await page.goto(`/login?next=${encodeURIComponent(approvePath(link))}`);
    await tabTo(page, page.getByLabel('Email'));
    await page.keyboard.type(SEED.ana);
    await tabTo(page, page.getByLabel('Password'));
    await page.keyboard.type(SEED.password);
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/connect\?/);

    const main = page.getByRole('main');
    await expect(main.getByText(`Is this code ${link.user_code}?`)).toBeVisible();
    await expect(main.getByText('Only approve if it is on the screen in front of you.')).toBeVisible();
    // AC5: the code is announced one character at a time.
    await expect(main.getByRole('img', { name: link.user_code.replace('-', '').split('').join(' ') })).toBeVisible();
    const approve = main.getByRole('button', { name: 'Approve' });
    await expect(approve).toBeDisabled();
    expect(await seriousViolations(page)).toEqual([]);

    // The children are one radio group: one Tab stop, and the arrow keys choose within it.
    const group = main.getByRole('group', { name: 'Whose computer is this?' });
    const maya = group.getByRole('radio', { name: 'Maya' });
    await tabTo(page, group.getByRole('radio').first());
    await page.keyboard.press('Space');
    for (let i = 0; i < 5 && !(await maya.isChecked()); i++) await page.keyboard.press('ArrowDown');
    await expect(maya).toBeChecked();
    await expect(maya).toBeFocused();
    const statement = main.getByRole('checkbox', { name: 'This computer is used by my child, Maya, who is under 18' });
    await tabTo(page, statement);
    await page.keyboard.press('Space');
    await expect(statement).toBeChecked();

    await tabTo(page, approve);
    await expect(approve).toBeEnabled();
    // Shared DoD 5: a visible focus ring on the primary action, and its size (NFR-21).
    expect(await approve.evaluate((b) => getComputedStyle(b).outlineStyle)).not.toBe('none');
    expect((await approve.boundingBox())!.height).toBeGreaterThanOrEqual(phone(page) ? 44 : 24);
    await page.keyboard.press('Enter');

    await expect(main.getByRole('status')).toContainText('Maya’s computer is connected.');
    expect(await seriousViolations(page)).toEqual([]);
    // The approval took: the app gets its enrolment code once (OK-109a AC7).
    const r = await token(request, link);
    expect(r.status()).toBe(200);
    expect(await r.json()).toMatchObject({ status: 'approved', enrollment_code: expect.any(String) });
    expect(warnings).toEqual([]);
  });

  test('on another network, Approve waits for "I’m in front of it" (AC2)', async ({ page, request }) => {
    const link = await newLink(request);
    // The API compares the app's network with the parent's; here both are this machine, so the
    // answer is replaced with the other-network case.
    await page.route(`**/v1/devices/link-requests/${link.request_id}?*`, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), network_matches: false } });
    });
    await signIn(page, SEED.ana);
    await page.goto(approvePath(link));
    const main = page.getByRole('main');
    await main.getByRole('radio', { name: 'Maya' }).check();
    await main.getByRole('checkbox', { name: /used by my child, Maya, who is under 18/ }).check();
    await expect(main.getByText('This computer seems to be on a different network from you. Are you sitting in front of it?')).toBeVisible();
    await expect(main.getByRole('button', { name: 'Approve' })).toBeDisabled();
    await main.getByRole('checkbox', { name: 'Yes, I’m sitting in front of it' }).check();
    await expect(main.getByRole('button', { name: 'Approve' })).toBeEnabled();
    await main.getByRole('button', { name: 'Approve' }).click();
    await expect(main.getByRole('status')).toContainText('Maya’s computer is connected.');
  });

  test('"This isn’t my child’s computer" refuses it and connects nothing (AC4)', async ({ page, request }) => {
    const link = await newLink(request);
    await signIn(page, SEED.ana);
    await page.goto(approvePath(link));
    await page.getByRole('button', { name: 'This isn’t my child’s computer' }).click();
    await expect(page.getByRole('main').getByRole('status')).toContainText('Refused. Nothing was connected.');
    const r = await token(request, link);
    expect(r.status()).toBe(403);
    expect((await r.json()).error.code).toBe('link_denied');
  });

  test('a code that expires while the page is open: 410 reads "This code expired" (AC3)', async ({ page, request }) => {
    const link = await newLink(request);
    await signIn(page, SEED.ana);
    await page.goto(approvePath(link));
    const main = page.getByRole('main');
    await main.getByRole('radio', { name: 'Maya' }).check();
    await main.getByRole('checkbox', { name: /used by my child, Maya/ }).check();
    // The 5-minute code runs out (OK-109a AC6).
    await sql(`UPDATE device_link_requests SET expires_at = now() - interval '1 second' WHERE id = $1`, [link.request_id]);
    const answer = page.waitForResponse((r) => r.url().endsWith('/approve'));
    await main.getByRole('button', { name: 'Approve' }).click();
    expect((await answer).status()).toBe(410);
    await expect(main.getByRole('alert')).toContainText('This code expired. Start again on Maya’s computer.');
  });

  test('no verified consent: 403 shows the consent copy (AC3)', async ({ page, request }) => {
    const link = await newLink(request);
    // The seeded families have consent; the refusal OK-109a AC5 returns is played back here.
    await page.route(`**/v1/devices/link-requests/${link.request_id}/approve`, (route) =>
      route.fulfill({
        status: 403,
        json: { error: { code: 'consent_required', message: 'We couldn’t confirm you’re the parent.', details: { message_key: 'error.consent_required' } } },
      }),
    );
    await signIn(page, SEED.ana);
    await page.goto(approvePath(link));
    const main = page.getByRole('main');
    await main.getByRole('radio', { name: 'Maya' }).check();
    await main.getByRole('checkbox', { name: /used by my child, Maya/ }).check();
    await main.getByRole('button', { name: 'Approve' }).click();
    await expect(main.getByRole('alert')).toContainText('We couldn’t confirm you’re Maya’s parent. No device can connect until we do');
  });

  test.describe('in French (AC5)', () => {
    test.use({ locale: 'fr-CA' });
    test('the page reads in French, with no missing key, and passes axe', async ({ page, request }) => {
      const link = await newLink(request);
      const warnings = i18nWarnings(page);
      await signIn(page, SEED.ana, 'fr');
      await page.goto(approvePath(link));
      const main = page.getByRole('main');
      await expect(main.getByText(`Est-ce bien le code ${link.user_code} ?`)).toBeVisible();
      await main.getByRole('radio', { name: 'Maya' }).check();
      await expect(main.getByRole('checkbox', { name: 'Cet ordinateur est utilisé par mon enfant, Maya, qui a moins de 18 ans' })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Approuver' })).toBeDisabled();
      // One time on the page in the fr-CA format: the countdown is minutes and seconds.
      await expect(main.getByText(/Cette demande prend fin dans \d\d:\d\d\./)).toBeVisible();
      expect(await main.innerText()).not.toMatch(/Is this code|Approve\b|who is under 18/);
      expect(await seriousViolations(page)).toEqual([]);
      expect(warnings).toEqual([]);
    });
  });
});
