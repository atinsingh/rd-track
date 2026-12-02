import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { BASE_URL } from '../env';
import { SEED, openNav, signIn, signOut } from '../helpers';

/**
 * OK-149: PWA shell, navigation and offline Today (NFR-14, NFR-21, NFR-5, ADR-0002).
 * Runs in desktop Chromium, iPhone 14 and Pixel 7 (all on Chromium, so the service worker and
 * `context.setOffline` behave the same in each).
 */
const TODAY_PATH = '/v1/family/today';
// The suite runs in en-CA: "as of 13:58." or "as of 1:58 p.m." (one full stop either way).
const OFFLINE = /^You’re offline\. Showing Today as of \d{1,2}:\d{2}(\.|\s?([ap]\.m\.|[AP]M\.))$/;
const NO_WRITES = 'Connect to the internet to change rules.';

async function seriousViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)) }));
}

/** The worker controls the page (it registers on every page, so it does on the sign-in page). */
async function workerReady(page: Page) {
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 15_000 });
}

/** Every Clearkin cache and what it holds, read in the page. */
async function cached(page: Page) {
  return page.evaluate(async () => {
    const out: Record<string, string[]> = {};
    for (const name of await caches.keys()) out[name] = (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
    return out;
  });
}

/** Signs in with the worker already in control, so Today's answer goes through it; waits until Today is cached. */
async function signInAndCacheToday(page: Page, email: string = SEED.ana) {
  await page.goto('/login');
  await workerReady(page);
  await signIn(page, email);
  await expect(page.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();
  await expect.poll(async () => Object.values(await cached(page)).flat(), { timeout: 15_000 }).toContain(TODAY_PATH);
  // The shell (the Today page and its files) is cached once Today has shown.
  await expect.poll(async () => Object.values(await cached(page)).flat(), { timeout: 15_000 }).toContain('/family');
}

test.describe('Installable (AC3)', () => {
  test('the manifest is valid and linked from every page, with icons from the Open C mark', async ({ page }) => {
    for (const path of ['/login', '/family']) {
      await page.goto(path);
      await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', /\/manifest\.webmanifest$/);
    }
    const res = await page.request.get('/manifest.webmanifest');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toMatch(/application\/manifest\+json/);
    const m = (await res.json()) as Record<string, unknown> & { icons: { src: string; sizes: string; type: string; purpose?: string }[] };
    expect(m).toMatchObject({ name: 'Clearkin Family', short_name: 'Clearkin', start_url: '/family', scope: '/', display: 'standalone' });
    expect(m.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    for (const icon of m.icons) {
      const r = await page.request.get(icon.src);
      expect(r.status(), icon.src).toBe(200);
      expect(r.headers()['content-type'], icon.src).toBe('image/png');
    }
    // Chromium parses it as it would to offer the install, with no errors.
    const cdp = await page.context().newCDPSession(page);
    const parsed = (await cdp.send('Page.getAppManifest')) as { url: string; errors: unknown[] };
    expect(parsed.url).toMatch(/\/manifest\.webmanifest$/);
    expect(parsed.errors).toEqual([]);
    // iPhone: the home-screen icon and title.
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/icons/apple-touch-icon.png');
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'Clearkin');
  });

  test('a service worker controls the app', async ({ page }) => {
    await page.goto('/login');
    await workerReady(page);
    const sw = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL);
    expect(sw).toBe(`${BASE_URL}/sw.js`);
  });
});

test.describe('Navigation (AC1, AC2)', () => {
  test('Today · Rules · Places · Family in the tab bar on phones and the sidebar at 1024 px and wider', async ({ page }) => {
    await signIn(page, SEED.ana);
    const nav = page.getByRole('navigation', { name: 'Main' });
    const wide = page.viewportSize()!.width >= 1024;
    const where = wide ? nav.getByRole('list', { name: 'Family' }) : nav.getByRole('list', { name: 'Tabs' });
    await expect(where.getByRole('link')).toHaveText(['Today', 'Rules', 'Places', 'Family']);

    await where.getByRole('link', { name: 'Places' }).click();
    await expect(page).toHaveURL(/\/family\/places$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Places' })).toBeVisible();
    await expect(page.getByText('Coming soon', { exact: true })).toBeVisible();
    await expect(where.getByRole('link', { name: 'Places' })).toHaveAttribute('aria-current', 'page');

    await where.getByRole('link', { name: 'Family' }).click();
    await expect(page).toHaveURL(/\/family\/members$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Family' })).toBeVisible();
    const children = page.getByRole('region', { name: 'Children' });
    for (const name of ['Maya', 'Leo', 'Sam']) await expect(children.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
    await page.getByRole('link', { name: /^Connect a computer/ }).click();
    await expect(page).toHaveURL(/\/family\/connect$/);
    // Connect devices sits under the Family tab.
    await expect(where.getByRole('link', { name: 'Family' })).toHaveAttribute('aria-current', 'page');
  });

  test('the header shows the family name and keeps the notification slot', async ({ page }) => {
    await signIn(page, SEED.ana);
    const nav = page.getByRole('navigation', { name: 'Main' });
    if (page.viewportSize()!.width < 1024) await openNav(page);
    await expect(nav.getByText(SEED.family, { exact: true })).toBeVisible();
    await expect(nav.getByRole('button', { name: /^Notifications/ })).toBeVisible();
  });

  test('no horizontal scroll from 360 to 1440 px on Today, Places and Family (NFR-21)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'one project resizes through every width');
    await signIn(page, SEED.ana);
    for (const width of [360, 390, 768, 1023, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const [path, heading] of [['/family', SEED.family], ['/family/places', 'Places'], ['/family/members', 'Family']] as const) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(scroll, `${path} at ${width}px`).toBeLessThanOrEqual(0);
      }
    }
  });
});

test.describe('Offline Today (AC4, AC5)', () => {
  test('offline, reopening shows the cached Today with the banner, and nothing can be changed', async ({ page, context }) => {
    await signInAndCacheToday(page);
    await context.setOffline(true);
    await page.reload();

    const notice = page.getByRole('status').filter({ hasText: 'You’re offline' });
    await expect(notice).toBeVisible();
    await expect(notice.getByText(OFFLINE)).toBeVisible();
    await expect(notice.getByText(NO_WRITES)).toBeVisible();

    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();
    for (const name of ['Maya', 'Sam', 'Leo']) await expect(main.getByRole('region', { name })).toBeVisible();
    await expect(main.getByRole('region', { name: 'Sam' }).getByText('Teen', { exact: true })).toBeVisible();
    // The same cards as online (OK-121): Maya's apps with time and her meter, Sam's meter and no app.
    const maya = main.getByRole('region', { name: 'Maya' });
    await expect(maya.getByRole('meter')).toBeVisible();
    await expect(maya.getByRole('list', { name: 'Apps today' }).getByRole('listitem').first()).toBeVisible();
    await expect(main.getByRole('region', { name: 'Sam' }).getByRole('meter')).toBeVisible();
    await expect(main.getByRole('region', { name: 'Sam' }).getByRole('listitem')).toHaveCount(0);
    await expect(main.getByRole('region', { name: 'Leo' }).getByText('No devices yet. Add Leo’s computer to see today here.')).toBeVisible();
    const body = await page.locator('body').innerText();
    for (const s of SEED.samDetail) expect(body, `"${s}" (Sam's detail) must not render`).not.toContain(s);
    // Nothing on the page can write.
    await expect(main.locator('button:not([disabled]), input:not([disabled]), form')).toHaveCount(0);
    // The navigation is still there.
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Rules' }).first()).toBeAttached();

    expect(await seriousViolations(page)).toEqual([]);

    // Back online, the live Today returns and the banner goes.
    await context.setOffline(false);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();
    await expect(page.getByText('You’re offline', { exact: false })).toHaveCount(0);
  });

  test('another family page opened offline lands on the cached Today', async ({ page, context }) => {
    await signInAndCacheToday(page);
    await context.setOffline(true);
    await page.goto('/family/rules');
    // The worker answers the offline navigation with a redirect to the cached Today. Ask the
    // document where it is: once, under the full suite's load (Pixel 7, Phase 5 run 2 at
    // 7da0bce), the page showed the cached Today with its "as of" notice (rendered on /family
    // only) while Playwright's frame URL still read /family/rules for 10 s.
    await expect.poll(() => page.evaluate(() => location.pathname), { timeout: 10_000 }).toBe('/family');
    await expect(page.getByRole('heading', { level: 1, name: SEED.family })).toBeVisible();
    await expect(page.getByText(OFFLINE)).toBeVisible();
  });

  test('when the network drops on Rules, Save is disabled with the reason, and comes back online', async ({ page, context }) => {
    await signInAndCacheToday(page);
    await page.goto('/family/rules');
    const save = page.getByRole('region', { name: 'Save the rules' });
    await expect(save).toBeVisible();
    await page.getByRole('checkbox').first().click();
    await expect(save.getByRole('button', { name: 'Save' })).toBeEnabled();

    await context.setOffline(true);
    await expect(page.getByText(NO_WRITES)).toBeVisible();
    await expect(save.getByRole('button', { name: 'Save' })).toBeDisabled();

    await context.setOffline(false);
    await expect(page.getByText(NO_WRITES)).toHaveCount(0);
    await expect(save.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('only Today is cached from the API', async ({ page }) => {
    await signInAndCacheToday(page);
    await page.goto('/family/rules');
    await expect(page.getByRole('region', { name: 'Save the rules' })).toBeVisible();
    const api = Object.values(await cached(page))
      .flat()
      .filter((p) => p.startsWith('/v1/') || p.startsWith('/platform/'));
    expect(api).toEqual([TODAY_PATH]);
  });

  test('after sign-out the cache is empty, and offline shows no family data', async ({ page, context }) => {
    await signInAndCacheToday(page, SEED.marc);
    await signOut(page);
    await expect(page).toHaveURL(/\/login(\?|$)/);
    await expect.poll(() => cached(page)).toEqual({});
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('openkin.offline')))).toEqual([]);

    await context.setOffline(true);
    await page.goto('/family').catch(() => undefined);
    await expect(page.getByText(SEED.family)).toHaveCount(0);
    await expect(page.getByText('Maya')).toHaveCount(0);
  });
});

test.describe('Own origins only (NFR-5)', () => {
  test('the app, its worker and its manifest make no third-party request', async ({ page, context }) => {
    const hosts = new Set<string>();
    context.on('request', (r) => hosts.add(new URL(r.url()).origin));
    await signInAndCacheToday(page);
    await page.goto('/family/places');
    await page.goto('/family/members');
    await page.request.get('/manifest.webmanifest');
    await context.setOffline(true);
    await page.goto('/family');
    await expect(page.getByText(OFFLINE)).toBeVisible();
    expect([...hosts].filter((h) => h !== BASE_URL && h !== 'null' && !h.startsWith('data:'))).toEqual([]);
  });

  test('Places and Family have no serious or critical axe violations', async ({ page }) => {
    await signIn(page, SEED.ana);
    for (const [path, heading] of [['/family/places', 'Places'], ['/family/members', 'Family']] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      if (heading === 'Family') await expect(page.getByRole('region', { name: 'Children' }).getByRole('link', { name: /^Maya/ })).toBeVisible();
      else await expect(page.getByText('Coming soon', { exact: true })).toBeVisible();
      expect(await seriousViolations(page), path).toEqual([]);
    }
  });
});
