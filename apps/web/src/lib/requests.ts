import type { AlreadyAnsweredDetails, RequestAnswer, RequestDTO } from '@openkin/contracts';
import type { ApiError } from './api';
import type { Translate } from './i18n';
import { durationText } from './rules';
import { dateInTz, formatDayMonth, formatTime } from './time';

/**
 * Requests and alerts (OK-124; PRD FR-36, FR-5 §5.9, NFR-16; board Requests.dc.html): what a
 * request card says, the answers it offers, what an answer or a refusal turns it into, and which
 * requests wait and which are history. Pure, so the copy is unit-tested.
 *
 * A child's own request is shown **as asked**, a teen's too (§5.9, "The child's own requests":
 * the teen chose to send it). This screen is the one place a teen's site or note may appear;
 * Today's banner (lib/today.ts) keeps them out, and the OK-150a sweep allows them here only.
 */

/** The note to the child, as the contract allows it (`requestNote`, ≤ 140). */
export const NOTE_MAX = 140;

const ask = (r: Pick<RequestDTO, 'kind' | 'target'>) => (r.kind === 'unblock_site' || r.kind === 'unblock_app') && r.target;

/** "Maya asks for more time", "Leo asks to unblock scratch.mit.edu" (AC1). */
export function askTitle(t: Translate, name: string, r: Pick<RequestDTO, 'kind' | 'target'>): string {
  const target = ask(r);
  switch (r.kind) {
    case 'more_time':
      return t('fam.requests.ask.moreTime', { name });
    case 'unblock_site':
    case 'unblock_app':
      return target ? t('fam.requests.ask.unblock', { name, target }) : t('fam.requests.ask.other', { name });
    case 'rule_change':
      return t('fam.requests.ask.ruleChange', { name });
    case 'removal':
      return t('fam.requests.ask.removal', { name });
    default:
      return t('fam.requests.ask.other', { name });
  }
}

/** History's title, in the past: "Maya asked for 15 more minutes". */
export function pastTitle(t: Translate, name: string, r: Pick<RequestDTO, 'kind' | 'target' | 'minutes'>): string {
  const target = ask(r);
  switch (r.kind) {
    case 'more_time':
      return r.minutes ? t('fam.requests.past.moreTime', { name, minutes: r.minutes }) : t('fam.requests.past.moreTimeAny', { name });
    case 'unblock_site':
    case 'unblock_app':
      return target ? t('fam.requests.past.unblock', { name, target }) : t('fam.requests.past.other', { name });
    case 'rule_change':
      return t('fam.requests.past.ruleChange', { name });
    case 'removal':
      return t('fam.requests.past.removal', { name });
    default:
      return t('fam.requests.past.other', { name });
  }
}

/** "just now", "2 min ago", "3 h ago" (a request lives a day at most, FR-36). */
function ago(t: Translate, iso: string, now: number): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return t('time.justNow');
  if (s < 3600) return t('time.minutesAgo', { n: Math.floor(s / 60) });
  return t('time.hoursAgo', { n: Math.floor(s / 3600) });
}

/** The child's time today, from their Today card (OK-120): minutes left, and the budget (null = no limit). */
export interface ChildDay {
  time_left: number | null;
  budget: number | null;
}

/** "2 min ago · 25 min left today" (AC1); without Today's card, how long ago only. */
export function askedLine(t: Translate, r: Pick<RequestDTO, 'created_at'>, day: ChildDay | null, now: number): string {
  const when = ago(t, r.created_at, now);
  if (!day) return when;
  const left = day.budget === null ? t('fam.requests.noLimit') : t('fam.requests.leftToday', { left: durationText(t, day.time_left ?? 0) });
  return `${when} · ${left}`;
}

/** One answer button: what it sends and how it reads. */
export interface AnswerChoice {
  key: string;
  label: string;
  decision: RequestAnswer['decision'];
  minutes?: 15 | 30 | 60;
  /** The filled button (design-system.md §2): the minutes asked for, or Allow; the rest are tinted. */
  filled: boolean;
}

const MINUTES = [15, 30, 60] as const;

/**
 * FR-36: +15, +30, +60 min or Not now for time; Allow or Not now for an unblock. A rule change's
 * Accept and Talk about it come with FR-35b (E2), and a removal is allowed on Protection with a
 * fresh sign-in (OK-164; the server answers 422 to an `approve` here): both get Not now only.
 */
export function answerChoices(t: Translate, r: Pick<RequestDTO, 'kind' | 'minutes'>): AnswerChoice[] {
  const notNow: AnswerChoice = { key: 'not_now', label: t('fam.requests.notNow'), decision: 'not_now', filled: false };
  if (r.kind === 'more_time') {
    const asked = MINUTES.includes(r.minutes as 15) ? r.minutes : 15;
    return [...MINUTES.map((m) => ({ key: `+${m}`, label: t('fam.requests.more', { minutes: m }), decision: 'approve' as const, minutes: m, filled: m === asked })), notNow];
  }
  if (r.kind === 'unblock_site' || r.kind === 'unblock_app') return [{ key: 'allow', label: t('fam.requests.allow'), decision: 'approve', filled: true }, notNow];
  return [notNow];
}

/** The body of `POST /v1/family/requests/:id/answer`: the note only when there is one. */
export function answerBody(choice: Pick<AnswerChoice, 'decision' | 'minutes'>, note: string): RequestAnswer {
  const n = note.trim().slice(0, NOTE_MAX);
  return { decision: choice.decision, ...(choice.minutes !== undefined ? { minutes: choice.minutes } : {}), ...(n ? { note: n } : {}) };
}

/** "+15 min", "Allowed", "Not now". */
export function answerLabel(t: Translate, a: NonNullable<RequestDTO['answer']>): string {
  if (a.decision === 'not_now') return t('fam.requests.answer.notNow');
  return a.minutes ? t('fam.requests.answer.minutes', { minutes: a.minutes }) : t('fam.requests.answer.allowed');
}

/**
 * What became of a card on this page: this parent answered (the server's DTO), another parent
 * answered first (409; their name and answer, localised by the server), or it expired (410,
 * `late`, or found expired).
 */
export type Outcome =
  | { kind: 'mine'; request: RequestDTO }
  /** `unblock`: the answer is said as "Marc already allowed it." or "Marc said not now." (OK-135 AC8). */
  | { kind: 'other'; name: string; answer: string; decision?: RequestAnswer['decision']; unblock?: boolean }
  | { kind: 'expired'; late?: boolean };

/** "You said yes: +15 min", "Marc already answered: +30 min", "Not answered" (AC2–AC4). */
export function outcomeText(t: Translate, o: Outcome): string {
  switch (o.kind) {
    case 'mine': {
      const a = o.request.answer;
      if (!a || a.decision === 'not_now') return t('fam.requests.saidNotNow');
      if (o.request.kind === 'unblock_site' || o.request.kind === 'unblock_app') return t('fam.requests.allowed');
      return t('fam.requests.saidYes', { answer: answerLabel(t, a) });
    }
    case 'other':
      if (o.unblock && o.decision) return t(o.decision === 'approve' ? 'fam.requests.otherAllowed' : 'fam.requests.otherNotNow', { name: o.name });
      return t('fam.requests.alreadyAnswered', { name: o.name, answer: o.answer });
    case 'expired':
      return t('fam.requests.notAnswered');
  }
}

/**
 * A parent as the family says it: the first name ("Marc already answered", PRD FR-36). The server
 * sends the account's display name ("Marc Moreno").
 */
export const parentName = (displayName: string): string => displayName.trim().split(/\s+/)[0] ?? '';

/**
 * A refused answer: 409 `already_answered` (with who and what) or 410 `request_expired` close
 * the card; anything else (the network, a 5xx) changed nothing, so the buttons stay (null). An
 * unblock another parent answered reads "Marc already allowed it." (OK-135 AC8).
 */
export function outcomeOfError(e: ApiError, kind?: RequestDTO['kind']): Outcome | null {
  if (e.status === 410 && e.code === 'request_expired') return { kind: 'expired', late: true };
  if (e.status === 409 && e.code === 'already_answered') {
    const d = e.details as Partial<AlreadyAnsweredDetails> | undefined;
    if (d && typeof d.answered_by_name === 'string' && typeof d.answer === 'string') {
      const unblock = kind === 'unblock_site' || kind === 'unblock_app';
      return { kind: 'other', name: parentName(d.answered_by_name), answer: d.answer, ...(unblock && d.decision ? { decision: d.decision, unblock } : {}) };
    }
  }
  return null;
}

/** History's second line: "Marc answered: +30 min · 15:30", or "Not answered". */
export function historyLine(t: Translate, r: RequestDTO, tz: string, now: number): string {
  if (r.status === 'expired' || !r.answer || !r.answered_at) return t('fam.requests.notAnswered');
  const ms = Date.parse(r.answered_at);
  const when = dateInTz(ms, tz) === dateInTz(now, tz) ? formatTime(ms, tz) : formatDayMonth(dateInTz(ms, tz));
  return t('fam.requests.answeredBy', { name: parentName(r.answered_by_name ?? ''), answer: answerLabel(t, r.answer), when });
}

const isOpen = (r: RequestDTO) => r.status === 'open' || r.status === 'talking';
const at = (r: RequestDTO) => Date.parse(r.created_at);

/**
 * The open requests wait, oldest first (as Today's banner lists them); a card answered on this
 * page stays among them with its outcome (AC2). The rest is history, newest first.
 */
export function splitRequests(items: readonly RequestDTO[], outcomes: Readonly<Record<string, Outcome>>): { waiting: RequestDTO[]; history: RequestDTO[] } {
  const waiting = items.filter((r) => isOpen(r) || r.id in outcomes).sort((a, b) => at(a) - at(b));
  const history = items.filter((r) => !isOpen(r) && !(r.id in outcomes)).sort((a, b) => at(b) - at(a));
  return { waiting, history };
}
