import type { AppRuleNote, ChildDayDTO, ChildDeviceLine } from '@openkin/contracts';
import type { MessageKey, Translate } from './i18n';
import { currentLocale } from './locale';
import { durationText } from './rules';
import { dateInTz, formatDateTime, formatTime } from './time';
import { longDuration } from './today';

/**
 * A child's day (OK-131; FR-32, FR-5; board ChildDay.dc.html), from `GET /v1/family/children/:id/day`
 * (OK-130). Pure, so the words are unit-tested. The server shapes the day by tier: a teen's has
 * categories and rule counts, never an app; nothing here adds what the DTO lacks.
 */

export const dayTitle = (t: Translate, name: string): string => t('fam.day.title', { name });

/** That day's budget with its bonus; null = no limit. */
export const dayBudgetMinutes = (day: Pick<ChildDayDTO, 'budget'>): number | null =>
  day.budget.minutes === null ? null : day.budget.minutes + day.budget.bonus_minutes;

/** "2 h 35 of 3 h"; without a limit, "2 h 35 · No limit today". */
export function screenTimeText(t: Translate, day: Pick<ChildDayDTO, 'budget' | 'screen_time'>): string {
  const budget = dayBudgetMinutes(day);
  const used = durationText(t, day.screen_time);
  return budget === null ? t('fam.day.noLimit', { used }) : t('fam.day.of', { used, budget: durationText(t, budget) });
}

export interface DayMeter {
  max: number;
  now: number;
  valueText: string;
}

/** The screen-time meter (role="meter"): time used against the budget, with its text value; null without a limit. */
export function dayMeter(t: Translate, day: Pick<ChildDayDTO, 'budget' | 'screen_time'>): DayMeter | null {
  const max = dayBudgetMinutes(day);
  if (max === null) return null;
  return { max, now: Math.min(max, day.screen_time), valueText: t('fam.day.meterText', { used: longDuration(t, day.screen_time), budget: longDuration(t, max) }) };
}

/** "Limit 1 h 30 a day", "Always allowed", "Not allowed"; null when no rule names the app. */
export function ruleNoteText(t: Translate, note: AppRuleNote | null): string | null {
  if (!note) return null;
  switch (note.kind) {
    case 'limit':
      return t('fam.day.note.limit', { time: durationText(t, note.minutes) });
    case 'always_allowed':
      return t('fam.day.note.always');
    case 'blocked':
      return t('fam.day.note.blocked');
  }
}

/** One device: "MacBook online", "iPhone last seen 4 min ago", "… at 9:05", "… not seen yet". */
export function deviceSeen(t: Translate, d: ChildDeviceLine, tz: string, now: number = Date.now()): string {
  if (d.online) return t('fam.day.deviceOnline', { device: d.name });
  if (!d.last_seen_at) return t('fam.day.notSeen', { device: d.name });
  const ms = Date.parse(d.last_seen_at);
  const mins = Math.floor((now - ms) / 60_000);
  if (mins >= 0 && mins < 60) return t('fam.day.seenMinutes', { device: d.name, n: Math.max(1, mins) });
  if (dateInTz(ms, tz) === dateInTz(now, tz)) return t('fam.day.seenAt', { device: d.name, time: formatTime(ms, tz) });
  return t('fam.day.seenOn', { device: d.name, when: formatDateTime(d.last_seen_at, tz) });
}

/** "MacBook online · iPhone last seen 4 min ago"; empty without a device. */
export const dayDevicesLine = (t: Translate, devices: readonly ChildDeviceLine[], tz: string, now: number = Date.now()): string =>
  devices.map((d) => deviceSeen(t, d, tz, now)).join(' · ');

const plural = (t: Translate, n: number, key: 'fam.day.teenBlocked' | 'fam.day.teenAlways'): string =>
  t(`${key}.${new Intl.PluralRules(currentLocale()).select(n) === 'one' ? 'one' : 'other'}` as MessageKey, { n });

/** A teen's rules on the day: which categories have a limit, how many apps are blocked or always allowed (no app, no minutes). */
export function teenRuleLines(t: Translate, rules: Extract<ChildDayDTO, { tier: 'category' }>['rules']): string[] {
  const out = rules.limits.map((l) => t('fam.day.teenLimit', { category: t(`fam.category.${l.category}` as MessageKey) }));
  if (rules.blocked_count) out.push(plural(t, rules.blocked_count, 'fam.day.teenBlocked'));
  if (rules.always_allowed_count) out.push(plural(t, rules.always_allowed_count, 'fam.day.teenAlways'));
  return out;
}

/** Nothing used that day: no time, and nothing to list. */
export const nothingUsed = (day: ChildDayDTO): boolean =>
  day.screen_time === 0 && day.categories.length === 0 && (day.tier === 'category' || day.apps.length === 0);
