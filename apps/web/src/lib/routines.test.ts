import { describe, expect, it } from 'vitest';
import { FAMILY_RULE_DEFAULTS, type FamilyRules, type Routine } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import { addRoutine, clockLabel, daysLabel, removeRoutine, resetRoutine, routineDiffers, routineProblem, routineSummary, toggleDay, updateRoutine } from './routines';

/**
 * OK-127 (PRD FR-23, NFR-16; board Rules.dc.html "Bedtime — Every day, 8:30 pm – 7:00 am",
 * "School — Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed"): the routine rows' words in
 * EN and FR, the end-equals-start check, and a child's override of one routine with Reset.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const bedtime: Routine = { id: 'bedtime', kind: 'bedtime', name: 'Bedtime', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '20:30', end: '07:00', allow_apps: [] };
const school: Routine = { id: 'school', kind: 'school', name: 'School', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '08:30', end: '15:00', allow_apps: ['org.khanacademy.app'] };
const family: FamilyRules = { ...FAMILY_RULE_DEFAULTS, routines: [bedtime, school] };

describe('the rows (AC1, AC2)', () => {
  it('Bedtime reads "Every day, 8:30 pm – 7:00 am" in English', () => {
    expect(routineSummary(en, bedtime, 'en-US')).toBe('Every day, 8:30 pm – 7:00 am');
    expect(routineSummary(en, bedtime, 'en-CA')).toBe('Every day, 8:30 pm – 7:00 am');
  });

  it('School reads "Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed"', () => {
    expect(routineSummary(en, school, 'en-US')).toBe('Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed');
  });

  it('French uses the 24-hour clock of the fr-CA formatter', () => {
    const f = (h: number, m: number) => new Intl.DateTimeFormat('fr-CA', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 5, h, m)));
    expect(clockLabel('20:30', 'fr-CA')).toBe(f(20, 30));
    expect(clockLabel('20:30', 'fr-CA')).toBe('20 h 30');
    expect(routineSummary(fr, bedtime, 'fr-CA')).toBe(`Tous les jours, ${f(20, 30)} – ${f(7, 0)}`);
    expect(routineSummary(fr, school, 'fr-CA')).toMatch(/^lun\. – ven\., 8 h 30 – 15 h 00 · Khan Academy permise?$/);
  });

  it('names the days: every day, a run, a weekend, or a list', () => {
    expect(daysLabel(en, bedtime.days, 'en-US')).toBe('Every day');
    expect(daysLabel(en, ['mon', 'tue', 'wed'], 'en-US')).toBe('Mon – Wed');
    expect(daysLabel(en, ['sat', 'sun'], 'en-US')).toBe('Sat, Sun');
    expect(daysLabel(en, ['sun', 'mon', 'wed'], 'en-US')).toBe('Mon, Wed, Sun');
  });
});

describe('an end time equal to the start (AC3)', () => {
  it('is a problem, worded on the end field', () => {
    expect(routineProblem({ ...bedtime, end: '20:30' })).toBe('sameTimes');
    expect(routineProblem(bedtime)).toBeNull();
    expect(en('fam.routine.sameTimes')).toBe('The routine needs an end time different from its start.');
  });
});

describe('a child’s bedtime (AC4: "Maya differs", Reset to family)', () => {
  it('editing one routine on a child’s tab sets the routines for the child; that routine differs, the others don’t', () => {
    const doc = updateRoutine({}, family, 'bedtime', { start: '21:00' });
    expect(doc.routines?.map((r) => `${r.id} ${r.start}`)).toEqual(['bedtime 21:00', 'school 08:30']);
    expect(routineDiffers(doc, family, 'bedtime')).toBe(true);
    expect(routineDiffers(doc, family, 'school')).toBe(false);
    expect(routineDiffers({}, family, 'bedtime')).toBe(false);
  });

  it('Reset restores the family’s bedtime, and the field once nothing differs', () => {
    const doc = updateRoutine({ allow_requests: false }, family, 'bedtime', { start: '21:00' });
    expect(resetRoutine(doc, family, 'bedtime')).toEqual({ allow_requests: false });
    const two = updateRoutine(doc, family, 'school', { end: '15:30' });
    expect(resetRoutine(two, family, 'bedtime').routines?.map((r) => `${r.id} ${r.start}-${r.end}`)).toEqual(['bedtime 20:30-07:00', 'school 08:30-15:30']);
  });

  it('a routine only the child has differs, and Reset removes it', () => {
    const doc = addRoutine({}, family, 'homework', 'Homework');
    const id = doc.routines!.at(-1)!.id;
    expect(routineDiffers(doc, family, id)).toBe(true);
    expect(resetRoutine(doc, family, id)).toEqual({});
    expect(removeRoutine(doc, family, id)).toEqual({});
  });
});

describe('the day picker (AC6)', () => {
  it('toggles a day, keeps the week’s order, and never leaves a routine without days', () => {
    expect(toggleDay(school, 'sat').days).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
    expect(toggleDay(school, 'mon').days).toEqual(['tue', 'wed', 'thu', 'fri']);
    expect(toggleDay({ ...school, days: ['mon'] }, 'mon').days).toEqual(['mon']);
  });
});
