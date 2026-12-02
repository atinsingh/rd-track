import { expect, test, type Locator, type Page } from '@playwright/test';
import { signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, sql } from '../quality';
import { RULES_BY_PROJECT, SAVED, childIdByName, childRules, holdRules, openChildTab, phone, restoreChild, seriousViolationsAtEnd, type Project } from '../rules';

/**
 * OK-128 — Rules: web rules and always-allowed apps (PRD FR-25, FR-26, FR-77, NFR-15, NFR-16,
 * NFR-21; board Rules.dc.html "Websites", "Apps"). Each project edits its own child (Ana–Maya,
 * Marc–Leo, Jin–Ada) under the rules lock, and puts the seed's document back first.
 */
const websites = (panel: Locator) => panel.getByRole('region', { name: 'Websites' });
const apps = (panel: Locator) => panel.getByRole('region', { name: 'Apps', exact: true });
const saveRegion = (panel: Locator) => panel.getByRole('region', { name: 'Save the rules' });
async function save(panel: Locator, child: string) {
  await saveRegion(panel).getByRole('button', { name: 'Save rules' }).click();
  await expect(saveRegion(panel).getByRole('status')).toHaveText(SAVED(child));
}
async function addTo(region: Locator, list: string, value: string) {
  await region.getByRole('textbox', { name: list, exact: true }).fill(value);
  await region.getByRole('button', { name: `Add to ${list}` }).click();
}
const itemsOf = (region: Locator, list: string) => region.getByRole('list', { name: list, exact: true }).getByRole('listitem');

test.describe('Rules: websites (OK-128 AC1–AC4, AC7)', () => {
  let release: (() => Promise<void>) | undefined;
  test.beforeEach(async () => {
    release = await holdRules();
  });
  test.afterEach(async () => {
    await release?.();
  });

  test('categories, a pasted link, a non-domain and 501 sites; the row reads the board’s summary', async ({ page }, info) => {
    const p = RULES_BY_PROJECT[info.project.name as Project];
    await signIn(page, p.email);
    await restoreChild(page.request, p.child);
    const id = await childIdByName(page.request, p.child);
    const familyAllowed = (await childRules(page.request, id)).resolved.web.allowed_domains as string[];
    const panel = await openChildTab(page, p.child);
    const web = websites(panel);

    // The board's row, following the family; never "blocked" before the filter is in force (OK-1001).
    await expect(web).toContainText('Adult sites: not blocked yet · SafeSearch on');
    await expect(web).not.toContainText(`${p.child} differs`);
    const edit = web.getByRole('button', { name: 'Edit websites' });
    await expect(edit).toHaveAttribute('aria-expanded', 'false');
    await edit.click();
    await expect(edit).toHaveAttribute('aria-expanded', 'true');

    // AC1: the categories (three from the family filter, gambling and social media from Clearkin's lists) and SafeSearch.
    for (const name of ['Adult sites', 'Malware', 'Phishing', 'Gambling sites']) await expect(web.getByRole('checkbox', { name })).toBeChecked();
    await expect(web.getByRole('checkbox', { name: 'Turn on SafeSearch' })).toBeChecked();
    // OK-1001: social media is the one category off by default.
    await expect(web.getByRole('checkbox', { name: 'Social media' })).not.toBeChecked();
    await web.getByRole('checkbox', { name: 'Gambling sites' }).uncheck();
    await expect(web).toContainText(`${p.child} differs`);
    await expect(web).toContainText('Gambling sites allowed');

    // AC2: words that aren't a domain are refused inline, with the error linked to the field.
    const allowed = 'Sites always allowed';
    await addTo(web, allowed, 'khan academy');
    const field = web.getByRole('textbox', { name: allowed, exact: true });
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription(/Use a domain such as example\.com\./);
    // A pasted link is kept as its domain, and the addition is announced.
    await addTo(web, allowed, 'https://scratch.mit.edu/projects/1');
    await expect(itemsOf(web, allowed).filter({ hasText: 'scratch.mit.edu' })).toHaveCount(1);
    await expect(web.getByRole('status').filter({ hasText: 'Added scratch.mit.edu' })).toBeAttached();
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');

    // AC4: 501 sites are refused, and nothing is added.
    const blocked = 'Sites that aren’t allowed';
    await addTo(web, blocked, Array.from({ length: 501 }, (_, i) => `site${i}.example`).join(' '));
    await expect(web.getByText('You can add up to 500 sites.')).toBeVisible();
    await expect(itemsOf(web, blocked)).toHaveCount(0);

    expect(await seriousViolationsAtEnd(page)).toEqual([]);
    await save(panel, p.child);
    const saved = await childRules(page.request, id);
    expect(saved.document.web).toEqual({ block_gambling: false, allowed_domains: [...familyAllowed, 'scratch.mit.edu'] });

    // Removing announces it; Reset to family drops every web setting of the child's.
    await itemsOf(web, allowed).filter({ hasText: 'scratch.mit.edu' }).getByRole('button', { name: 'Remove scratch.mit.edu' }).click();
    await expect(web.getByRole('status').filter({ hasText: 'Removed scratch.mit.edu' })).toBeAttached();
    await web.getByRole('button', { name: 'Reset to family' }).click();
    await expect(web).not.toContainText(`${p.child} differs`);
    await save(panel, p.child);
    expect((await childRules(page.request, id)).document).not.toHaveProperty('web');
  });

  test('a help line in the blocked sites: the help-line message inline, nothing added (AC3, FR-77)', async ({ page }, info) => {
    const p = RULES_BY_PROJECT[info.project.name as Project];
    await signIn(page, p.email);
    const panel = await openChildTab(page, p.child);
    const web = websites(panel);
    await web.getByRole('button', { name: 'Edit websites' }).click();
    await addTo(web, 'Sites that aren’t allowed', 'kidshelpphone.ca/chat');
    await expect(web.getByText('This is a help line. Clearkin keeps help lines open for every child.')).toBeVisible();
    await expect(itemsOf(web, 'Sites that aren’t allowed')).toHaveCount(0);
    await expect(saveRegion(panel).getByRole('status')).toHaveText('All changes saved.');
  });

  test('keyboard only: open Websites, turn SafeSearch off, save, then Reset to family (shared DoD 5)', async ({ page }, info) => {
    const p = RULES_BY_PROJECT[info.project.name as Project];
    await signIn(page, p.email);
    await restoreChild(page.request, p.child);
    const id = await childIdByName(page.request, p.child);
    const panel = await openChildTab(page, p.child);
    const web = websites(panel);
    const edit = web.getByRole('button', { name: 'Edit websites' });
    await tabTo(page, edit);
    expect(await edit.evaluate((b) => getComputedStyle(b).outlineStyle)).not.toBe('none');
    if (phone(page)) expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press('Enter');
    await tabTo(page, web.getByRole('checkbox', { name: 'Turn on SafeSearch' }));
    await page.keyboard.press('Space');
    const add = web.getByRole('button', { name: 'Add to Sites always allowed' });
    if (phone(page)) expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const saveButton = saveRegion(panel).getByRole('button', { name: 'Save rules' });
    await tabTo(page, saveButton);
    await page.keyboard.press('Enter');
    await expect(saveRegion(panel).getByRole('status')).toHaveText(SAVED(p.child));
    expect((await childRules(page.request, id)).document.web).toEqual({ safe_search: false });
    await tabTo(page, web.getByRole('button', { name: 'Reset to family' }));
    await page.keyboard.press('Enter');
    await tabTo(page, saveButton);
    await page.keyboard.press('Enter');
    await expect(saveRegion(panel).getByRole('status')).toHaveText(SAVED(p.child));
    expect((await childRules(page.request, id)).document).not.toHaveProperty('web');
  });
});

test.describe('Rules: always-allowed apps and grants (OK-128 AC5, AC6)', () => {
  let release: (() => Promise<void>) | undefined;
  test.beforeEach(async () => {
    release = await holdRules();
  });
  test.afterEach(async () => {
    await release?.();
  });

  test('Khan Academy always allowed shows in the Apps row; a blocked app can’t be always allowed', async ({ page }, info) => {
    const p = RULES_BY_PROJECT[info.project.name as Project];
    await signIn(page, p.email);
    await restoreChild(page.request, p.child);
    const id = await childIdByName(page.request, p.child);
    const panel = await openChildTab(page, p.child);
    const region = apps(panel);
    await region.getByRole('button', { name: 'Edit apps' }).click();

    await addTo(region, 'Always allowed apps', 'Khan Academy');
    await expect(itemsOf(region, 'Always allowed apps')).toHaveText(['Khan Academy']);
    await expect(region).toContainText('Khan Academy always allowed');
    await expect(region).toContainText(`${p.child} differs`);
    await save(panel, p.child);
    expect((await childRules(page.request, id)).document.always_allowed_apps).toEqual(['org.khanacademy.app']);

    // AC5: Roblox is blocked, so it can't also be always allowed (the 422 rule_conflict's words).
    await addTo(region, 'Apps that aren’t allowed', 'Roblox');
    await addTo(region, 'Always allowed apps', 'Roblox');
    const field = region.getByRole('textbox', { name: 'Always allowed apps', exact: true });
    await expect(field).toHaveAccessibleDescription(/Roblox is blocked\. Remove it from blocked apps first\./);
    await expect(itemsOf(region, 'Always allowed apps')).toHaveText(['Khan Academy']);
    expect(await seriousViolationsAtEnd(page)).toEqual([]);

    await region.getByRole('button', { name: 'Reset to family' }).click();
    await save(panel, p.child);
    await restoreChild(page.request, p.child);
  });

  test('“Allowed after <child> asked”: Remove deletes the grant (204)', async ({ page }, info) => {
    const p = RULES_BY_PROJECT[info.project.name as Project];
    await signIn(page, p.email);
    const id = await childIdByName(page.request, p.child);
    await sql(`UPDATE rule_grants SET revoked_at = now() WHERE child_id = $1 AND target = 'scratch.mit.edu' AND revoked_at IS NULL`, [id]);
    await sql(`INSERT INTO rule_grants (organization_id, child_id, kind, target) SELECT organization_id, id, 'domain', 'scratch.mit.edu' FROM users WHERE id = $1`, [id]);
    const panel = await openChildTab(page, p.child);
    const grants = panel.getByRole('region', { name: `Allowed after ${p.child} asked` });
    await expect(grants.getByRole('listitem').filter({ hasText: 'scratch.mit.edu' })).toBeVisible();
    const removed = page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/grants\//.test(r.url()));
    await grants.getByRole('button', { name: 'Remove scratch.mit.edu' }).click();
    expect((await removed).status()).toBe(204);
    await expect(panel.getByText('scratch.mit.edu')).toHaveCount(0);
    expect((await childRules(page.request, id)).grants.map((g) => g.target)).not.toContain('scratch.mit.edu');
  });
});

test.describe('Rules: websites in French (OK-128 AC7)', () => {
  test.use({ locale: 'fr-CA' });
  test('the row, the categories and the inline error come from the FR catalogue', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await signIn(page, 'jin@lees.example', 'fr');
    await page.goto('/family/rules');
    const panel = page.getByRole('tabpanel', { name: 'Tout le monde' });
    const web = panel.getByRole('region', { name: 'Sites Web' });
    await expect(web).toContainText('Sites pour adultes : pas encore bloqués · SafeSearch activé');
    await web.getByRole('button', { name: 'Modifier les sites Web' }).click();
    await expect(web.getByRole('checkbox', { name: 'Sites de jeux d’argent' })).toBeChecked();
    await web.getByRole('textbox', { name: 'Sites toujours permis', exact: true }).fill('khan academy');
    await web.getByRole('button', { name: 'Ajouter à Sites toujours permis' }).click();
    await expect(web.getByText('Utilisez un domaine comme exemple.com.')).toBeVisible();
    const text = await page.getByRole('main').innerText();
    expect(text).not.toMatch(/Adult sites|Always allowed|Websites|Edit/);
    expect(text).not.toMatch(RAW_KEY);
    expect(await seriousViolationsAtEnd(page)).toEqual([]);
    expect(warnings).toEqual([]);
  });
});

/** Presses Tab until `target` has the focus (keyboard only). */
async function tabTo(page: Page, target: Locator, max = 120) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}
