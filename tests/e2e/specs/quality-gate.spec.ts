import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { ROUTES, type RouteEntry } from '../../../apps/web/src/lib/routes';
import { API_PORT, BASE_URL } from '../env';
import { SEED } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations } from '../quality';

/**
 * OK-150a — the quality gate on every route (NFR-15, NFR-16, NFR-5, FR-5, NFR-22; review S2-15,
 * S1-7). The harness reads the web router table (apps/web/src/lib/routes.ts; a unit test keeps
 * it equal to the app's pages), so a page added later is checked as soon as it is in the app,
 * without editing this file. For every route, in English and in French, on desktop Chromium,
 * iPhone 14 and Pixel 7:
 *   - axe reports no serious or critical violation (AC1);
 *   - no catalogue key is missing (no "[i18n]" warning) and none is printed raw (AC2);
 *   - every request goes to Openkin's own origins, the app and the API (AC4).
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
      data: { device_name: 'Maya’s MacBook', os: 'macos' },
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

test.describe('Teen DOM sweep (OK-150a AC3, FR-5)', () => {
  for (const path of ROUTES.flatMap((r) => r.teen ?? [])) {
    test(`${path} shows none of Sam’s seeded detail`, async ({ page }) => {
      await signInAsParent(page);
      await page.goto(await concrete(path, page.request));
      await settled(page);
      // The page has Sam on it (not an empty state that would pass by accident).
      await expect(page.getByText('Sam', { exact: false }).first()).toBeAttached();
      const dom = await page.locator('body').evaluate((b) => `${b.innerText}\n${b.innerHTML}`);
      for (const s of SEED.samDetail) expect(dom, `"${s}" (Sam's detail) on ${path}`).not.toContain(s);
    });
  }
});
