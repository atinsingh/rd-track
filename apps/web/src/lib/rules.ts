import { WEEKDAYS, type FamilyRules, type PartialFamilyRules, type Weekday } from '@openkin/contracts';
import type { ApiError } from './api';
import type { Translate } from './i18n';

/**
 * The Rules screen (OK-114; PRD FR-21, FR-22; board Rules.dc.html): the daily budget per weekday,
 * for the family and for one child. A child's document may set some weekdays only; the others
 * follow the family (OK-112 resolves `daily_budget` one weekday at a time).
 */

/** "2 h", "1 h 30", "1 h 05", "25 min": the catalogue duration format (S2-24, shared DoD 4). */
export function durationText(t: Translate, minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return t('dur.min', { m: rest });
  if (rest === 0) return t('dur.h', { h });
  return t('dur.hm', { h, mm: String(rest).padStart(2, '0') });
}

/** A day's budget as the screen says it: "No limit", "None", or a duration (AC3). */
export function budgetLabel(t: Translate, minutes: number | null): string {
  if (minutes === null) return t('fam.rules.noLimit');
  if (minutes === 0) return t('fam.rules.noScreenTime');
  return durationText(t, minutes);
}

/** The budget in force on `day`: the document's own (null = no limit), else the base's. */
export function dayBudget(doc: PartialFamilyRules, base: FamilyRules, day: Weekday): number | null {
  const own = doc.daily_budget?.[day];
  return own !== undefined ? own : base.daily_budget[day];
}

export interface BudgetDay {
  day: Weekday;
  /** In force for this tab (null = no limit). */
  minutes: number | null;
  /** What the base (the family, for a child) gives this day. */
  familyMinutes: number | null;
  /** The child sets this day themself ("Maya differs"). Never true on the family's own tab. */
  differs: boolean;
}

export function budgetDays(doc: PartialFamilyRules, base: FamilyRules, mode: 'family' | 'child'): BudgetDay[] {
  return WEEKDAYS.map((day) => ({
    day,
    minutes: dayBudget(doc, base, day),
    familyMinutes: base.daily_budget[day],
    differs: mode === 'child' && doc.daily_budget?.[day] !== undefined,
  }));
}

/** The document with `day` set (a copy); the other weekdays are left as they are. */
export function setBudgetDay(doc: PartialFamilyRules, day: Weekday, minutes: number | null): PartialFamilyRules {
  return { ...doc, daily_budget: { ...doc.daily_budget, [day]: minutes } };
}

/** The document without `day`, so it follows the family again ("Reset to family"); a copy. */
export function resetBudgetDay(doc: PartialFamilyRules, day: Weekday): PartialFamilyRules {
  const days = { ...doc.daily_budget };
  delete days[day];
  const next: PartialFamilyRules = { ...doc, daily_budget: days };
  if (Object.keys(days).length === 0) delete next.daily_budget;
  return next;
}

/** The bars' full height: 4 h (the board's scale), or the longest day when longer. */
export function budgetScale(minutes: readonly (number | null)[]): number {
  return Math.max(240, ...minutes.filter((m): m is number => m !== null));
}

/** A bar's height in percent; "no limit" fills it. */
export function barPercent(minutes: number | null, scale: number): number {
  if (minutes === null) return 100;
  return Math.min(100, Math.round((minutes / scale) * 100));
}

/**
 * Why a save failed, when the screen words it itself (shared DoD 8): a stale version asks for a
 * reload; no network or a server failure is "That didn't work". Anything else (a refusal the
 * parent can fix, such as a help line in a block list) is shown as the server words it.
 */
export function rulesSaveProblem(e: ApiError | null | undefined): 'stale' | 'failed' | null {
  if (!e) return null;
  if (e.status === 409 && (e.code === 'stale_revision' || e.code === 'conflict')) return 'stale';
  if (e.status === 0 || e.status >= 500) return 'failed';
  return null;
}

/** Who saved first, when a save was stale: the 409's `updated_by_name` (OK-114 AC4, CR1b-9). */
export function staleSaver(e: ApiError | null | undefined): string | null {
  if (rulesSaveProblem(e) !== 'stale') return null;
  const name = (e!.details as { updated_by_name?: unknown } | undefined)?.updated_by_name;
  return typeof name === 'string' && name ? name : null;
}

/** The tab a key moves to in a tablist of `count` (AC7), or null for any other key. */
export function tabAfterKey(index: number, key: string, count: number): number | null {
  switch (key) {
    case 'ArrowRight':
      return (index + 1) % count;
    case 'ArrowLeft':
      return (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
