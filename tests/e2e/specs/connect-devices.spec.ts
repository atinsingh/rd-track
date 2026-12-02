import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations } from '../quality';
import { childIdByName } from '../rules';

/**
 * OK-145 — the Connect devices screen (PRD FR-17, FR-18, FR-1, NFR-15, NFR-16, NFR-21, NFR-22;
 * board ConnectDevices.dc.html). Replaces the Batch 2 `test.fixme`. Read-only against the seed:
 * the device list and the platform flags a test needs are answered by `page.route`.
 */
const phone = (page: Page) => page.viewportSize()!.width < 600;
const options = (page: Page) => page.getByRole('list', { name: 'Ways to connect' });

test.describe('Connect devices (OK-145)', () => {
  test('four device options with their status in the name, and the lines (AC1, AC2, AC6)', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/family/connect');
    await expect(page.getByRole('link', { name: /Mac or Windows computer/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Android phone or tablet, coming soon' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'iPhone or iPad, coming soon' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chromebook, coming later' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'iPhone or iPad, coming soon' })).toHaveAccessibleDescription('Uses Apple Screen Time');
    await expect(page.getByText('One device belongs to one child')).toBeVisible();
    await expect(page.getByText('School-managed computers and tablets can’t be connected.')).toBeVisible();

    // One page per child: Leo's names him.
    const leo = await childIdByName(page.request, 'Leo');
    await page.goto(`/family/connect?child=${leo}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Connect Leo’s devices' })).toBeVisible();
    await expect(page.getByText('Clearkin shows Leo a notice on every device, and they can always open it to see what you see.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Mac or Windows computer, not connected' })).toBeVisible();
    if (phone(page)) for (const o of await options(page).getByRole('listitem').all()) expect((await o.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('the iPhone’s coming-soon detail has the Screen Time copy; keyboard only (AC6, PRD E3)', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/family/connect');
    const iphone = page.getByRole('button', { name: 'iPhone or iPad, coming soon' });
    for (let i = 0; i < 60 && !(await iphone.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(iphone).toBeFocused();
    expect(await iphone.evaluate((b) => getComputedStyle(b).outlineStyle)).not.toBe('none');
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'iPhone or iPad' });
    await expect(sheet).toContainText('Coming soon');
    await expect(sheet).toContainText('Clearkin works through Apple Screen Time.');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(iphone).toBeFocused();
  });

  test('a flag turned on changes the label without a deploy (AC1)', async ({ page }) => {
    await page.route('**/v1/family', async (r) => {
      const res = await r.fetch();
      const body = await res.json();
      await r.fulfill({ response: res, json: { ...body, platforms: { ...body.platforms, android: 'available' } } });
    });
    await signIn(page, SEED.ana);
    await page.goto('/family/connect');
    await expect(page.getByRole('link', { name: 'Android phone or tablet, not connected' })).toHaveAccessibleDescription('From Google Play');
  });

  test('seeded devices: "MacBook online · Windows laptop last seen 2 h ago" (AC3)', async ({ page }) => {
    await signIn(page, SEED.ana);
    const maya = await childIdByName(page.request, 'Maya');
    const now = Date.now();
    await page.route('**/v1/family/devices', async (r) => {
      const res = await r.fetch();
      const body = await res.json();
      const base = { child_id: maya, child_name: 'Maya', removal_protection: 'on', protection: 'protected', effective: 'protected', turned_off_at: null, parent_code: true, removal_allowed_until: null };
      await r.fulfill({
        response: res,
        json: {
          ...body,
          items: [
            { ...base, id: '00000000-0000-4000-8000-0000000000a1', name: 'MacBook', os: 'macos', online: true, last_seen_at: new Date(now - 60_000).toISOString() },
            { ...base, id: '00000000-0000-4000-8000-0000000000a2', name: 'Windows laptop', os: 'windows', online: false, last_seen_at: new Date(now - 2 * 3600_000).toISOString() },
          ],
        },
      });
    });
    await page.goto(`/family/connect?child=${maya}`);
    const computer = page.getByRole('link', { name: 'Mac or Windows computer, connected' });
    await expect(computer).toHaveAccessibleDescription('MacBook online · Windows laptop last seen 2 h ago');
    await expect(computer).toContainText('Connected');
  });

  test('the real seed: Sam’s Windows laptop is connected (AC3)', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto(`/family/connect?child=${await childIdByName(page.request, 'Sam')}`);
    await expect(page.getByRole('link', { name: 'Mac or Windows computer, connected' })).toHaveAccessibleDescription(/^Sam’s Windows laptop (online|last seen|connected)/);
    const dom = await page.locator('body').evaluate((b) => `${b.innerText}\n${b.innerHTML}`);
    for (const s of SEED.samDetail) expect(dom).not.toContain(s);
  });

  test('the computer: download and "Sign in with your browser"; refetch on focus, then every 5 s, shows Connected (AC4)', async ({ page }) => {
    await signIn(page, SEED.ana);
    const leo = await childIdByName(page.request, 'Leo');
    let gets = 0;
    let approved = false;
    await page.route('**/v1/family/devices', async (r) => {
      gets++;
      // The 5 s poll can still be in flight when the test ends: then there is nothing to answer.
      const res = await r.fetch().catch(() => null);
      if (!res) return;
      const body = await res.json().catch(() => null);
      if (!body) return;
      const leoPc = {
        id: '00000000-0000-4000-8000-0000000000b1',
        child_id: leo,
        child_name: 'Leo',
        name: 'Leo’s PC',
        os: 'windows',
        online: true,
        last_seen_at: new Date().toISOString(),
        removal_protection: 'on',
        protection: 'protected',
        effective: 'protected',
        turned_off_at: null,
        parent_code: true,
        removal_allowed_until: null,
      };
      await r.fulfill({ response: res, json: { ...body, items: approved ? [...body.items, leoPc] : body.items } });
    });
    await page.goto(`/family/connect?child=${leo}`);
    await page.getByRole('link', { name: 'Mac or Windows computer, not connected' }).click();
    const steps = page.getByRole('region', { name: 'Connect a Mac or Windows computer' });
    await expect(steps.getByText('Choose Sign in with your browser')).toBeVisible();
    await expect(steps.getByRole('heading', { name: 'Download' })).toBeVisible();

    // A device approved before the page gains focus shows in the first refetch.
    const before = gets;
    approved = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('link', { name: 'Mac or Windows computer, connected' })).toBeVisible({ timeout: 2000 });
    expect(gets).toBeGreaterThanOrEqual(before + 1);
    // While visible it polls every 5 s.
    const polled = gets;
    await expect.poll(() => gets, { timeout: 7000 }).toBeGreaterThan(polled);
  });

  test('setup: "Step 2 of 3", then I’ll do this later → Rules (Step 3 of 3); Today keeps the no-devices state (AC5)', async ({ page }) => {
    await signIn(page, SEED.ana);
    const leo = await childIdByName(page.request, 'Leo');
    await page.goto(`/family/connect?child=${leo}&setup=1`);
    await expect(page.getByText('Step 2 of 3')).toBeVisible();
    await page.getByRole('link', { name: 'I’ll do this later' }).click();
    await expect(page).toHaveURL(new RegExp(`/family/rules\\?child=${leo}&setup=1$`));
    await expect(page.getByText('Step 3 of 3')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Leo' })).toHaveAttribute('aria-selected', 'true');
    await page.goto('/family');
    await expect(page.getByRole('region', { name: 'Leo', exact: true }).getByText('No devices yet. Add Leo’s computer to see today here.')).toBeVisible();
  });
});

test.describe('Connect devices in French (OK-145 AC6)', () => {
  test.use({ locale: 'fr-CA' });
  test('the options and the lines come from the FR catalogue', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await signIn(page, SEED.ana, 'fr');
    await page.goto('/family/connect');
    await expect(page.getByRole('button', { name: 'Téléphone ou tablette Android, bientôt offert' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chromebook, plus tard' })).toBeVisible();
    await expect(page.getByText('Un appareil appartient à un seul enfant.')).toBeVisible();
    const text = await page.getByRole('main').innerText();
    expect(text).not.toMatch(/coming soon|One device|Mac or Windows/i);
    expect(text).not.toMatch(RAW_KEY);
    expect(await seriousViolations(page)).toEqual([]);
    expect(warnings).toEqual([]);
  });
});
