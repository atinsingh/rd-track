import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations } from '../quality';
import { CSRF, holdRules } from '../rules';

/**
 * OK-141 — Add a child (PRD FR-13, FR-4, NFR-15, NFR-16, NFR-22; board AddChild.dc.html): Step 1
 * of 3, the live hints about teen settings where the child lives, the under-18 and five-children
 * rules, and Continue to Connect <Name>'s devices (Step 2 of 3, OK-145). The page's clock is fixed
 * on 3 Nov 2026, so the ages read as on the board. Only the save test writes: it adds a child to
 * the Lees (Jin) and removes them again, holding the rules lock (the rules specs list the Lees'
 * children under it).
 */
const NOW = new Date('2026-11-03T15:00:00-05:00');
const hints = (page: Page) => page.locator('[aria-live="polite"]').filter({ hasText: /teen|ado/ });

async function open(page: Page, email = SEED.ana, lang: 'en' | 'fr' = 'en') {
  await page.clock.setFixedTime(NOW);
  await signIn(page, email, lang);
  await page.goto('/family/children/new');
}

async function fill(page: Page, f: { name: string; month: string; year: string; place?: string }) {
  await page.getByLabel('First name or nickname').fill(f.name);
  await page.getByLabel('Birth month').selectOption({ label: f.month });
  await page.getByLabel('Year').selectOption(f.year);
  if (f.place) await page.getByLabel(`Where ${f.name} lives`).selectOption({ label: f.place });
}

test.describe('Add a child (OK-141)', () => {
  test('Step 1 of 3; the hints for Maya in Québec, then Ontario without a reload; Sam already a teen (AC1–AC3, AC8)', async ({ page }) => {
    await open(page);
    const form = page.getByRole('form', { name: 'Add a child' });
    await expect(form).toHaveAccessibleDescription('Step 1 of 3');
    await expect(page.getByText('We ask for the birth month only, to know when their rules can grow up with them.')).toBeVisible();

    await fill(page, { name: 'Maya', month: 'May', year: '2014', place: 'Québec' });
    await expect(page.getByText('In Québec, teen settings start at 14.')).toBeVisible();
    await expect(page.getByText('Maya is 12. At 14 (the age in Québec) Maya gets teen settings: you see less detail, and they can suggest rule changes.')).toBeVisible();
    await expect(hints(page).first()).toBeAttached();

    await page.getByLabel('Where Maya lives').selectOption({ label: 'Ontario' });
    await expect(page.getByText('In Ontario, teen settings start at 13.')).toBeVisible();
    await expect(page.getByText(/At 13 \(the age in Ontario\) Maya gets teen settings/)).toBeVisible();

    await page.getByLabel('First name or nickname').fill('Sam');
    await page.getByLabel('Year').selectOption('2011');
    await expect(page.getByText('Sam is 15, so Sam has teen settings: you see time by category only.')).toBeVisible();

    await expect(page.getByRole('radio', { name: 'Amber' })).toBeChecked();
    await page.getByRole('radio', { name: 'Teal' }).check();
    await expect(page.getByRole('radio', { name: 'Teal' })).toBeChecked();
    // axe at the top of the page: scrolled half way, the sticky bar overlays a field's 44 px row.
    await page.evaluate(() => {
      for (const el of [document.scrollingElement, ...document.querySelectorAll('main, [data-scroll]')]) if (el) el.scrollTop = 0;
      window.scrollTo(0, 0);
    });
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('18 or older: "Clearkin is for children under 18." and Continue is disabled (AC4)', async ({ page }) => {
    await open(page);
    await fill(page, { name: 'Léa', month: 'January', year: '2008' });
    await expect(page.getByText('Clearkin is for children under 18.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await expect(page.getByLabel('Year')).toHaveAccessibleDescription(/Clearkin is for children under 18\./);
  });

  test('a sixth child: "You can add up to 5 children." and nothing is sent (AC5)', async ({ page }) => {
    let posts = 0;
    await page.route('**/v1/family/children', async (r) => {
      if (r.request().method() === 'POST') {
        posts++;
        return r.fulfill({ status: 409, json: { error: { code: 'family_full', message: 'A family can have up to 5 children.' } } });
      }
      const res = await r.fetch();
      const body = await res.json();
      const items = body.items ?? body;
      const five = [...items, ...items, ...items].slice(0, 5).map((c: { id: string }, i: number) => ({ ...c, id: `${c.id.slice(0, -1)}${i}` }));
      return r.fulfill({ response: res, json: Array.isArray(body) ? five : { ...body, items: five } });
    });
    await open(page);
    await expect(page.getByText('You can add up to 5 children.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(posts).toBe(0);
  });

  test('an empty name: the error is linked to the field and focus goes to it (AC8)', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Continue' }).click();
    const name = page.getByLabel('First name or nickname');
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(name).toHaveAccessibleDescription(/Enter a first name or nickname\./);
  });

  test('the language defaults to the parent’s and offers English and Français (AC7)', async ({ page }) => {
    await open(page);
    const language = page.getByLabel('Language');
    await expect(language).toHaveValue('en-CA');
    await expect(language.locator('option')).toHaveText(['English', 'Français']);
  });

  test('Continue saves the child and lands on Connect <Name>’s devices, Step 2 of 3 (AC6)', async ({ page }) => {
    const release = await holdRules();
    let id: string | null = null;
    try {
      await open(page, SEED.jin);
      await fill(page, { name: 'Noa', month: 'January', year: '2017', place: 'Québec' });
      await page.getByRole('radio', { name: 'Teal' }).check();
      const created = page.waitForResponse((r) => r.url().endsWith('/v1/family/children') && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'Continue' }).click();
      const res = await created;
      expect(res.status()).toBe(201);
      const child = (await res.json()) as { id: string; jurisdiction: string; language: string; color: string };
      id = child.id;
      expect(child).toMatchObject({ jurisdiction: 'CA-QC', language: 'en-CA', color: 'teal' });
      await page.waitForURL(`**/family/connect?child=${id}&setup=1`);
      await expect(page.getByRole('heading', { level: 1, name: 'Connect Noa’s devices' })).toBeVisible();
      await expect(page.getByText('Step 2 of 3')).toBeVisible();
    } finally {
      if (id) {
        const r = await page.request.delete(`/v1/family/children/${id}`, { headers: CSRF, data: { confirm_name: 'Noa' } });
        expect(r.status()).toBe(204);
      }
      await release();
    }
  });
});

test.describe('Add a child in French (OK-141 AC8)', () => {
  test.use({ locale: 'fr-CA' });
  test('the hints and the labels come from the FR catalogue', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await open(page, SEED.ana, 'fr');
    await expect(page.getByRole('form', { name: 'Ajouter un enfant' })).toHaveAccessibleDescription('Étape 1 sur 3');
    await page.getByLabel('Prénom ou surnom').fill('Maya');
    await page.getByLabel('Mois de naissance').selectOption({ label: 'mai' });
    await page.getByLabel('Année').selectOption('2014');
    await page.getByLabel('Où vit Maya').selectOption({ label: 'Québec' });
    await expect(page.getByText('Au Québec, les réglages ado commencent à 14 ans.')).toBeVisible();
    await expect(page.getByText(/Maya a 12 ans\. À 14 ans \(l’âge au Québec\), Maya aura les réglages ado/)).toBeVisible();
    await expect(page.getByLabel('Langue')).toHaveValue('fr-CA');
    expect(await page.getByRole('main').innerText()).not.toMatch(RAW_KEY);
    expect(warnings).toEqual([]);
  });
});
