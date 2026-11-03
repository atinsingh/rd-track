import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FAMILY_RULE_DEFAULTS, type FamilyRules, type Routine } from '@openkin/contracts';
import { translate, type Translate } from '@/lib/i18n';
import { RoutineRule } from './Routines';

/**
 * OK-127 (PRD FR-23, Q-16, NFR-15, NFR-16; board Rules.dc.html): a routine's row and editor as
 * rendered. The journeys, keyboard, axe and French run in tests/e2e/specs/rules-routines.spec.ts.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const bedtime: Routine = { id: 'bedtime', kind: 'bedtime', name: 'Bedtime', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '20:30', end: '07:00', allow_apps: [] };
const family: FamilyRules = { ...FAMILY_RULE_DEFAULTS, routines: [bedtime] };
const row = (props: Partial<Parameters<typeof RoutineRule>[0]> = {}) =>
  renderToStaticMarkup(<RoutineRule t={en} locale="en-US" routine={bedtime} doc={{}} base={family} mode="family" open={false} onToggle={noop} onChange={noop} {...props} />);

describe('the row (AC1)', () => {
  it('reads "Bedtime — Every day, 8:30 pm – 7:00 am" with Edit', () => {
    const html = row();
    expect(text(html)).toContain('Bedtime');
    expect(text(html)).toContain('Every day, 8:30 pm – 7:00 am');
    expect(html).toContain('aria-label="Edit Bedtime"');
    expect(html).toContain('aria-expanded="false"');
  });

  it('on a child’s tab, a bedtime of her own reads "Maya differs" with Reset to family (AC4)', () => {
    const doc = { routines: [{ ...bedtime, start: '21:00' }] };
    const html = row({ doc, mode: 'child', childName: 'Maya', routine: doc.routines[0] });
    expect(text(html)).toContain('Maya differs');
    expect(text(html)).toContain('Every day, 9:00 pm – 7:00 am');
    expect(text(html)).toContain('Reset to family');
  });
});

describe('the editor (AC3, AC5, AC6)', () => {
  const open = row({ open: true });
  it('has native time inputs labelled Starts and Ends', () => {
    expect((open.match(/type="time"/g) ?? []).length).toBe(2);
    expect(text(open)).toMatch(/Starts.*Ends/);
  });

  it('has a day picker: a group of toggle buttons with aria-pressed and full day names', () => {
    expect(open).toMatch(/role="group"[^>]*aria-label="Days for Bedtime"|aria-label="Days for Bedtime"[^>]*role="group"/);
    expect((open.match(/aria-pressed="true"/g) ?? []).length).toBe(7);
    // Named by the full day in its content, shown short (no aria-label: FR "lun." isn't in "lundi").
    expect(open).toMatch(/aria-pressed="true"[^>]*><span aria-hidden="true">Mon<\/span><span class="visually-hidden">Monday<\/span>/);
  });

  it('says calls always work (Q-16)', () => {
    expect(text(open)).toContain('Calls always work. Other messaging apps follow the rules unless you add them to always allowed.');
  });

  it('lists the apps allowed during it', () => {
    expect(open).toMatch(/<ul[^>]*aria-label="Apps allowed during Bedtime"/);
  });

  it('an end equal to the start: the inline error on Ends, linked with aria-describedby', () => {
    const html = row({ open: true, routine: { ...bedtime, end: '20:30' } });
    expect(text(html)).toContain('The routine needs an end time different from its start.');
    const ends = /<input[^>]*type="time"[^>]*aria-invalid="true"[^>]*>|<input[^>]*aria-invalid="true"[^>]*type="time"[^>]*>/.exec(html)?.[0];
    expect(ends).toBeTruthy();
    expect(ends).toMatch(/aria-describedby="[^"]*-err"/);
  });

  it('is in French', () => {
    const html = renderToStaticMarkup(<RoutineRule t={fr} locale="fr-CA" routine={bedtime} doc={{}} base={family} mode="family" open onToggle={noop} onChange={noop} />);
    expect(text(html)).toContain('Tous les jours, 20 h 30 – 7 h 00');
    expect(text(html)).toContain('Les appels fonctionnent toujours.');
    expect(text(html)).not.toMatch(/Every day|Starts|Ends|Calls always/);
  });
});
