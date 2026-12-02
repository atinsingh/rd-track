import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { ROUTES, type RouteEntry } from '../../../apps/openkin-web/src/lib/routes';
import { API_PORT, BASE_URL } from '../env';
import { SEED } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations, sql } from '../quality';

/**
 * OK-150a — the quality gate on every route (NFR-15, NFR-16, NFR-5, FR-5, NFR-22; review S2-15,
 * S1-7). The harness reads the web router table (apps/openkin-web/src/lib/routes.ts; a unit test keeps
 * it equal to the app's pages), so a page added later is checked as soon as it is in the app,
 * without editing this file. For every route, in English and in French, on desktop Chromium,
 * iPhone 14 and Pixel 7:
 *   - axe reports no serious or critical violation (AC1);
 *   - no catalogue key is missing (no "[i18n]" warning) and none is printed raw (AC2);
 *   - every request goes to Clearkin's own origins, the app and the API (AC4).
 * And over every family page that can show Sam (a teen), the DOM holds none of the app, site,
 * title or blocked-category strings the seed posts for him (AC3).
 */
const OWN = new Set([new URL(BASE_URL).origin, `http://127.0.0.1:${API_PORT}`]);
const API = `http://127.0.0.1:${API_PORT}`;

/**
 * Signs the page's context in as Ana through the web app's own sign-in call (the form is tested
 * in auth.spec.ts): the session cookie lands in the context's jar, as the form would leave it.
 */
async function signInAsParent(page: Page) {
  const r = await page.request.post('/v1/auth/login', { headers: { 'x-rd-csrf': '1' }, data: { email: SEED.ana, password: SEED.password } });
  expect(r.ok(), await r.text()).toBe(true);
}

/** Fills `{maya}`, `{sam}` (seeded children), `{uuid}` and `{link}` (a fresh link request's `?request=…&n=…`). */
async function concrete(path: string, request: APIRequestContext): Promise<string> {
  let out = path;
  if (/\{(maya|sam|leo)\}/.test(out)) {
    const body = (await (await request.get('/v1/family/children')).json()) as { id: string; display_name: string }[] | { items: { id: string; display_name: string }[] };
    const kids = Array.isArray(body) ? body : body.items;
    out = out.replace(/\{(maya|sam|leo)\}/g, (_, name: string) => kids.find((k) => k.display_name.toLowerCase() === name)!.id);
  }
  out = out.replace('{uuid}', '00000000-0000-4000-8000-000000000000');
  if (out.includes('{link}')) {
    // As the computer app asks (OK-109a), from its own address on this machine's network.
    const r = await request.post(`${API}/v1/devices/link-requests`, {
      headers: { 'x-forwarded-for': `127.0.0.${2 + Math.floor(Math.random() * 250)}` },
      data: { device_name: 'Maya’s MacBook', os: 'macos', install_fingerprint: randomBytes(32).toString('hex') },
    });
    expect(r.ok(), await r.text()).toBe(true);
    const u = new URL(((await r.json()) as { approve_url: string }).approve_url);
    out = out.replace('{link}', u.search);
  }
  return out;
}

/** Records every origin the page's context asks for (page, worker, fetches, images). */
function origins(context: BrowserContext): Set<string> {
  const seen = new Set<string>();
  context.on('request', (r) => {
    const u = r.url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return;
    seen.add(new URL(u).origin);
  });
  return seen;
}

/** The page has rendered: its heading is up and nothing is still loading. */
async function settled(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('status').filter({ hasText: /^(Loading|Chargement)/ })).toHaveCount(0, { timeout: 15_000 });
}

async function visit(page: Page, entry: RouteEntry) {
  if (entry.audience === 'parent') await signInAsParent(page);
  const path = await concrete(entry.path ?? entry.route, page.request);
  await page.goto(path);
  await settled(page);
}

for (const lang of ['en', 'fr'] as const) {
  test.describe(`Quality gate, ${lang === 'en' ? 'English' : 'French'} (OK-150a)`, () => {
    test.use({ locale: lang === 'en' ? 'en-CA' : 'fr-CA' });
    for (const entry of ROUTES) {
      test(`${entry.route}: axe, catalogue and own origins only`, async ({ page, context }) => {
        const seen = origins(context);
        const warnings = i18nWarnings(page);
        await visit(page, entry);

        // Soft: one run reports every problem the page has.
        expect.soft(await seriousViolations(page), `axe on ${page.url()}`).toEqual([]);
        expect.soft(warnings, 'missing catalogue keys').toEqual([]);
        const text = await page.locator('body').innerText();
        expect.soft(text, 'a raw catalogue key').not.toMatch(RAW_KEY);
        if (lang === 'fr') await expect.soft(page.locator('html')).toHaveAttribute('lang', /^fr/);
        expect.soft([...seen].filter((o) => !OWN.has(o)), 'requests to another origin (NFR-5)').toEqual([]);
      });
    }
  });
}

/**
 * Sam's own request for the sweep of Requests and alerts (the seed has none): an unblock whose
 * site and note both name seeded detail, as a teen may send it (PRD §5.9 shows it as asked).
 * Answered "Not now" by Marc, it is history only: Today's banner and the one-open rule (FR-34)
 * are untouched. A fixed id, so the three projects add it once.
 */
const SAM_REQUEST = '15015015-0150-4150-8150-150150150150';
type OwnRequest = { id: string; target?: string; note?: string };
async function samsOwnRequests(request: APIRequestContext): Promise<OwnRequest[]> {
  await sql(
    `INSERT INTO time_requests (id, organization_id, child_id, kind, target, note, status, local_date, created_at, expires_at, answered_by, answered_at)
     SELECT $1, k.organization_id, k.id, 'unblock_site', 'reddit.com', 'Discord is down, I need reddit.com for the group project', 'not_now', current_date,
            now() - interval '2 hours', now() - interval '1 hour', p.id, now() - interval '110 minutes'
       FROM users k JOIN organizations o ON o.id = k.organization_id JOIN users p ON p.organization_id = o.id AND p.email = $3
      WHERE o.name = $2 AND k.display_name = 'Sam' AND k.org_role = 'child'
     ON CONFLICT (id) DO NOTHING`,
    [SAM_REQUEST, SEED.family, SEED.marc],
  );
  const sam = await concrete('{sam}', request);
  const r = await request.get(`/v1/family/requests?child=${sam}`);
  expect(r.ok(), await r.text()).toBe(true);
  const items = ((await r.json()) as { items: OwnRequest[] }).items;
  expect(items.map((i) => i.id)).toContain(SAM_REQUEST);
  return items;
}

test.describe('Teen DOM sweep (OK-150a AC3, FR-5)', () => {
  for (const { path, entry } of ROUTES.flatMap((r) => (r.teen ?? []).map((p) => ({ path: p, entry: r })))) {
    test(`${path} shows none of Sam’s seeded detail`, async ({ page }) => {
      await signInAsParent(page);
      // The one exception (RouteEntry.teenOwnRequests, Requests and alerts only): Sam's own
      // requests, as asked. Every other route gets the full sweep, with nothing taken out.
      const own = entry.teenOwnRequests ? await samsOwnRequests(page.request) : [];
      await page.goto(await concrete(path, page.request));
      await settled(page);
      // The page has Sam on it (not an empty state that would pass by accident).
      await expect(page.getByText('Sam', { exact: false }).first()).toBeAttached();
      for (const r of own) await expect(page.locator(`[data-request-id="${r.id}"]`).first()).toBeAttached();
      // Sam's own request elements come out of a copy of the page and are checked on their own;
      // the rest of the page is swept in full (its text and its markup).
      const { rest, parts } = await page.locator('body').evaluate(
        (b, ids) => {
          const copy = b.cloneNode(true) as HTMLElement;
          const parts: Record<string, string> = {};
          for (const el of [...copy.querySelectorAll<HTMLElement>('[data-request-id]')]) {
            const id = el.getAttribute('data-request-id')!;
            if (!ids.includes(id)) continue;
            parts[id] = `${parts[id] ?? ''}${el.outerHTML}\n`;
            el.remove();
          }
          return { rest: `${ids.length ? '' : b.innerText}\n${copy.textContent}\n${copy.innerHTML}`, parts };
        },
        own.map((r) => r.id),
      );
      for (const s of SEED.samDetail) expect(rest, `"${s}" (Sam's detail) on ${path}`).not.toContain(s);
      // Inside his own request: nothing beyond that request's own site and note.
      for (const r of own) {
        let mine = parts[r.id] ?? '';
        for (const asked of [r.target, r.note]) if (asked) mine = mine.split(asked).join('');
        for (const s of SEED.samDetail) expect(mine, `"${s}" in Sam's request ${r.id}, beyond its own site and note`).not.toContain(s);
      }
    });
  }
});
