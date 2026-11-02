import { expect, test, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations, sql } from '../quality';
import { answerArea, cardOf, childId, holdRequests, openRequest, phone, removeRequest, todayCard } from '../requests';

/**
 * OK-124 — Requests and alerts: answer a time request (PRD FR-36, NFR-15, NFR-16, NFR-21, NFR-22;
 * board Requests.dc.html; replaces the Batch 2 `test.fixme`). Desktop Chromium has the answers in
 * the card, as on the board; iPhone 14 and Pixel 7 answer in the bottom sheet (NFR-21).
 *
 * The journeys against the server (answer +15 and Today follows; two parents at once; a request
 * that expires while open) write Maya's one open request, so they hold the requests write lock
 * (../requests.ts). The rest mock the list and the answer, and run freely.
 */

const dur = (minutes: number) => {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest} min`;
  return rest === 0 ? `${h} h` : `${h} h ${String(rest).padStart(2, '0')}`;
};
const total = (c: { budget: { minutes: number | null; bonus_minutes: number } }) => (c.budget.minutes ?? 0) + c.budget.bonus_minutes;
const GROUP = 'Answer Maya’s request';
const FAILED = 'That didn’t work. Nothing changed. Try again in a moment.';

async function answerRow(request: string) {
  const { rows } = await sql(
    `SELECT t.status, t.answer_minutes, t.answer_note, p.display_name AS by FROM time_requests t LEFT JOIN users p ON p.id = t.answered_by WHERE t.id = $1`,
    [request],
  );
  return rows[0] as { status: string; answer_minutes: number | null; answer_note: string | null; by: string | null };
}

/** A second parent on the same profile (viewport, touch, locale), signed in separately. */
async function contextLike(browser: Browser, info: TestInfo): Promise<BrowserContext> {
  const u = info.project.use;
  return browser.newContext({
    baseURL: u.baseURL,
    viewport: u.viewport,
    userAgent: u.userAgent,
    deviceScaleFactor: u.deviceScaleFactor,
    isMobile: u.isMobile,
    hasTouch: u.hasTouch,
    locale: u.locale,
    timezoneId: u.timezoneId,
    serviceWorkers: 'block',
  });
}

test.describe('Answer a time request, against the server (OK-124 AC1–AC4, AC7)', () => {
  test.use({ serviceWorkers: 'block' });
  // Waits for the other projects' turns on Maya's one open request.
  test.describe.configure({ timeout: 150_000 });

  test('Maya’s request from Today’s Answer: +15 min with a note; the card says so and Today follows (AC1, AC2, AC6)', async ({ page }) => {
    const release = await holdRequests('write');
    let id = '';
    try {
      id = await openRequest('Maya');
      await signIn(page, SEED.ana);
      const before = await todayCard(page.request, 'Maya');
      expect(before.open_requests.map((r) => r.id)).toContain(id);
      const banner = page.getByRole('region', { name: 'Waiting for you' });
      await expect(banner).toContainText('Maya asks for 15 more minutes');
      await banner.getByRole('link', { name: 'Answer' }).click();
      await expect(page).toHaveURL(new RegExp(`/family/requests\\?request=${id}$`));
      await expect(page.getByRole('heading', { level: 1, name: 'Requests and alerts' })).toBeVisible();

      // AC1: the card as on the board.
      const card = cardOf(page, id);
      await expect(card).toHaveAttribute('aria-current', 'true');
      await expect(card.getByRole('heading', { name: 'Maya asks for more time' })).toBeAttached();
      await expect(card).toContainText(`2 min ago · ${dur(before.time_left!)} left today`);
      await expect(card).toContainText('“Finishing my Minecraft build with Zoe”');
      const area = await answerArea(page, id);
      const group = area.getByRole('group', { name: GROUP });
      await expect(group.getByRole('button')).toHaveText(['+15 min', '+30 min', '+60 min', 'Not now']);
      const note = area.getByLabel('Add a note for Maya (optional)');
      await note.fill('Then dinner!');
      await expect(area.getByText('12/140')).toBeVisible();

      await group.getByRole('button', { name: '+15 min' }).click();
      // AC2: the card changes, the result is announced, and no answer is left to give.
      await expect(card).toContainText('You said yes: +15 min');
      await expect(page.getByRole('status').filter({ hasText: 'You said yes: +15 min' })).toBeAttached();
      await expect(page.getByRole('group', { name: GROUP })).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(await answerRow(id)).toEqual({ status: 'approved', answer_minutes: 15, answer_note: 'Then dinner!', by: 'Ana Moreno' });

      // Today: the banner is gone and Maya's time left has the 15 minutes.
      await page.getByRole('link', { name: 'Back to Today' }).click();
      await expect(page).toHaveURL(/\/family$/);
      const after = await todayCard(page.request, 'Maya');
      expect(after.budget.bonus_minutes).toBe(before.budget.bonus_minutes + 15);
      const maya = page.getByRole('main').getByRole('region', { name: 'Maya', exact: true });
      await expect(maya).toContainText(`${dur(after.time_left!)} left of ${dur(total(after))}`);
      await expect(page.getByRole('region', { name: 'Waiting for you' })).toHaveCount(0);
    } finally {
      if (id) await removeRequest(id);
      await release();
    }
  });

  test('two parents at once: Marc answers +30 first, Ana sees "Marc already answered: +30 min" and nothing is overwritten (AC3)', async ({ page, browser }, info) => {
    const release = await holdRequests('write');
    let id = '';
    const marcContext = await contextLike(browser, info);
    try {
      id = await openRequest('Maya', { minutes: 30 });
      const marc = await marcContext.newPage();
      await Promise.all([signIn(page, SEED.ana, 'en', `/family/requests?request=${id}`), signIn(marc, SEED.marc, 'en', `/family/requests?request=${id}`)]);
      const anaArea = await answerArea(page, id);
      const marcArea = await answerArea(marc, id);
      // The minutes Maya asked for is the filled answer; both parents see the same buttons.
      await expect(anaArea.getByRole('group', { name: GROUP }).getByRole('button', { name: '+15 min' })).toBeEnabled();

      await marcArea.getByRole('group', { name: GROUP }).getByRole('button', { name: '+30 min' }).click();
      await expect(cardOf(marc, id)).toContainText('You said yes: +30 min');

      await anaArea.getByRole('group', { name: GROUP }).getByRole('button', { name: '+15 min' }).click();
      const card = cardOf(page, id);
      await expect(card).toContainText('Marc already answered: +30 min');
      await expect(page.getByRole('status').filter({ hasText: 'Marc already answered: +30 min' })).toBeAttached();
      await expect(card.getByRole('button')).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(await answerRow(id)).toMatchObject({ status: 'approved', answer_minutes: 30, by: 'Marc Moreno' });
    } finally {
      await marcContext.close();
      if (id) await removeRequest(id);
      await release();
    }
  });

  test('a request that expires while open: "Not answered" and why, then it is history (AC4, AC7)', async ({ page }) => {
    const release = await holdRequests('write');
    let id = '';
    try {
      id = await openRequest('Maya');
      await signIn(page, SEED.ana, 'en', `/family/requests?request=${id}`);
      const area = await answerArea(page, id);
      const plus15 = area.getByRole('group', { name: GROUP }).getByRole('button', { name: '+15 min' });
      await expect(plus15).toBeEnabled();
      // Its expiry passes while the card is open (FR-36: midnight, or 30 min after it was sent).
      await sql(`UPDATE time_requests SET created_at = now() - interval '31 minutes', expires_at = now() - interval '1 second' WHERE id = $1`, [id]);
      await plus15.click();
      const card = cardOf(page, id);
      await expect(card).toContainText('Not answered');
      await expect(card).toContainText('This request expired before you answered.');
      await expect(card.getByRole('button')).toHaveCount(0);
      expect(await answerRow(id)).toMatchObject({ answer_minutes: null, by: null });

      // Opened again, it is under "Earlier", not answered, with nothing to press.
      await page.reload();
      const earlier = page.getByRole('region', { name: 'Earlier' });
      const row = earlier.locator(`[data-request-id="${id}"]`);
      await expect(row).toContainText('Maya asked for 15 more minutes');
      await expect(row).toContainText('Not answered');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByRole('group', { name: GROUP })).toHaveCount(0);
    } finally {
      if (id) await removeRequest(id);
      await release();
    }
  });
});

// ───────── mocked: the list and the answer, no shared state ─────────

const FAKE = '22222222-2222-4222-8222-222222222222';

interface MockOptions {
  child?: string;
  request?: Record<string, unknown>;
  /** The answer's response; 'abort' fails the network. */
  answer?: 'abort' | { status: number; json: unknown };
}

/** The list holds one open request (Maya's by default) and the answer goes nowhere real. */
async function mockRequests(page: Page, o: MockOptions = {}) {
  const child = await childId(o.child ?? 'Maya');
  const item = {
    id: FAKE,
    child_id: child,
    kind: 'more_time',
    minutes: 15,
    note: 'Finishing my Minecraft build with Zoe',
    status: 'open',
    created_at: new Date(Date.now() - 2 * 60_000).toISOString(),
    expires_at: new Date(Date.now() + 28 * 60_000).toISOString(),
    ...o.request,
  };
  await page.route('**/v1/family/requests', (route) => route.fulfill({ json: { items: [item] } }));
  const answers: unknown[] = [];
  await page.route(`**/v1/family/requests/${FAKE}/answer`, async (route) => {
    answers.push(route.request().postDataJSON());
    const a = o.answer;
    if (a === 'abort') return route.abort('failed');
    if (a) return route.fulfill({ status: a.status, json: a.json });
    const body = route.request().postDataJSON() as { decision: string; minutes?: number; note?: string };
    return route.fulfill({
      json: {
        ...item,
        status: body.decision === 'approve' ? 'approved' : 'not_now',
        answer: { decision: body.decision, ...(body.minutes ? { minutes: body.minutes } : {}) },
        ...(body.note ? { note_from_parent: body.note } : {}),
        answered_by_name: 'Ana',
        answered_at: new Date().toISOString(),
      },
    });
  });
  return answers;
}

/** Presses Tab until `target` has the focus (keyboard only). */
async function tabTo(page: Page, target: Locator, max = 80) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}

test.describe('Requests and alerts, mocked (OK-124 AC5, AC6; DoD 4, 5, 6, 8)', () => {
  test.use({ serviceWorkers: 'block' });

  test('a network failure: "That didn’t work. Nothing changed. Try again in a moment." and the buttons stay enabled (AC5)', async ({ page }) => {
    const answers = await mockRequests(page, { answer: 'abort' });
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${FAKE}`);
    const area = await answerArea(page, FAKE);
    await area.getByLabel('Add a note for Maya (optional)').fill('Then dinner!');
    const plus30 = area.getByRole('group', { name: GROUP }).getByRole('button', { name: '+30 min' });
    await plus30.click();
    await expect(area.getByRole('alert')).toHaveText(FAILED);
    await expect(plus30).toBeEnabled();
    // The note is kept for the retry, which goes through.
    await expect(area.getByLabel('Add a note for Maya (optional)')).toHaveValue('Then dinner!');
    await page.unroute(`**/v1/family/requests/${FAKE}/answer`);
    const retried = await mockRequests(page);
    await plus30.click();
    await expect(cardOf(page, FAKE)).toContainText('You said yes: +30 min');
    expect(answers).toEqual([{ decision: 'approve', minutes: 30, note: 'Then dinner!' }]);
    expect(retried).toEqual([{ decision: 'approve', minutes: 30, note: 'Then dinner!' }]);
  });

  test('Not now, with no note: the body has the decision only', async ({ page }) => {
    const answers = await mockRequests(page);
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${FAKE}`);
    const area = await answerArea(page, FAKE);
    await area.getByRole('group', { name: GROUP }).getByRole('button', { name: 'Not now' }).click();
    await expect(cardOf(page, FAKE)).toContainText('You said not now.');
    expect(answers).toEqual([{ decision: 'not_now' }]);
  });

  test('keyboard only: Tab to +15 min (focus visible), Enter answers; targets ≥ 44 px on phones, ≥ 24 px elsewhere (AC6; DoD 5)', async ({ page }) => {
    await mockRequests(page);
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${FAKE}`);
    const area = await answerArea(page, FAKE);
    const group = area.getByRole('group', { name: GROUP });
    for (const b of await group.getByRole('button').all()) {
      const box = (await b.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(phone(page) ? 44 : 24);
      expect(box.width).toBeGreaterThanOrEqual(phone(page) ? 44 : 24);
    }
    const plus15 = group.getByRole('button', { name: '+15 min' });
    if (!phone(page)) await page.locator('body').focus();
    await tabTo(page, plus15);
    expect(await plus15.evaluate((a) => getComputedStyle(a).outlineStyle)).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(cardOf(page, FAKE)).toContainText('You said yes: +15 min');
  });

  test('on a phone the answers are filled bottom buttons, in the bottom 40 % of a 360×780 viewport (NFR-21)', async ({ page }, info) => {
    test.skip(info.project.name === 'desktop-chromium', 'a phone check: iPhone 14 and Pixel 7, at 360×780');
    await page.setViewportSize({ width: 360, height: 780 });
    await mockRequests(page);
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${FAKE}`);
    const sheet = await answerArea(page, FAKE);
    for (const b of await sheet.getByRole('group', { name: GROUP }).getByRole('button').all()) {
      const box = (await b.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.y).toBeGreaterThanOrEqual(780 * 0.6);
      expect(box.y + box.height).toBeLessThanOrEqual(780);
    }
    // Cancel closes it; the card's own Answer opens it again.
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const answer = cardOf(page, FAKE).getByRole('button', { name: 'Answer: Maya asks for more time' });
    expect((await answer.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await answer.click();
    await expect(page.getByRole('dialog', { name: 'Maya asks for more time' })).toBeVisible();
  });

  test('offline, nothing can be answered; back online, it can (OK-149)', async ({ page, context }) => {
    await mockRequests(page);
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${FAKE}`);
    const area = await answerArea(page, FAKE);
    const plus15 = area.getByRole('group', { name: GROUP }).getByRole('button', { name: '+15 min' });
    await expect(plus15).toBeEnabled();
    await context.setOffline(true);
    await expect(plus15).toBeDisabled();
    await expect(area.getByRole('group', { name: GROUP }).getByRole('button', { name: 'Not now' })).toBeDisabled();
    await expect(area.getByLabel('Add a note for Maya (optional)')).toBeDisabled();
    await context.setOffline(false);
    await expect(plus15).toBeEnabled();
  });

  test('a teen’s own request shows as asked (PRD §5.9): Sam’s site and note, Allow and Not now', async ({ page }) => {
    const answers = await mockRequests(page, { child: 'Sam', request: { kind: 'unblock_site', minutes: undefined, target: 'reddit.com', note: 'For the school debate' } });
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${FAKE}`);
    const title = 'Sam asks to unblock reddit.com';
    await expect(cardOf(page, FAKE).getByRole('heading', { name: title })).toBeAttached();
    await expect(cardOf(page, FAKE)).toContainText('“For the school debate”');
    const area = await answerArea(page, FAKE, title);
    const group = area.getByRole('group', { name: 'Answer Sam’s request' });
    await expect(group.getByRole('button')).toHaveText(['Allow', 'Not now']);
    await group.getByRole('button', { name: 'Allow' }).click();
    await expect(cardOf(page, FAKE)).toContainText('You allowed it. It is on the always-allowed list now.');
    expect(answers).toEqual([{ decision: 'approve' }]);
  });

  test('axe: 0 serious or critical, with the answers in view (DoD 5)', async ({ page }) => {
    await mockRequests(page);
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${FAKE}`);
    await answerArea(page, FAKE);
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('screenshot for the board checklist (NFR-22, DoD 6)', async ({ page }, info) => {
    await mockRequests(page);
    await signIn(page, SEED.ana, 'en', `/family/requests?request=${FAKE}`);
    await answerArea(page, FAKE);
    await info.attach('requests', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
});

test.describe('Requests and alerts in French (AC6; DoD 4)', () => {
  test.use({ locale: 'fr-CA', serviceWorkers: 'block' });

  test('the card, the answers and the note in fr-CA; no key is missing; axe is clean', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await mockRequests(page);
    await signIn(page, SEED.ana, 'fr', `/family/requests?request=${FAKE}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Demandes et alertes' })).toBeVisible();
    const title = 'Maya demande plus de temps';
    const card = cardOf(page, FAKE);
    await expect(card.getByRole('heading', { name: title })).toBeAttached();
    // "il y a 2 min · 25 min restantes aujourd’hui": a duration as the fr-CA catalogue writes it.
    await expect(card).toContainText(/il y a 2 min · (\d+ min|\d+ h( \d\d)?) restantes aujourd’hui|il y a 2 min · Aucune limite aujourd’hui/);
    await expect(card).toContainText('« Finishing my Minecraft build with Zoe »');
    const area = phone(page) ? page.getByRole('dialog', { name: title }) : card;
    if (phone(page)) await expect(area).toBeVisible();
    const group = area.getByRole('group', { name: 'Répondre à la demande de Maya' });
    await expect(group.getByRole('button')).toHaveText(['+15 min', '+30 min', '+60 min', 'Pas maintenant']);
    await expect(area.getByLabel('Ajouter un mot pour Maya (facultatif)')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await group.getByRole('button', { name: '+15 min' }).click();
    await expect(card).toContainText('Vous avez dit oui : +15 min');
    const text = await page.getByRole('main').innerText();
    expect(text).not.toMatch(RAW_KEY);
    expect(text).not.toMatch(/asks for|You said|Add a note/);
    expect(warnings).toEqual([]);
  });
});
