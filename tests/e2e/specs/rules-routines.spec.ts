import { expect, test, type Locator, type Page } from '@playwright/test';
import { signIn } from '../helpers';
import { RAW_KEY, i18nWarnings } from '../quality';
import { RULES_BY_PROJECT, SAVED, childIdByName, childRules, holdRules, openChildTab, phone, restoreChild, seriousViolationsAtEnd, type Project } from '../rules';

/**
 * OK-127 — Rules: bedtime and school routines (PRD FR-23, Q-16, NFR-15, NFR-16, NFR-21; board
 * Rules.dc.html "Bedtime — Every day, 8:30 pm – 7:00 am", "School — Mon – Fri, 8:30 am – 3:00 pm ·
 * Khan Academy allowed"). Each project edits its own child under the rules lock.
 */
/** The family's bedtime start as the row says it: the Morenos set 20:30; the Lees keep the default 21:00. */
const FAMILY_START: Record<Project, string> = { 'desktop-chromium': '8:30 pm', 'iPhone 14': '8:30 pm', 'Pixel 7': '9:00 pm' };
const routine = (panel: Locator, name: string) => panel.getByRole('region', { name, exact: true });
const saveRegion = (panel: Locator) => panel.getByRole('region', { name: 'Save the rules' });
async function save(panel: Locator, child: string) {
  await saveRegion(panel).getByRole('button', { name: 'Save rules' }).click();
  await expect(saveRegion(panel).getByRole('status')).toHaveText(SAVED(child));
}

test.describe('Rules: routines (OK-127)', () => {
  let release: (() => Promise<void>) | undefined;
  test.beforeEach(async () => {
    release = await holdRules();
  });
  test.afterEach(async () => {
    await release?.();
  });

  test('bedtime row, a child’s own bedtime (days and times), the same-time error, then Reset (AC1, AC3–AC6)', async ({ page }, info) => {
    const project = info.project.name as Project;
    const p = RULES_BY_PROJECT[project];
    await signIn(page, p.email);
    await restoreChild(page.request, p.child);
    const id = await childIdByName(page.request, p.child);
    const panel = await openChildTab(page, p.child);
    const bedtime = routine(panel, 'Bedtime');

    // AC1: the board's row, following the family.
    await expect(bedtime).toContainText(`Every day, ${FAMILY_START[project]} – 7:00 am`);
    await expect(bedtime).not.toContainText(`${p.child} differs`);
    await bedtime.getByRole('button', { name: 'Edit Bedtime' }).click();
    // AC5: the calls line (Q-16).
    await expect(bedtime.getByText('Calls always work. Other messaging apps follow the rules unless you add them to always allowed.')).toBeVisible();

    // AC3: an end equal to the start is refused inline, and Save sends nothing.
    const starts = bedtime.getByLabel('Starts', { exact: true });
    const ends = bedtime.getByLabel('Ends', { exact: true });
    await ends.fill(await starts.inputValue());
    await expect(ends).toHaveAttribute('aria-invalid', 'true');
    await expect(ends).toHaveAccessibleDescription('The routine needs an end time different from its start.');
    let puts = 0;
    page.on('request', (r) => {
      if (r.method() === 'PUT' && r.url().includes('/rules')) puts++;
    });
    await saveRegion(panel).getByRole('button', { name: 'Save rules' }).click();
    await expect(ends).toBeFocused();
    expect(puts).toBe(0);
    await expect(saveRegion(panel).getByRole('status')).toHaveText('Unsaved changes.');

    // AC4: the child's own bedtime, 21:30 on school nights only.
    await ends.fill('07:00');
    await expect(ends).not.toHaveAttribute('aria-invalid', 'true');
    await starts.fill('21:30');
    // AC6: the day picker is a group of toggle buttons with aria-pressed.
    const days = bedtime.getByRole('group', { name: 'Days for Bedtime' });
    for (const day of ['Saturday', 'Sunday']) {
      await expect(days.getByRole('button', { name: day })).toHaveAttribute('aria-pressed', 'true');
      await days.getByRole('button', { name: day }).click();
      await expect(days.getByRole('button', { name: day })).toHaveAttribute('aria-pressed', 'false');
    }
    await expect(bedtime).toContainText(`${p.child} differs`);
    await expect(bedtime).toContainText('Mon – Fri, 9:30 pm – 7:00 am');
    await save(panel, p.child);
    const saved = (await childRules(page.request, id)).document.routines as { id: string; start: string; end: string; days: string[] }[];
    expect(saved.find((r) => r.id === 'bedtime')).toMatchObject({ start: '21:30', end: '07:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] });

    // Saved for real; then Reset to family restores the family's bedtime.
    await page.reload();
    const again = routine(page.getByRole('tabpanel', { name: p.child }), 'Bedtime');
    await expect(again).toContainText(`${p.child} differs`);
    await expect(again).toContainText('Mon – Fri, 9:30 pm – 7:00 am');
    expect(await seriousViolationsAtEnd(page)).toEqual([]);
    await again.getByRole('button', { name: 'Reset to family' }).click();
    await expect(again).not.toContainText(`${p.child} differs`);
    await expect(again).toContainText(`Every day, ${FAMILY_START[project]} – 7:00 am`);
    await save(page.getByRole('tabpanel', { name: p.child }), p.child);
    expect((await childRules(page.request, id)).document).not.toHaveProperty('routines');
  });

  test('keyboard only: open Bedtime, turn Sunday off with Space, save, then Reset (shared DoD 5)', async ({ page }, info) => {
    const p = RULES_BY_PROJECT[info.project.name as Project];
    await signIn(page, p.email);
    await restoreChild(page.request, p.child);
    const id = await childIdByName(page.request, p.child);
    const panel = await openChildTab(page, p.child);
    const bedtime = routine(panel, 'Bedtime');
    const edit = bedtime.getByRole('button', { name: 'Edit Bedtime' });
    await tabTo(page, edit);
    expect(await edit.evaluate((b) => getComputedStyle(b).outlineStyle)).not.toBe('none');
    await page.keyboard.press('Enter');
    const sunday = bedtime.getByRole('group', { name: 'Days for Bedtime' }).getByRole('button', { name: 'Sunday' });
    await tabTo(page, sunday);
    if (phone(page)) expect((await sunday.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press('Space');
    await expect(sunday).toHaveAttribute('aria-pressed', 'false');
    const saveButton = saveRegion(panel).getByRole('button', { name: 'Save rules' });
    await tabTo(page, saveButton);
    await page.keyboard.press('Enter');
    await expect(saveRegion(panel).getByRole('status')).toHaveText(SAVED(p.child));
    const saved = (await childRules(page.request, id)).document.routines as { id: string; days: string[] }[];
    expect(saved.find((r) => r.id === 'bedtime')!.days).not.toContain('sun');
    await tabTo(page, bedtime.getByRole('button', { name: 'Reset to family' }));
    await page.keyboard.press('Enter');
    await tabTo(page, saveButton);
    await page.keyboard.press('Enter');
    await expect(saveRegion(panel).getByRole('status')).toHaveText(SAVED(p.child));
    expect((await childRules(page.request, id)).document).not.toHaveProperty('routines');
  });
});

test.describe('Rules: the school row (OK-127 AC2)', () => {
  test('School reads "Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed"', async ({ page }, info) => {
    const p = RULES_BY_PROJECT[info.project.name as Project];
    await signIn(page, p.email);
    const panel = await openChildTab(page, p.child);
    await expect(routine(panel, 'Bedtime')).toBeVisible();
    let school = routine(panel, 'School');
    if ((await school.count()) === 0) {
      // The Lees have no school routine: add one on Ada's tab (not saved).
      await panel.getByLabel('New routine').selectOption({ label: 'School' });
      await panel.getByRole('button', { name: 'Add routine' }).click();
      school = routine(panel, 'School');
      await school.getByRole('textbox', { name: 'Apps allowed during School', exact: true }).fill('Khan Academy');
      await school.getByRole('button', { name: 'Add to Apps allowed during School' }).click();
    }
    await expect(school.getByText('Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed', { exact: true })).toBeVisible();
  });
});

test.describe('Rules: routines in French (OK-127 AC1, AC6)', () => {
  test.use({ locale: 'fr-CA' });
  test('the bedtime row in the fr-CA 24-hour clock, and the editor from the FR catalogue', async ({ page }) => {
    const warnings = i18nWarnings(page);
    await signIn(page, 'ana@morenos.example', 'fr');
    await page.goto('/family/rules');
    const panel = page.getByRole('tabpanel', { name: 'Tout le monde' });
    const bedtime = panel.getByRole('region', { name: 'Bedtime', exact: true });
    // The formatter's own output (shared DoD 4): "20 h 30" and "7 h 00".
    const [start, end] = await page.evaluate(() =>
      [20, 7].map((h) => new Intl.DateTimeFormat('fr-CA', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 5, h, h === 20 ? 30 : 0)))),
    );
    expect(start).toBe('20 h 30');
    await expect(bedtime).toContainText(`Tous les jours, ${start} – ${end}`);
    await bedtime.getByRole('button', { name: 'Modifier Bedtime' }).click();
    await expect(bedtime.getByText('Les appels fonctionnent toujours.', { exact: false })).toBeVisible();
    await expect(bedtime.getByRole('group', { name: 'Jours pour Bedtime' }).getByRole('button', { name: 'lundi' })).toHaveAttribute('aria-pressed', 'true');
    await expect(bedtime.getByLabel('Début', { exact: true })).toHaveValue('20:30');
    const text = await page.getByRole('main').innerText();
    expect(text).not.toMatch(/Every day|Starts|Ends|Calls always/);
    expect(text).not.toMatch(RAW_KEY);
    expect(await seriousViolationsAtEnd(page)).toEqual([]);
    expect(warnings).toEqual([]);
  });
});

/** Presses Tab until `target` has the focus (keyboard only). */
async function tabTo(page: Page, target: Locator, max = 150) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}
