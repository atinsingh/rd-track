import { WEEKDAYS, type FamilyRules, type PartialFamilyRules, type Routine, type RoutineKind, type Weekday } from '@openkin/contracts';
import { routineId } from './family';
import type { Translate } from './i18n';
import { appName } from './webRules';

/**
 * Bedtime and school routines (OK-127; PRD FR-23; board Rules.dc.html): what a routine's row
 * says ("Every day, 8:30 pm – 7:00 am"), the end-equals-start check, and a child's override of
 * one routine with Reset to family. Pure, so the rows are unit-tested (routines.test.ts).
 */

const DAY_ZERO = Date.UTC(2026, 0, 5); // a Monday
const dayDate = (d: Weekday) => new Date(DAY_ZERO + WEEKDAYS.indexOf(d) * 86_400_000);

/** "8:30 pm" (English, as the board writes it) or the locale's own clock ("20 h 30" in fr-CA). */
export function clockLabel(hhmm: string, locale: string): string {
  const [h, m] = [Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5))];
  const parts = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).formatToParts(new Date(DAY_ZERO + (h * 60 + m) * 60_000));
  if (!locale.startsWith('en')) return parts.map((p) => p.value).join('');
  // "8:30 PM", "8:30 p.m." → "8:30 pm"; the narrow no-break space becomes a space.
  return parts
    .map((p) => (p.type === 'dayPeriod' ? p.value.toLowerCase().replace(/\./g, '') : p.type === 'literal' ? p.value.replace(/[  ]/g, ' ') : p.value))
    .join('');
}

/** A weekday's short ("Mon", "lun.") or long ("Monday", "lundi") name in `locale`. */
export function dayName(d: Weekday, locale: string, width: 'short' | 'long' = 'short'): string {
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: 'UTC' }).format(dayDate(d));
}

/** "Every day", "Mon – Fri" (a run of three or more), else the days in the week's order. */
export function daysLabel(t: Translate, days: readonly Weekday[], locale: string): string {
  const on = WEEKDAYS.filter((d) => days.includes(d));
  if (on.length === 7) return t('fam.routine.everyDay');
  const idx = on.map((d) => WEEKDAYS.indexOf(d));
  const run = on.length >= 3 && idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1);
  return run ? `${dayName(on[0]!, locale)} – ${dayName(on.at(-1)!, locale)}` : on.map((d) => dayName(d, locale)).join(', ');
}

/** The row: "Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed". */
export function routineSummary(t: Translate, r: Routine, locale: string): string {
  const base = t('fam.routine.summary', { days: daysLabel(t, r.days, locale), start: clockLabel(r.start, locale), end: clockLabel(r.end, locale) });
  return r.allow_apps.length ? `${base} · ${t('fam.routine.allowed', { names: r.allow_apps.map(appName).join(', ') })}` : base;
}

/** AC3: a routine whose end equals its start. */
export function routineProblem(r: Pick<Routine, 'start' | 'end'>): 'sameTimes' | null {
  return r.start === r.end ? 'sameTimes' : null;
}

/** A day toggled on or off, in the week's order; the last day can't be turned off. */
export function toggleDay(r: Routine, d: Weekday): Routine {
  const on = r.days.includes(d);
  if (on && r.days.length === 1) return r;
  return { ...r, days: on ? r.days.filter((x) => x !== d) : WEEKDAYS.filter((x) => x === d || r.days.includes(x)) };
}

// ───────────── a child's override, one routine at a time ─────────────

const KEYS = ['id', 'kind', 'name', 'days', 'start', 'end', 'allow_apps'] as const;
const sameRoutine = (a: Routine, b: Routine) => KEYS.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
const sameList = (a: readonly Routine[], b: readonly Routine[]) => a.length === b.length && a.every((r, i) => sameRoutine(r, b[i]!));

/** The document with `next` as its routines, or without the field once they equal the base's. */
function settle(doc: PartialFamilyRules, base: FamilyRules, next: Routine[]): PartialFamilyRules {
  if (sameList(next, base.routines)) {
    const out = { ...doc };
    delete out.routines;
    return out;
  }
  return { ...doc, routines: next };
}

const routinesOf = (doc: PartialFamilyRules, base: FamilyRules) => doc.routines ?? base.routines;

/** This routine is the child's own, or differs from the family's ("Maya differs", AC4). */
export function routineDiffers(doc: PartialFamilyRules, base: FamilyRules, id: string): boolean {
  const mine = doc.routines?.find((r) => r.id === id);
  if (!mine) return false;
  const fam = base.routines.find((r) => r.id === id);
  return !fam || !sameRoutine(mine, fam);
}

/** One routine changed (a copy); on a child's tab the routines become the child's. */
export function updateRoutine(doc: PartialFamilyRules, base: FamilyRules, id: string, patch: Partial<Routine>): PartialFamilyRules {
  return settle(doc, base, routinesOf(doc, base).map((r) => (r.id === id ? { ...r, ...patch } : r)));
}

/** Reset to family: the family's routine back in place (or the child's own one removed). */
export function resetRoutine(doc: PartialFamilyRules, base: FamilyRules, id: string): PartialFamilyRules {
  if (!doc.routines) return doc;
  const fam = base.routines.find((r) => r.id === id);
  return settle(doc, base, fam ? doc.routines.map((r) => (r.id === id ? fam : r)) : doc.routines.filter((r) => r.id !== id));
}

export function removeRoutine(doc: PartialFamilyRules, base: FamilyRules, id: string): PartialFamilyRules {
  return settle(doc, base, routinesOf(doc, base).filter((r) => r.id !== id));
}

const NEW_ROUTINE: Record<RoutineKind, Pick<Routine, 'start' | 'end' | 'days'>> = {
  bedtime: { start: '21:00', end: '07:00', days: [...WEEKDAYS] },
  school: { start: '08:30', end: '15:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
  homework: { start: '16:00', end: '17:30', days: ['mon', 'tue', 'wed', 'thu'] },
  custom: { start: '12:00', end: '13:00', days: [...WEEKDAYS] },
};

/** A new routine of `kind`, named `name`, with that kind's usual times (a copy). */
export function addRoutine(doc: PartialFamilyRules, base: FamilyRules, kind: RoutineKind, name: string): PartialFamilyRules {
  const list = routinesOf(doc, base);
  const id = routineId(kind, list.map((r) => r.id));
  return settle(doc, base, [...list, { id, kind, name, allow_apps: [], ...NEW_ROUTINE[kind] }]);
}
