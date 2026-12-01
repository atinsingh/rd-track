import { expect, test } from '@playwright/test';
import { SEED, openNav, signIn } from '../helpers';

/**
 * OK-162 (ADR-0017, design-system.md): the PWA on the Apple HIG tokens. At 1024 px and wider a
 * 260px sidebar (source list); narrower, the tab bar. No fake status bar or home indicator, and
 * no web font fetched from Google (NFR-5).
 */
// OK-149 AC1: the boards' four destinations (OK-162 shipped Today, Rules, Connect, Account).
const TABS = ['Today', 'Rules', 'Places', 'Family'];

test.describe('HIG shell', () => {
  test('wide screens get the 260px sidebar and no tab bar; narrow screens get the tab bar', async ({ page }) => {
    await signIn(page, SEED.ana);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).toBeVisible();
    const tabs = nav.getByRole('list', { name: 'Tabs' });
    const width = page.viewportSize()!.width;
    if (width >= 1024) {
      expect((await nav.boundingBox())!.width).toBe(260);
      await expect(tabs).toBeHidden();
      await expect(nav.getByRole('link', { name: 'Rules' })).toBeVisible();
      // OK-162 AC7 (CR1v-9): the selected row is tint.soft with the tint label, not a filled tint.
      const current = nav.locator('a[aria-current="page"]').first();
      await expect(current).toBeVisible();
      const look = await current.evaluate((a) => ({ bg: getComputedStyle(a).backgroundColor, fg: getComputedStyle(a).color }));
      expect(look).toEqual({ bg: 'rgb(253, 232, 232)', fg: 'rgb(200, 30, 34)' }); // --tint-soft, --tint (ADR-0018)
    } else {
      await expect(tabs).toBeVisible();
      await expect(tabs.getByRole('link')).toHaveText(TABS);
      await expect(tabs.getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
      // The bar is pinned to the bottom of the viewport, 49px tall (plus the safe area); its tabs are 44px targets.
      const bar = await tabs.evaluate((ul) => {
        const r = ul.parentElement!.getBoundingClientRect();
        return { bottom: r.bottom, height: r.height, position: getComputedStyle(ul.parentElement!).position };
      });
      expect(bar.position).toBe('fixed');
      expect(Math.round(bar.bottom)).toBe(page.viewportSize()!.height);
      expect(bar.height).toBeGreaterThanOrEqual(49);
      expect((await tabs.getByRole('link', { name: 'Today' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await tabs.getByRole('link', { name: 'Rules' }).click();
      await expect(page).toHaveURL(/\/family\/rules$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Rules' })).toBeVisible();
      await expect(tabs.getByRole('link', { name: 'Rules' })).toHaveAttribute('aria-current', 'page');
      // The menu sheet covers the tab bar while it is open.
      await openNav(page);
      await expect(tabs).toBeHidden();
    }
  });

  test('the page background is the grouped background and the tint is RoundDigital red (ADR-0018)', async ({ page }) => {
    await signIn(page, SEED.ana);
    const styles = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return { bg: getComputedStyle(document.body).backgroundColor, tint: root.getPropertyValue('--tint').trim().toLowerCase(), font: getComputedStyle(document.body).fontFamily };
    });
    expect(styles.bg).toBe('rgb(247, 248, 249)');
    expect(styles.tint).toBe('#c81e22');
    // Nunito, bundled and served by Openkin (no third-party font request: the next test), with the system font behind it.
    // Chromium 153 serialises BlinkMacSystemFont as "system-ui".
    expect(styles.font).toMatch(/^"?Nunito Variable"?, Nunito, -apple-system, (BlinkMacSystemFont|"system-ui")/);
  });

  test('no fake status bar or home indicator, and no request to Google Fonts', async ({ page }) => {
    const hosts = new Set<string>();
    page.on('request', (r) => hosts.add(new URL(r.url()).host));
    await signIn(page, SEED.ana);
    await page.goto('/family/rules');
    await expect(page.getByRole('heading', { level: 1, name: 'Rules' })).toBeVisible();
    expect([...hosts].filter((h) => /fonts\.(googleapis|gstatic)\.com/.test(h))).toEqual([]);
    await expect(page.getByText('9:41', { exact: true })).toHaveCount(0);
    await expect(page.locator('[class*="statusBar" i], [class*="homeIndicator" i], [class*="home-indicator" i]')).toHaveCount(0);
  });

  // OK-162 AC7 asks for Playwright at 1024 and 1440 px; the desktop project's own viewport is 1280.
  // Added in Phase 5 (slice 2g): the sidebar, the selected row and no horizontal scroll at both widths.
  for (const width of [1024, 1440]) {
    test(`at ${width}px: the 260px sidebar, no tab bar and no horizontal scroll (OK-162 AC7)`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop-chromium', 'a desktop viewport check');
      await page.setViewportSize({ width, height: 900 });
      await signIn(page, SEED.ana);
      for (const [path, heading] of [['/family', SEED.family], ['/family/rules', 'Rules'], ['/family/protection', 'Removal protection'], ['/me/settings', null]] as const) {
        await page.goto(path);
        if (heading) await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        const nav = page.getByRole('navigation', { name: 'Main' });
        expect((await nav.boundingBox())!.width).toBe(260);
        await expect(nav.getByRole('list', { name: 'Tabs' })).toBeHidden();
        const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(scroll, `horizontal scroll on ${path}`).toBeLessThanOrEqual(0);
      }
    });
  }

  // OK-162 AC1 (dark under prefers-color-scheme) and AC8 (filled tint buttons: ink #0B0F14 on #FF7175, ADR-0018).
  test('dark mode: the dark grouped background and tint, and ink text on filled buttons (OK-162 AC1, AC8)', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/login');
    const signInButton = page.getByRole('button', { name: /^Sign in/ });
    await expect(signInButton).toBeVisible();
    expect(await signInButton.evaluate((b) => ({ bg: getComputedStyle(b).backgroundColor, fg: getComputedStyle(b).color }))).toEqual({
      bg: 'rgb(255, 113, 117)',
      fg: 'rgb(11, 15, 20)',
    });
    await signIn(page, SEED.ana);
    const styles = await page.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor,
      fg: getComputedStyle(document.body).color,
      tint: getComputedStyle(document.documentElement).getPropertyValue('--tint').trim().toLowerCase(),
    }));
    expect(styles).toEqual({ bg: 'rgb(11, 15, 20)', fg: 'rgb(255, 255, 255)', tint: '#ff7175' });
    if (page.viewportSize()!.width < 1024) return; // the sidebar row is a desktop check
    const current = page.getByRole('navigation', { name: 'Main' }).locator('a[aria-current="page"]').first();
    await expect(current).toBeVisible();
    expect(await current.evaluate((a) => ({ bg: getComputedStyle(a).backgroundColor, fg: getComputedStyle(a).color }))).toEqual({
      bg: 'rgb(59, 20, 24)',
      fg: 'rgb(255, 113, 117)',
    });
  });

  test('Settings opens with the account as an inset grouped section', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/me/settings');
    const account = page.getByRole('region', { name: 'Account', exact: true });
    await expect(account).toBeVisible();
    await expect(account.getByRole('listitem').filter({ hasText: SEED.ana })).toBeVisible();
    await expect(account.getByRole('listitem').filter({ hasText: 'Parent' })).toBeVisible();
  });
});
