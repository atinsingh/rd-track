import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { RAW_KEY, i18nWarnings, seriousViolations } from '../quality';
import { holdRules } from '../rules';

/**
 * OK-114 — the Rules screen (thin): tabs, the daily budget, a child override (PRD FR-21, FR-22,
 * NFR-15, NFR-16, NFR-21, NFR-22; board Rules.dc.html). Replaces the Batch 2 `test.fixme`s.
 *
 * The three projects run in parallel against one seed, so each changes its own child's rules:
 * Ana edits Maya (desktop), Marc edits Leo (iPhone 14), Jin edits Ada (Pixel 7). Tests that
 * write restore the seed's document first, so a retry starts clean.
 */
type Project = 'desktop-chromium' | 'iPhone 14' | 'Pixel 7';
const BY_PROJECT: Record<Project, { email: string; child: string; kids: string[]; mon: string; sat: string; set: string }> = {
  // Morenos family rules: Mon 1 h 30 … Sat 3 h; Maya differs Mon–Fri (seed).
  'desktop-chromium': { email: SEED.ana, child: 'Maya', kids: ['Maya', 'Leo', 'Sam'], mon: '1 h 30', sat: '3 h', set: '4 h' },
  'iPhone 14': { email: SEED.marc, child: 'Leo', kids: ['Maya', 'Leo', 'Sam'], mon: '1 h 30', sat: '3 h', set: '4 h' },
  // The Lees set no rules: the defaults (Mon 2 h, Sat 4 h).
  'Pixel 7': { email: SEED.jin, child: 'Ada', kids: ['Ada'], mon: '2 h', sat: '4 h', set: '5 h' },
};
/** The web app's own writes carry this header (the API refuses a cross-site write without it). */
const CSRF = { 'x-rd-csrf': '1' };
const SAVED = (name: string) => `Saved. ${name}’s devices will use the new rules within a minute.`;
const phone = (page: Page) => page.viewportSize()!.width < 600;

interface RulesDTO {
  document: { daily_budget?: Record<string, number | null> } & Record<string, unknown>;
  version: number;
}
async function children(request: APIRequestContext): Promise<{ id: string; display_name: string }[]> {
  const body = (await (await request.get('/v1/family/children')).json()) as { id: string; display_name: string }[] | { items: { id: string; display_name: string }[] };
  return Array.isArray(body) ? body : body.items;
}
async function childId(request: APIRequestContext, name: string): Promise<string> {
  return (await children(request)).find((k) => k.display_name === name)!.id;
}
const rulesUrl = (id: string) => `/v1/family/children/${id}/rules`;
async function rulesOf(request: APIRequestContext, id: string): Promise<RulesDTO> {
  return (await (await request.get(rulesUrl(id))).json()) as RulesDTO;
}
/** Puts the child's document back without Saturday and Sunday (the days these tests change). */
async function restoreWeekend(request: APIRequestContext, id: string) {
  const cur = await rulesOf(request, id);
  const days = { ...(cur.document.daily_budget ?? {}) };
  if (!('sat' in days) && !('sun' in days)) return;
  delete days.sat;
  delete days.sun;
  const document = { ...cur.document, daily_budget: days };
  if (Object.keys(days).length === 0) delete document.daily_budget;
  const r = await request.put(rulesUrl(id), { headers: CSRF, data: { rules: document, version: cur.version } });
  expect(r.ok(), await r.text()).toBe(true);
}

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Whose rules' });
const panelOf = (page: Page, name: string) => page.getByRole('tabpanel', { name });
const bars = (panel: Locator) => panel.getByRole('list', { name: 'Daily screen time', exact: true }).getByRole('listitem');
const dayRow = (panel: Locator, day: string) => panel.getByRole('list', { name: 'Daily screen time by day' }).getByRole('listitem').filter({ hasText: day });

/** Presses Tab until `target` has the focus (keyboard only). */
async function tabTo(page: Page, target: Locator, max = 80) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}

test.describe('Rules (OK-114)', () => {
  // The journey and the keyboard test change the same child in one project: one after the other.
  test.describe.configure({ mode: 'serial' });
  // OK-127/OK-128 specs save the same children's rules from the other projects: hold the rules lock.
  let release: (() => Promise<void>) | undefined;
  test.beforeEach(async () => {
    release = await holdRules();
  });
  test.afterEach(async () => {
    await release?.();
  });

  test('tabs per child; a child’s Saturday, No limit, then Reset to family (AC1, AC2, AC3)', async ({ page }, info) => {
    const p = BY_PROJECT[info.project.name as Project];
    await signIn(page, p.email);
    const id = await childId(page.request, p.child);
    await restoreWeekend(page.request, id);
    await page.goto('/family/rules');
    await expect(page.getByRole('heading', { level: 1, name: 'Rules' })).toBeVisible();

    // AC1 as worded: Everyone | Maya | Leo | Sam, the order the children were added (CR1b-9);
    // Mon–Sun bars with values in the catalogue format.
    expect((await children(page.request)).map((k) => k.display_name)).toEqual(p.kids);
    await expect(tabs(page).getByRole('tab')).toHaveText(['Everyone', ...p.kids]);
    await expect(tabs(page).getByRole('tab', { name: 'Everyone' })).toHaveAttribute('aria-selected', 'true');
    const everyone = panelOf(page, 'Everyone');
    await expect(bars(everyone)).toHaveCount(7);
    await expect(bars(everyone).nth(0)).toContainText(p.mon);
    await expect(bars(everyone).nth(5)).toContainText(p.sat);
    await expect(page.getByText('Your children see these rules on their devices, word for word.')).toBeVisible();

    // AC2: the child's tab; Saturday set for them only.
    await tabs(page).getByRole('tab', { name: p.child }).click();
    const panel = panelOf(page, p.child);
    await expect(bars(panel).nth(5)).toContainText(p.sat);
    await panel.getByRole('button', { name: 'Edit daily screen time' }).click();
    await panel.getByRole('combobox', { name: 'Saturday' }).selectOption({ label: p.set });
    const save = panel.getByRole('region', { name: 'Save the rules' });
    await save.getByRole('button', { name: 'Save rules' }).click();
    await expect(save.getByRole('status')).toHaveText(SAVED(p.child));
    await expect(dayRow(panel, 'Saturday')).toContainText(`${p.child} differs`);
    await expect(bars(panel).nth(5)).toContainText(p.set);

    // AC3: No limit saves as no limit and reads "No limit".
    await panel.getByRole('combobox', { name: 'Sunday' }).selectOption({ label: 'No limit' });
    await save.getByRole('button', { name: 'Save rules' }).click();
    await expect(save.getByRole('status')).toHaveText(SAVED(p.child));
    expect((await rulesOf(page.request, id)).document.daily_budget).toMatchObject({ sat: Number.parseInt(p.set) * 60, sun: null });

    // Saved for real: after a reload the same tab opens with the same values.
    await page.reload();
    await expect(tabs(page).getByRole('tab', { name: p.child })).toHaveAttribute('aria-selected', 'true');
    await expect(bars(panelOf(page, p.child)).nth(5)).toContainText(p.set);
    await expect(bars(panelOf(page, p.child)).nth(6)).toContainText('No limit');
    // The badge is shown (and announced in full) without opening the editor.
    await expect(panelOf(page, p.child).getByText(`${p.child} differs from the family rule`).first()).toBeAttached();
    expect(await seriousViolations(page)).toEqual([]);

    // AC2: Reset to family restores the family value and removes the badge.
    const reloaded = panelOf(page, p.child);
    for (const day of ['Saturday', 'Sunday']) await dayRow(reloaded, day).getByRole('button', { name: 'Reset to family' }).click();
    await expect(dayRow(reloaded, 'Saturday')).toHaveCount(0);
    await expect(bars(reloaded).nth(5)).toContainText(p.sat);
    await reloaded.getByRole('region', { name: 'Save the rules' }).getByRole('button', { name: 'Save rules' }).click();
    await expect(reloaded.getByRole('region', { name: 'Save the rules' }).getByRole('status')).toHaveText(SAVED(p.child));
    const after = (await rulesOf(page.request, id)).document.daily_budget ?? {};
    expect(after).not.toHaveProperty('sat');
    expect(after).not.toHaveProperty('sun');
  });

  test('keyboard only: arrow keys between tabs, then set and reset a day (AC7, shared DoD 5)', async ({ page }, info) => {
    const p = BY_PROJECT[info.project.name as Project];
    await signIn(page, p.email);
    const id = await childId(page.request, p.child);
    await restoreWeekend(page.request, id);
    await page.goto('/family/rules');

    const list = tabs(page);
    await tabTo(page, list.getByRole('tab', { name: 'Everyone' }));
    // Only the selected tab is in the Tab order; the arrows move and select.
    await page.keyboard.press('ArrowLeft');
    const last = (await children(page.request)).at(-1)!.display_name;
    await expect(list.getByRole('tab', { name: last })).toBeFocused();
    await expect(list.getByRole('tab', { name: last })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(list.getByRole('tab', { name: 'Everyone' })).toBeFocused();
    for (let i = 0; i <= p.kids.length && !(await list.getByRole('tab', { name: p.child }).evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press('ArrowRight');
    }
    await expect(list.getByRole('tab', { name: p.child })).toHaveAttribute('aria-selected', 'true');
    if (phone(page)) for (const t of await list.getByRole('tab').all()) expect((await t.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    const panel = panelOf(page, p.child);
    await tabTo(page, panel.getByRole('button', { name: 'Edit daily screen time' }));
    await page.keyboard.press('Enter');
    const sat = panel.getByRole('combobox', { name: 'Saturday' });
    await tabTo(page, sat);
    // Type-ahead picks the longest choice, 8 h. End does nothing on a closed <select> in desktop Chromium on macOS.
    await page.keyboard.type('8');
    await expect(sat).toHaveValue('480');
    const saveButton = panel.getByRole('region', { name: 'Save the rules' }).getByRole('button', { name: 'Save rules' });
    await tabTo(page, saveButton);
    expect(await saveButton.evaluate((b) => getComputedStyle(b).outlineStyle)).not.toBe('none');
    expect((await saveButton.boundingBox())!.height).toBeGreaterThanOrEqual(phone(page) ? 44 : 24);
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('region', { name: 'Save the rules' }).getByRole('status')).toHaveText(SAVED(p.child));

    await tabTo(page, dayRow(panel, 'Saturday').getByRole('button', { name: 'Reset to family' }));
    await page.keyboard.press('Enter');
    await tabTo(page, saveButton);
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('region', { name: 'Save the rules' }).getByRole('status')).toHaveText(SAVED(p.child));
    expect((await rulesOf(page.request, id)).document.daily_budget ?? {}).not.toHaveProperty('sat');
  });
});

test.describe('Rules: saving problems (OK-114 AC4, AC5; shared DoD 8)', () => {
  test('a stale save (Marc saved first): the reload prompt, and nothing is overwritten (AC4)', async ({ page, browser }) => {
    const release = await holdRules();
    try {
      await signIn(page, SEED.ana);
      const id = await childId(page.request, 'Sam');
      await page.goto('/family/rules');
      await tabs(page).getByRole('tab', { name: 'Sam' }).click();
      const panel = panelOf(page, 'Sam');
      await panel.getByRole('button', { name: 'Edit daily screen time' }).click();
      const monday = panel.getByRole('combobox', { name: 'Monday' });
      await monday.selectOption({ label: '45 min' });

      // Marc saves Sam's rules first, from his own session (the same rules: only the version moves).
      const marc = await browser.newContext({ baseURL: test.info().project.use.baseURL });
      const mp = await marc.newPage();
      await signIn(mp, SEED.marc);
      let bumped = false;
      for (let i = 0; i < 5 && !bumped; i++) {
        const cur = await rulesOf(mp.request, id);
        bumped = (await mp.request.put(rulesUrl(id), { headers: CSRF, data: { rules: cur.document, version: cur.version } })).ok();
      }
      expect(bumped).toBe(true);
      await marc.close();

      const save = panel.getByRole('region', { name: 'Save the rules' });
      const answer = page.waitForResponse((r) => r.url().endsWith(rulesUrl(id)) && r.request().method() === 'PUT');
      await save.getByRole('button', { name: 'Save rules' }).click();
      expect((await answer).status()).toBe(409);
      // AC4 as worded (CR1b-9): the 409 names who saved first.
      await expect(save.getByRole('alert')).toContainText('These rules changed since you opened them. Reload to see Marc’s changes.');
      // Ana's edit is still there, and Sam's rules were not overwritten.
      await expect(monday).toHaveValue('45');
      expect((await rulesOf(page.request, id)).document.daily_budget ?? {}).not.toHaveProperty('mon');

      await save.getByRole('button', { name: 'Reload' }).click();
      await expect(panelOf(page, 'Sam').getByRole('alert')).toHaveCount(0);
      await expect(bars(panelOf(page, 'Sam')).nth(0)).toContainText('1 h 30');
    } finally {
      await release();
    }
  });

  test('the network fails: "That didn’t work", and the edits are kept (AC5)', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/family/rules');
    const panel = panelOf(page, 'Everyone');
    await panel.getByRole('button', { name: 'Edit daily screen time' }).click();
    const monday = panel.getByRole('combobox', { name: 'Monday' });
    await monday.selectOption({ label: '45 min' });
    const save = panel.getByRole('region', { name: 'Save the rules' });
    for (const fail of ['abort', 503] as const) {
      await page.route('**/v1/family/rules', (r) =>
        r.request().method() !== 'PUT' ? r.continue() : fail === 'abort' ? r.abort('internetdisconnected') : r.fulfill({ status: fail, json: { error: { code: 'unavailable', message: 'x' } } }),
      );
      await save.getByRole('button', { name: 'Save rules' }).click();
      await expect(save.getByRole('alert')).toHaveText('That didn’t work. Nothing changed. Try again in a moment.');
      await expect(monday).toHaveValue('45');
      await expect(save.getByRole('button', { name: 'Save rules' })).toBeEnabled();
      await page.unroute('**/v1/family/rules');
    }
  });
});

test.describe('Rules: a teen’s tab (OK-114 AC8)', () => {
  test('Sam’s budget editor is the same as any child’s', async ({ page }) => {
    await signIn(page, SEED.ana);
    await page.goto('/family/rules');
    await tabs(page).getByRole('tab', { name: 'Sam' }).click();
    const panel = panelOf(page, 'Sam');
    // The seed: Sam differs on Saturday and Sunday (4 h).
    await expect(bars(panel).nth(5)).toContainText('4 h');
    await panel.getByRole('button', { name: 'Edit daily screen time' }).click();
    await expect(panel.getByRole('list', { name: 'Daily screen time by day' }).getByRole('combobox')).toHaveCount(7);
    await expect(dayRow(panel, 'Saturday')).toContainText('Sam differs');
    await expect(dayRow(panel, 'Saturday').getByRole('button', { name: 'Reset to family' })).toBeEnabled();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe('Rules in French (OK-114 AC6)', () => {
  test.use({ locale: 'fr-CA' });
  test('labels, weekdays and durations come from the FR catalogue and locale', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await signIn(page, SEED.ana, 'fr');
    await page.goto('/family/rules');
    await expect(page.getByRole('heading', { level: 1, name: 'Règles' })).toBeVisible();
    const list = page.getByRole('tablist', { name: 'Les règles de qui' });
    const order = (await children(page.request)).map((k) => k.display_name);
    await expect(list.getByRole('tab')).toHaveText(['Tout le monde', ...order]);
    const panel = page.getByRole('tabpanel', { name: 'Tout le monde' });
    const days = panel.getByRole('list', { name: 'Temps d’écran par jour', exact: true }).getByRole('listitem');
    // fr-CA weekday names and the catalogue duration (the formatter's own output).
    const mon = await page.evaluate(() => new Intl.DateTimeFormat('fr-CA', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 5))));
    await expect(days.nth(0)).toContainText(mon);
    await expect(days.nth(0)).toContainText('1 h 30');
    await expect(days.nth(5)).toContainText('3 h');
    await panel.getByRole('button', { name: 'Modifier le temps d’écran par jour' }).click();
    const lundi = panel.getByRole('combobox', { name: /^lundi$/i });
    await expect(lundi.getByRole('option', { name: 'Aucune limite' })).toBeAttached();
    await expect(lundi.getByRole('option', { name: '4 h', exact: true })).toBeAttached();
    const text = await page.getByRole('main').innerText();
    expect(text).not.toMatch(/Everyone|Daily screen time|No limit|Save rules/);
    expect(text).not.toMatch(RAW_KEY);
    expect(await seriousViolations(page)).toEqual([]);
    expect(warnings).toEqual([]);
  });
});
