import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations } from '../quality';
import { holdRequests } from '../requests';

/**
 * OK-121 — the Today screen (PRD FR-31, FR-5, NFR-14, NFR-15, NFR-16, NFR-21, NFR-22; board
 * ParentToday.dc.html), on `GET /v1/family/today` (OK-120, with `open_requests` from OK-122).
 * Replaces the Batch 2 `test.fixme`. Runs on desktop Chromium, iPhone 14 and Pixel 7.
 *
 * The seed's numbers move with the clock (usage is posted for the last week; devices are online
 * for 10 minutes after the seed), so each test reads Today's answer and checks the screen says
 * what it holds, in the format the stories fix ("25 min", "1 h 10", "3 h"; S2-24).
 */
interface Card {
  tier: 'detail' | 'category';
  child_id: string;
  display_name: string;
  used_minutes: number;
  top_apps?: { name: string; minutes: number }[];
  categories?: { category: string; minutes: number }[];
  budget: { minutes: number | null; bonus_minutes: number };
  time_left: number | null;
  state: string;
  devices_line: { name: string; online: boolean }[];
  open_requests: { id: string; kind: string; created_at: string; minutes?: number; note?: string }[];
}
interface Today {
  date: string;
  family_name: string;
  children: Card[];
}

const CATEGORY: Record<string, { en: string; fr: string }> = {
  social: { en: 'Social', fr: 'Réseaux sociaux' },
  video: { en: 'Video', fr: 'Vidéo' },
  games: { en: 'Games', fr: 'Jeux' },
  school: { en: 'School', fr: 'École' },
  creativity: { en: 'Creativity', fr: 'Création' },
  communication: { en: 'Communication', fr: 'Communication' },
  browsing: { en: 'Browsing', fr: 'Navigation' },
  other: { en: 'Other', fr: 'Autre' },
};

/** The catalogue duration (stories S2-24): "25 min", "3 h", "1 h 10", "1 h 05"; the same in fr-CA. */
function dur(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest} min`;
  return rest === 0 ? `${h} h` : `${h} h ${String(rest).padStart(2, '0')}`;
}
/** "25 minutes left of 3 hours": the meter's text equivalent (AC8). */
function words(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hs = h ? `${h} hour${h === 1 ? '' : 's'}` : '';
  const ms = m || !h ? `${m} minute${m === 1 ? '' : 's'}` : '';
  return [hs, ms].filter(Boolean).join(' ');
}
const total = (c: Card) => (c.budget.minutes ?? 0) + c.budget.bonus_minutes;

async function todayOf(request: APIRequestContext): Promise<Today> {
  const r = await request.get('/v1/family/today');
  expect(r.status()).toBe(200);
  return (await r.json()) as Today;
}
async function ages(request: APIRequestContext): Promise<Record<string, number>> {
  const body = (await (await request.get('/v1/family/children')).json()) as { display_name: string; age: number }[] | { items: { display_name: string; age: number }[] };
  return Object.fromEntries((Array.isArray(body) ? body : body.items).map((k) => [k.display_name, k.age]));
}
const cardOf = (t: Today, name: string) => t.children.find((c) => c.display_name === name)!;
const region = (page: Page, name: string) => page.getByRole('main').getByRole('region', { name, exact: true });
const phone = (page: Page) => page.viewportSize()!.width < 1024;

/** Presses Tab until `target` has the focus (keyboard only). */
async function tabTo(page: Page, target: Locator, max = 60) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}

/**
 * Today's answer with a request for Maya the way the Requests screen will have it (minutes and
 * note; OK-120's card has the id, kind and time so far) — so the banner's full copy is checked
 * whatever the server returns. The worker is blocked in these tests, so the route sees the call.
 */
async function withRequest(page: Page, extra: Partial<Card['open_requests'][number]> = {}) {
  const request = { id: MOCK_ID, kind: 'more_time', created_at: new Date().toISOString(), minutes: 15, note: 'Finishing my Minecraft build with Zoe', ...extra };
  let mayaId = '';
  await page.route('**/v1/family/today', async (route) => {
    try {
      const res = await route.fetch();
      const body = (await res.json()) as Today;
      // Only the mocked request is waiting (another project may have a real one open, OK-124).
      for (const c of body.children) c.open_requests = c.display_name === 'Maya' ? [request] : [];
      mayaId = body.children.find((c) => c.display_name === 'Maya')!.child_id;
      await route.fulfill({ response: res, json: body });
    } catch {
      // The test ended (or navigated away) while this answer was in flight.
    }
  });
  // The Requests screen (OK-124) reads the same request from its own list.
  await page.route('**/v1/family/requests', (route) =>
    route.fulfill({
      json: { items: [{ ...request, child_id: mayaId, status: 'open', expires_at: new Date(Date.now() + 30 * 60_000).toISOString() }] },
    }),
  );
}
const MOCK_ID = '11111111-1111-4111-8111-111111111111';

test.describe('Today (OK-121)', () => {
  test('header, then Maya’s under-13 card: status line, time left, meter and up to three apps (AC1, AC2, AC8)', async ({ page }) => {
    // Maya's numbers are compared with the API: no answer (OK-124) may add to them meanwhile.
    test.setTimeout(150_000);
    const release = await holdRequests('read');
    try {
      await signIn(page, SEED.ana);
      const today = await todayOf(page.request);
      const age = await ages(page.request);
      const main = page.getByRole('main');
      await expect(main.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();
      // The localised date above the title (en-CA: "Monday, Nov. 2").
      const date = await page.evaluate((d) => new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)), today.date);
      await expect(main.getByText(date, { exact: true })).toBeVisible();

      const maya = cardOf(today, 'Maya');
      const card = region(page, 'Maya');
      await expect(card.getByRole('heading', { name: 'Maya' })).toBeVisible();
      await expect(card.getByText('M', { exact: true })).toBeAttached(); // the initial, on her colour
      const online = maya.devices_line.filter((d) => d.online).map((d) => d.name);
      await expect(card).toContainText(online.length ? `${age.Maya} · ${online.join(' and ')} online` : `${age.Maya} · ${maya.devices_line[0]!.name} last seen`);
      await expect(card).toContainText(`${dur(maya.time_left!)} left of ${dur(total(maya))}`);
      const meter = card.getByRole('meter', { name: 'Maya’s time left today' });
      await expect(meter).toHaveAttribute('aria-valuetext', `${words(maya.time_left!)} left of ${words(total(maya))}`);
      await expect(meter).toHaveAttribute('aria-valuemax', String(total(maya)));
      // Up to three apps with their time ("Minecraft 1 h 10").
      expect(maya.top_apps!.length).toBeGreaterThan(0);
      await expect(card.getByRole('list', { name: 'Apps today' }).getByRole('listitem')).toHaveText(maya.top_apps!.slice(0, 3).map((a) => `${a.name} ${dur(a.minutes)}`));
      await expect(card.getByRole('listitem').filter({ hasText: 'Minecraft' })).toBeVisible();
    } finally {
      await release();
    }
  });

  test('Sam (a teen) sees categories only, and no seeded app, site or title is in the DOM (AC3, FR-5)', async ({ page }) => {
    await signIn(page, SEED.ana);
    const today = await todayOf(page.request);
    const sam = cardOf(today, 'Sam');
    expect(sam.tier).toBe('category');
    const card = region(page, 'Sam');
    await expect(card.getByRole('heading', { name: 'Sam' })).toBeVisible();
    await expect(card.getByText('Teen', { exact: true })).toBeVisible();
    const cats = (sam.categories ?? []).map((c) => CATEGORY[c.category]!.en).join(', ');
    await expect(card).toContainText(`${dur(sam.time_left!)} left of ${dur(total(sam))}${cats ? ` · ${cats}` : ''}`);
    await expect(card.getByRole('meter')).toBeVisible();
    await expect(card.getByRole('listitem')).toHaveCount(0);
    const dom = await page.locator('body').evaluate((b) => `${b.innerText}\n${b.innerHTML}`);
    for (const s of SEED.samDetail) expect(dom, `"${s}" (Sam's detail) must not render`).not.toContain(s);
  });

  test('Leo has no devices: the empty state links to Connect devices (AC5)', async ({ page }) => {
    await signIn(page, SEED.ana);
    const card = region(page, 'Leo');
    await expect(card.getByText('No devices yet. Add Leo’s computer to see today here.')).toBeVisible();
    await expect(card.getByRole('meter')).toHaveCount(0);
    await card.getByRole('link', { name: 'Connect devices' }).click();
    // OK-145: Connect devices is one page per child.
    await expect(page).toHaveURL(/\/family\/connect\?child=[0-9a-f-]{36}$/);
  });

  test('a child’s name opens their day', async ({ page }) => {
    await signIn(page, SEED.ana);
    await region(page, 'Maya').getByRole('link', { name: 'Maya', exact: true }).click();
    await expect(page).toHaveURL(/\/family\/children\/[0-9a-f-]{36}$/);
  });
});

test.describe('Today in French (OK-121 AC8)', () => {
  test.use({ locale: 'fr-CA' });
  test('the date, the durations and the meter text follow fr-CA; no key is missing', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await signIn(page, SEED.ana, 'fr');
    const today = await todayOf(page.request);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();
    const date = await page.evaluate((d) => new Intl.DateTimeFormat('fr-CA', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)), today.date);
    await expect(main.getByText(date, { exact: true })).toBeVisible();
    const sam = cardOf(today, 'Sam');
    const cats = (sam.categories ?? []).map((c) => CATEGORY[c.category]!.fr).join(', ');
    await expect(region(page, 'Sam')).toContainText(`${dur(sam.time_left!)} restantes sur ${dur(total(sam))}${cats ? ` · ${cats}` : ''}`);
    await expect(region(page, 'Sam').getByText('Ado', { exact: true })).toBeVisible();
    await expect(region(page, 'Leo')).toContainText('Aucun appareil pour l’instant.');
    await expect(region(page, 'Maya').getByRole('meter')).toHaveAttribute('aria-valuetext', /^Reste \d+ (heures?|minutes?)/);
    const text = await main.innerText();
    expect(text).not.toMatch(/left of|No devices yet|Teen\b/);
    expect(text).not.toMatch(RAW_KEY);
    expect(await seriousViolations(page)).toEqual([]);
    expect(warnings).toEqual([]);
  });
});

test.describe('The request banner (OK-121 AC4, AC8; NFR-21)', () => {
  test.use({ serviceWorkers: 'block' });

  test('"Maya asks for 15 more minutes" with the note, and Answer opens Requests and alerts on it', async ({ page }) => {
    await withRequest(page);
    await signIn(page, SEED.ana);
    const banner = page.getByRole('region', { name: 'Waiting for you' });
    await expect(banner.getByRole('heading', { name: 'Waiting for you' })).toBeAttached();
    await expect(banner).toContainText('Maya asks for 15 more minutes');
    await expect(banner).toContainText('“Finishing my Minecraft build with Zoe”');
    // The banner comes before the cards.
    const [b, m] = await Promise.all([banner.boundingBox(), region(page, 'Maya').boundingBox()]);
    if (!phone(page)) expect(b!.y).toBeLessThan(m!.y);
    expect(await seriousViolations(page)).toEqual([]);

    const answer = banner.getByRole('link', { name: 'Answer' });
    await expect(answer).toHaveAttribute('href', '/family/requests?request=11111111-1111-4111-8111-111111111111');
    await answer.click();
    await expect(page).toHaveURL(/\/family\/requests\?request=11111111-1111-4111-8111-111111111111$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Requests and alerts' })).toBeVisible();
    await expect(page.locator(`[data-request-id="${MOCK_ID}"]`)).toHaveAttribute('aria-current', 'true');
    await expect(page.locator(`[data-request-id="${MOCK_ID}"]`)).toContainText('Maya asks for more time');
  });

  test('Answer is at least 44 px and in the bottom 40 % of a 360×780 viewport (NFR-21)', async ({ page }, info) => {
    test.skip(info.project.name === 'desktop-chromium', 'a phone check: iPhone 14 and Pixel 7, at 360×780');
    await page.setViewportSize({ width: 360, height: 780 });
    await withRequest(page);
    await signIn(page, SEED.ana);
    const answer = page.getByRole('region', { name: 'Waiting for you' }).getByRole('link', { name: 'Answer' });
    await expect(answer).toBeVisible();
    const box = (await answer.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.y).toBeGreaterThanOrEqual(780 * 0.6);
    expect(box.y + box.height).toBeLessThanOrEqual(780);
  });

  test('on a phone the open menu covers the Answer dock: Sign out can be pressed (DEF-P5-B2B-01)', async ({ page }, info) => {
    test.skip(info.project.name === 'desktop-chromium', 'a phone check: the dock and the menu sheet exist below 1024 px');
    await withRequest(page);
    await signIn(page, SEED.ana);
    await expect(page.getByRole('region', { name: 'Waiting for you' }).getByRole('link', { name: 'Answer' })).toBeVisible();
    await page.getByRole('navigation').getByRole('button', { name: 'Menu', exact: true }).click();
    const signOutButton = page.getByRole('button', { name: 'Sign out' });
    await signOutButton.scrollIntoViewIfNeeded(); // the sheet scrolls on a short phone (iPhone 14: 664 px)
    await expect(signOutButton).toBeVisible();
    // Found in Phase 5 (Batch 2b): the docked Answer (z-index 25) sat over the menu sheet (the
    // bar's layer, 20) and took the tap meant for Sign out. The element at the button's centre
    // must be the button itself.
    const box = (await signOutButton.boundingBox())!;
    const onTop = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent ?? null, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    expect(onTop).toBe('Sign out');
    await signOutButton.click({ trial: true, timeout: 5_000 });
  });

  test('keyboard only: Tab to Answer (focus visible), Enter opens the request', async ({ page }) => {
    await withRequest(page);
    await signIn(page, SEED.ana);
    const answer = page.getByRole('region', { name: 'Waiting for you' }).getByRole('link', { name: 'Answer' });
    await expect(answer).toBeVisible();
    expect((await answer.boundingBox())!.height).toBeGreaterThanOrEqual(phone(page) ? 44 : 24);
    await page.locator('body').focus();
    await tabTo(page, answer);
    expect(await answer.evaluate((a) => getComputedStyle(a).outlineStyle)).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/family\/requests\?request=/);
    await expect(page.locator(`[data-request-id="${MOCK_ID}"]`)).toHaveAttribute('aria-current', 'true');
  });

  test('screenshot for the board checklist (NFR-22, shared DoD 6)', async ({ page }, info) => {
    await withRequest(page);
    await signIn(page, SEED.ana);
    await expect(region(page, 'Sam').getByRole('meter')).toBeVisible();
    await info.attach('today', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
});

test.describe('Today stays current and fails gently (OK-121 AC6, AC7)', () => {
  test.use({ serviceWorkers: 'block' });

  test('hidden then visible: exactly one GET /v1/family/today, and the new time left shows without a reload', async ({ page }) => {
    await signIn(page, SEED.ana);
    await expect(region(page, 'Maya').getByRole('meter')).toBeVisible();
    let calls = 0;
    await page.route('**/v1/family/today', async (route) => {
      calls += 1;
      const res = await route.fetch();
      const body = (await res.json()) as Today;
      // A day with 7 minutes left, whatever the seed's clock says now.
      Object.assign(body.children.find((c) => c.display_name === 'Maya')!, { time_left: 7, state: 'normal', routine: null, paused_until: null });
      await route.fulfill({ response: res, json: body });
    });
    const loads = await page.evaluate(() => performance.getEntriesByType('navigation').length);
    await page.evaluate(() => {
      const set = (v: DocumentVisibilityState) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      set('hidden');
      set('visible');
    });
    await expect(region(page, 'Maya')).toContainText('7 min left of');
    await expect(region(page, 'Maya').getByText('Almost out')).toBeVisible();
    await page.waitForTimeout(500);
    expect(calls).toBe(1);
    // The same document: no reload happened.
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(loads);
  });

  test('the API fails: "That didn’t work. Try again in a moment." with Retry, which loads Today', async ({ page }) => {
    let fail = true;
    await page.route('**/v1/family/today', (route) => (fail ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'boom' } } }) : route.continue()));
    await signIn(page, SEED.ana);
    const alert = page.getByRole('main').getByRole('alert');
    await expect(alert).toContainText('That didn’t work. Try again in a moment.');
    fail = false;
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(region(page, 'Maya').getByRole('meter')).toBeVisible();
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  });
});

// A real request from the server (OK-122), from Today's banner to its card on Requests and alerts,
// is in requests.spec.ts (OK-124), which answers it and checks Today again.
