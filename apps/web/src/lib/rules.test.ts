import { describe, expect, it } from 'vitest';
import { FAMILY_RULE_DEFAULTS, type FamilyRules, type PartialFamilyRules } from '@openkin/contracts';
import { ApiError } from './api';
import { translate, type Translate } from './i18n';
import { barPercent, budgetDays, budgetLabel, budgetScale, dayBudget, durationText, resetBudgetDay, rulesSaveProblem, setBudgetDay, staleSaver, tabAfterKey } from './rules';

/**
 * OK-114 (PRD FR-21, FR-22): the Rules screen's budget logic. The family's rules are the base a
 * child follows; a child's document may set some weekdays only (OK-112 resolves per sub-field).
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const family: FamilyRules = { ...FAMILY_RULE_DEFAULTS, daily_budget: { mon: 90, tue: 90, wed: 90, thu: 90, fri: 120, sat: 180, sun: 150 } };
// The seed: Maya differs on weekdays only.
const maya: PartialFamilyRules = { daily_budget: { mon: 120, tue: 120, wed: 120, thu: 120, fri: 150 } };

describe('durationText: the catalogue duration format (S2-24, shared DoD 4)', () => {
  it('hours, hours and minutes, minutes', () => {
    expect(durationText(en, 120)).toBe('2 h');
    expect(durationText(en, 90)).toBe('1 h 30');
    expect(durationText(en, 65)).toBe('1 h 05');
    expect(durationText(en, 25)).toBe('25 min');
  });
  it('the same shapes from the French catalogue', () => {
    expect(durationText(fr, 240)).toBe('4 h');
    expect(durationText(fr, 90)).toBe('1 h 30');
    expect(durationText(fr, 45)).toBe('45 min');
  });
});

describe('budgetLabel (AC3)', () => {
  it('no limit, none, or a duration', () => {
    expect(budgetLabel(en, null)).toBe('No limit');
    expect(budgetLabel(fr, null)).toBe('Aucune limite');
    expect(budgetLabel(en, 0)).toBe('None');
    expect(budgetLabel(en, 150)).toBe('2 h 30');
  });
});

describe('dayBudget and budgetDays (AC1, AC2)', () => {
  it('a day the document sets wins; others follow the base', () => {
    expect(dayBudget(maya, family, 'mon')).toBe(120);
    expect(dayBudget(maya, family, 'sat')).toBe(180);
  });
  it('"no limit" (null) set by the child is kept, not mistaken for "not set"', () => {
    expect(dayBudget({ daily_budget: { sun: null } }, family, 'sun')).toBeNull();
  });
  it('lists Mon–Sun with the value in force, and which days the child sets', () => {
    const days = budgetDays(maya, family, 'child');
    expect(days.map((d) => d.day)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
    expect(days.map((d) => d.minutes)).toEqual([120, 120, 120, 120, 150, 180, 150]);
    expect(days.filter((d) => d.differs).map((d) => d.day)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(days.find((d) => d.day === 'mon')!.familyMinutes).toBe(90);
  });
  it('the family’s own tab never "differs"', () => {
    expect(budgetDays({ daily_budget: { sat: 60 } }, FAMILY_RULE_DEFAULTS, 'family').some((d) => d.differs)).toBe(false);
  });
});

describe('setBudgetDay and resetBudgetDay (AC2: override one day, reset to the family)', () => {
  it('sets only that weekday, leaving the others to the family', () => {
    const next = setBudgetDay(maya, 'sat', 240);
    expect(next.daily_budget).toEqual({ mon: 120, tue: 120, wed: 120, thu: 120, fri: 150, sat: 240 });
    expect(maya.daily_budget).not.toHaveProperty('sat'); // a copy
  });
  it('sets "no limit" as null (AC3)', () => {
    expect(setBudgetDay({}, 'sun', null)).toEqual({ daily_budget: { sun: null } });
  });
  it('reset removes the weekday; with none left the field goes too', () => {
    expect(resetBudgetDay(setBudgetDay(maya, 'sat', 240), 'sat')).toEqual(maya);
    expect(resetBudgetDay({ daily_budget: { sat: 240 }, allow_requests: false }, 'sat')).toEqual({ allow_requests: false });
  });
});

describe('bars (AC1, AC7)', () => {
  it('scale to 4 h, or to the longest day when longer; no limit fills the bar', () => {
    expect(budgetScale([120, 240, null])).toBe(240);
    expect(budgetScale([120, 480])).toBe(480);
    expect(barPercent(120, 240)).toBe(50);
    expect(barPercent(null, 240)).toBe(100);
    expect(barPercent(0, 240)).toBe(0);
  });
});

describe('staleSaver (AC4; CR1b-9)', () => {
  it('names who saved first, from the 409’s details', () => {
    expect(staleSaver(new ApiError(409, 'stale_revision', 'x', null, { message_key: 'error.stale_revision', updated_by_name: 'Marc' }))).toBe('Marc');
  });
  it('is null without a name, or for another error', () => {
    expect(staleSaver(new ApiError(409, 'stale_revision', 'x', null, { message_key: 'error.stale_revision', updated_by_name: null }))).toBeNull();
    expect(staleSaver(new ApiError(409, 'stale_revision', 'x', null))).toBeNull();
    expect(staleSaver(new ApiError(503, 'unavailable', 'x', null, { updated_by_name: 'Marc' }))).toBeNull();
    expect(staleSaver(null)).toBeNull();
  });
});

describe('rulesSaveProblem (AC4, AC5; shared DoD 8)', () => {
  it('a stale version (409) asks for a reload', () => {
    expect(rulesSaveProblem(new ApiError(409, 'stale_revision', 'x', null))).toBe('stale');
  });
  it('no network, or a server failure, is "That didn’t work"', () => {
    expect(rulesSaveProblem(new ApiError(0, 'network_error', 'x', null))).toBe('failed');
    expect(rulesSaveProblem(new ApiError(503, 'unavailable', 'x', null))).toBe('failed');
  });
  it('a refusal the parent can fix is shown as the server words it', () => {
    expect(rulesSaveProblem(new ApiError(422, 'protected_resource', 'This is a help line.', null))).toBe(null);
    expect(rulesSaveProblem(null)).toBe(null);
  });
});

describe('tabAfterKey (AC7: arrow keys move between tabs)', () => {
  it('right and left wrap; Home and End go to the ends; other keys do nothing', () => {
    expect(tabAfterKey(0, 'ArrowRight', 4)).toBe(1);
    expect(tabAfterKey(3, 'ArrowRight', 4)).toBe(0);
    expect(tabAfterKey(0, 'ArrowLeft', 4)).toBe(3);
    expect(tabAfterKey(2, 'Home', 4)).toBe(0);
    expect(tabAfterKey(1, 'End', 4)).toBe(3);
    expect(tabAfterKey(1, 'Enter', 4)).toBe(null);
  });
});
