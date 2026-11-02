import type { AppMinutes, CategoryMinutes, ChildCardDTO, TodayDTO } from '@openkin/contracts';
import type { MessageKey, Translate } from './i18n';
import { currentLocale } from './locale';
import { durationText } from './rules';
import { dateInTz, formatDateTime, formatTime } from './time';

/**
 * The Today screen (OK-121; PRD FR-31, FR-5, NFR-15; board ParentToday.dc.html): what each
 * child's card says, from `GET /v1/family/today` (OK-120). Pure, so the copy is unit-tested; the
 * server shapes every card by tier, and these helpers never add what a teen's card lacks.
 */

/**
 * An open request as Today has it: the id, kind and time (OK-120/OK-122). The minutes, the note
 * and the target are read when the server sends them (the Requests screen's DTO will, OK-124);
 * without them the banner still says what is asked.
 */
export type TodayRequest = ChildCardDTO['open_requests'][number] & { minutes?: number | null; note?: string | null; target?: string | null };

/** Requests and alerts (OK-124), on one request. */
export const REQUESTS_PATH = '/family/requests';
export const answerHref = (id: string): string => `${REQUESTS_PATH}?request=${encodeURIComponent(id)}`;

type Who = Pick<ChildCardDTO, 'display_name' | 'tier'>;

/** "Maya asks for 15 more minutes". A teen's unblock target is never named here (FR-5). */
export function requestTitle(t: Translate, child: Who, r: TodayRequest): string {
  const name = child.display_name;
  const target = child.tier === 'detail' && r.target ? r.target : null;
  switch (r.kind) {
    case 'more_time':
      return r.minutes ? t('fam.today.req.moreTime', { name, minutes: r.minutes }) : t('fam.today.req.moreTimeAny', { name });
    case 'unblock_site':
      return target ? t('fam.today.req.unblock', { name, target }) : t('fam.today.req.siteAny', { name });
    case 'unblock_app':
      return target ? t('fam.today.req.unblock', { name, target }) : t('fam.today.req.appAny', { name });
    case 'rule_change':
      return t('fam.today.req.ruleChange', { name });
    case 'removal':
      return t('fam.today.req.removal', { name });
    default:
      return t('fam.today.req.other', { name });
  }
}

/** The child's note, in the language's quotes; null without one. */
export function requestNote(t: Translate, r: Pick<TodayRequest, 'note'>): string | null {
  const note = r.note?.trim();
  return note ? t('fam.today.req.note', { note }) : null;
}

export interface WaitingRequest {
  id: string;
  childId: string;
  title: string;
  /** Null for a teen: a note could name an app or a site (FR-5). */
  note: string | null;
  href: string;
}

/** Every child's open requests, oldest first, as the banner lists them. */
export function waitingRequests(t: Translate, today: TodayDTO): WaitingRequest[] {
  return today.children
    .flatMap((c) =>
      (c.open_requests as TodayRequest[]).map((r) => ({
        at: r.created_at,
        w: { id: r.id, childId: c.child_id, title: requestTitle(t, c, r), note: c.tier === 'detail' ? requestNote(t, r) : null, href: answerHref(r.id) },
      })),
    )
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((x) => x.w);
}

// ───────── time left ─────────

/** Today's budget with the bonus; null = no limit. */
export const budgetTotal = (c: Pick<ChildCardDTO, 'budget'>): number | null => (c.budget.minutes === null ? null : c.budget.minutes + c.budget.bonus_minutes);

const plural = (n: number, one: MessageKey, other: MessageKey, t: Translate) =>
  t(new Intl.PluralRules(currentLocale()).select(n) === 'one' ? one : other, { n });

/** "1 hour 10 minutes", "25 minutes", "3 hours": durations for screen readers. */
export function longDuration(t: Translate, minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  const hours = h ? plural(h, 'dur.long.hour', 'dur.long.hours', t) : '';
  const mins = rest || !h ? plural(rest, 'dur.long.minute', 'dur.long.minutes', t) : '';
  return hours && mins ? t('dur.long.hm', { hours, minutes: mins }) : hours || mins;
}

/** "Social, Video, Games" in the reader's language. */
export const categoryNames = (t: Translate, cats: readonly CategoryMinutes[]): string =>
  cats.map((c) => t(`fam.category.${c.category}` as MessageKey)).join(', ');

/** "Minecraft 1 h 10". */
export const appLine = (t: Translate, app: Pick<AppMinutes, 'name' | 'minutes'>): string => t('fam.today.app', { app: app.name, time: durationText(t, app.minutes) });

/**
 * The big number and what follows it: "25 min" "left of 3 h"; a teen's line ends with his
 * categories ("left of 2 h · Social, Video, Games"). Without a limit: "No limit today".
 */
export function timeLeftOf(t: Translate, c: ChildCardDTO): { left: string; rest: string } {
  const budget = budgetTotal(c);
  if (budget === null) return { left: t('fam.today.noLimit'), rest: t('fam.today.usedToday', { used: durationText(t, c.used_minutes) }) };
  const left = durationText(t, c.time_left ?? 0);
  const of = durationText(t, budget);
  const rest = c.tier === 'category' && c.categories.length ? t('fam.today.leftOfCats', { budget: of, categories: categoryNames(t, c.categories) }) : t('fam.today.leftOf', { budget: of });
  return { left, rest };
}

export interface MeterView {
  max: number;
  now: number;
  /** How much of the bar is filled: the time used, 0–100. */
  usedPct: number;
  valueText: string;
}

/** The time-left meter (role="meter"); null without a limit. */
export function meterOf(t: Translate, c: ChildCardDTO): MeterView | null {
  const max = budgetTotal(c);
  if (max === null) return null;
  const now = Math.max(0, Math.min(max, c.time_left ?? 0));
  const usedPct = max > 0 ? Math.round(((max - now) / max) * 100) : 100;
  return { max, now, usedPct, valueText: t('fam.today.meterText', { left: longDuration(t, now), budget: longDuration(t, max) }) };
}

// ───────── status and state ─────────

/** "MacBook online", "MacBook and iPhone online", or when the last one was seen. */
export function devicesLine(t: Translate, devices: ChildCardDTO['devices_line'], tz: string, now: number = Date.now()): string {
  if (!devices.length) return '';
  const online = devices.filter((d) => d.online).map((d) => d.name);
  if (online.length) return t('fam.today.online', { devices: new Intl.ListFormat(currentLocale(), { type: 'conjunction' }).format(online) });
  // The one seen last (a device never seen counts as oldest).
  const seen = devices.reduce((a, d) => ((Date.parse(d.last_seen_at ?? '') || -1) > (Date.parse(a.last_seen_at ?? '') || -1) ? d : a));
  if (!seen.last_seen_at) return t('fam.today.notSeen', { device: seen.name });
  const ms = Date.parse(seen.last_seen_at);
  return dateInTz(ms, tz) === dateInTz(now, tz)
    ? t('fam.today.lastSeenAt', { device: seen.name, time: formatTime(ms, tz) })
    : t('fam.today.lastSeenOn', { device: seen.name, when: formatDateTime(seen.last_seen_at, tz) });
}

/** "12 · MacBook online"; without the age (the offline Today has none), the devices only. */
export const statusLine = (age: number | undefined, devices: string): string => [age === undefined ? '' : String(age), devices].filter(Boolean).join(' · ');

/** Under this many minutes left, the card says "Almost out" (design-system.md: never colour alone). */
export const ALMOST_OUT_MINUTES = 15;

/** The state now when it isn't a normal day: a routine, a pause, the time up, almost out. */
export function stateLine(t: Translate, c: ChildCardDTO, tz: string): string | null {
  if (c.state === 'paused' && c.paused_until) return t('fam.today.paused', { until: formatTime(c.paused_until, tz) });
  if (c.state === 'routine' && c.routine) return t('fam.today.routine', { name: c.routine.name, until: formatTime(c.routine.until, tz) });
  if (c.state === 'limit_reached') return t('fam.today.limitReached');
  if (c.state === 'normal' && c.time_left !== null && c.time_left > 0 && c.time_left < ALMOST_OUT_MINUTES) return t('fam.today.almostOut');
  return null;
}

/** "Saturday, Oct 31" / "samedi 31 oct.": the header's date, as the locale writes it. */
export function formatTodayDate(date: string): string {
  return new Intl.DateTimeFormat(currentLocale(), { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
}

// ───────── refresh ─────────

type VisibilityDoc = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { visibilityState: DocumentVisibilityState };

/**
 * Calls `fn` once each time the page comes back after being hidden (AC6, S2-14): one Today
 * request per return, never on hiding. Returns the unsubscribe.
 */
export function onBecameVisible(doc: VisibilityDoc, fn: () => void): () => void {
  let hidden = doc.visibilityState === 'hidden';
  const on = () => {
    if (doc.visibilityState === 'hidden') hidden = true;
    else if (hidden) {
      hidden = false;
      fn();
    }
  };
  doc.addEventListener('visibilitychange', on);
  return () => doc.removeEventListener('visibilitychange', on);
}
