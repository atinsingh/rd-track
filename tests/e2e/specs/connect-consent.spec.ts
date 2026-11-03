import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations } from '../quality';
import { childIdByName } from '../rules';

/**
 * OK-146 — Connect devices: consent states (PRD FR-79, NFR-17; ADR-0004; board
 * ConnectDevices.dc.html, the state above the options). The seed's consent is verified, so the
 * other states are answered by `page.route` on `GET /v1/family` (read-only).
 */
type Status = 'none' | 'pending' | 'verified' | 'rejected' | 'revoked';

async function withConsent(page: Page, status: Status, methods = ['stripe_card', 'signed_form']) {
  await page.route(/\/v1\/family$/, async (r) => {
    const res = await r.fetch();
    const body = await res.json();
    await r.fulfill({ response: res, json: { ...body, consent: { status, methods } } });
  });
}

async function openMaya(page: Page, lang: 'en' | 'fr' = 'en') {
  await signIn(page, SEED.ana, lang);
  await page.goto(`/family/connect?child=${await childIdByName(page.request, 'Maya')}`);
}

const consentRegion = (page: Page, name: string | RegExp) => page.getByRole('region', { name });

test.describe('Connect devices: consent states (OK-146)', () => {
  test('none: "Confirm you’re Maya’s parent." with the methods (placeholders), and every option disabled with why (AC1, AC5)', async ({ page }) => {
    await withConsent(page, 'none');
    await openMaya(page);
    const block = consentRegion(page, 'Confirm you’re Maya’s parent.');
    await expect(block).toBeVisible();
    await expect(block.getByRole('heading', { name: 'Confirm you’re Maya’s parent.' })).toBeVisible();
    const methods = block.getByRole('listitem');
    await expect(methods).toHaveCount(2);
    await expect(methods.nth(0)).toContainText('Confirm with a credit card');
    await expect(methods.nth(1)).toContainText('Sign a consent form');
    for (const m of await methods.all()) await expect(m).toContainText('Available in the beta');

    const computer = page.getByRole('button', { name: /^Mac or Windows computer, (not )?connected, .*confirm you’re Maya’s parent/i });
    await expect(computer).toBeDisabled();
    await expect(page.getByRole('link', { name: /Mac or Windows computer/ })).toHaveCount(0);
    for (const label of ['Android phone or tablet', 'iPhone or iPad', 'Chromebook']) {
      await expect(page.getByRole('button', { name: new RegExp(`^${label}, .*confirm you’re Maya’s parent`, 'i') })).toBeDisabled();
    }
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('pending: "We’re checking your consent form. This usually takes 1 business day." (AC2)', async ({ page }) => {
    await withConsent(page, 'pending');
    await openMaya(page);
    const block = consentRegion(page, 'We’re checking your consent form.');
    await expect(block).toBeVisible();
    await expect(block).toContainText('This usually takes 1 business day.');
    await expect(block.getByRole('listitem')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Mac or Windows computer, / })).toBeDisabled();
  });

  for (const status of ['rejected', 'revoked'] as const) {
    test(`${status}: "We couldn’t confirm you’re Maya’s parent. No device can connect until we do", with the methods again (AC3)`, async ({ page }) => {
      await withConsent(page, status);
      await openMaya(page);
      const block = consentRegion(page, 'We couldn’t confirm you’re Maya’s parent.');
      await expect(block).toBeVisible();
      await expect(block).toContainText('No device can connect until we do.');
      await expect(block.getByRole('listitem')).toHaveCount(2);
      await expect(page.getByRole('button', { name: /^Mac or Windows computer, / })).toBeDisabled();
    });
  }

  test('verified (the seed): no consent block, and the computer can be connected (AC4)', async ({ page }) => {
    await openMaya(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Connect Maya’s devices' })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Mac or Windows computer, / })).toBeVisible();
    await expect(page.getByText(/confirm you’re Maya’s parent/i)).toHaveCount(0);
  });
});

test.describe('Consent states in French (OK-146 AC5)', () => {
  test.use({ locale: 'fr-CA' });
  test('the block comes from the FR catalogue', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await withConsent(page, 'none');
    await openMaya(page, 'fr');
    const block = consentRegion(page, 'Confirmez que vous êtes le parent de Maya.');
    await expect(block).toBeVisible();
    await expect(block).toContainText('Offert dans la version bêta');
    expect(await page.getByRole('main').innerText()).not.toMatch(RAW_KEY);
    expect(warnings).toEqual([]);
  });
});
