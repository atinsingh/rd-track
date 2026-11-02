import { expect, test } from '@playwright/test';
import { SEED, openNav, signIn } from '../helpers';

/**
 * OK-162 (ADR-0017, design-system.md): the PWA on the Apple HIG tokens. At 1024 px and wider a
 * 260px sidebar (source list); narrower, the tab bar. No fake status bar or home indicator, and
 * no web font fetched from Google (NFR-5).
 */
const TABS = ['Today', 'Rules', 'Connect', 'Account'];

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
      expect(look).toEqual({ bg: 'rgb(251, 234, 223)', fg: 'rgb(180, 70, 12)' });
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
      await expect(page.getByRole('heading', { level: 1, name: 'Family rules' })).toBeVisible();
      await expect(tabs.getByRole('link', { name: 'Rules' })).toHaveAttribute('aria-current', 'page');
      // The menu sheet covers the tab bar while it is open.
      await openNav(page);
      await expect(tabs).toBeHidden();
    }
  });

  test('the page background is the grouped background and the tint is the Openkin orange', async ({ page }) => {
    await signIn(page, SEED.ana);
    const styles = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return { bg: getComputedStyle(document.body).backgroundColor, tint: root.getPropertyValue('--tint').trim().toLowerCase(), font: getComputedStyle(document.body).fontFamily };
    });
    expect(styles.bg).toBe('rgb(242, 242, 247)');
    expect(styles.tint).toBe('#b4460c');
    expect(styles.font).toMatch(/^-apple-system, BlinkMacSystemFont/);
    expect(styles.font).not.toMatch(/Figtree/i);
  });

  test('no fake status bar or home indicator, and no request to Google Fonts', async ({ page }) => {
    const hosts = new Set<string>();
    page.on('request', (r) => hosts.add(new URL(r.url()).host));
    await signIn(page, SEED.ana);
    await page.goto('/family/rules');
    await expect(page.getByRole('heading', { level: 1, name: 'Family rules' })).toBeVisible();
    expect([...hosts].filter((h) => /fonts\.(googleapis|gstatic)\.com/.test(h))).toEqual([]);
    await expect(page.getByText('9:41', { exact: true })).toHaveCount(0);
    await expect(page.locator('[class*="statusBar" i], [class*="homeIndicator" i], [class*="home-indicator" i]')).toHaveCount(0);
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
