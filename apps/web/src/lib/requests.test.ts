import { afterEach, describe, expect, it } from 'vitest';
import type { RequestDTO } from '@openkin/contracts';
import { ApiError } from './api';
import { translate, type Translate } from './i18n';
import { setLocale } from './locale';
import {
  NOTE_MAX,
  answerBody,
  answerChoices,
  answerLabel,
  askedLine,
  askTitle,
  historyLine,
  outcomeOfError,
  outcomeText,
  parentName,
  pastTitle,
  splitRequests,
  type Outcome,
} from './requests';

/**
 * OK-124 — the Requests screen's pure logic (PRD FR-36, FR-5 §5.9, NFR-16; board Requests.dc.html):
 * what a request card says, the answers it offers, what an answer (or a refusal) turns it into,
 * and which requests are waiting and which are history.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const TZ = 'America/Toronto';
const NOW = Date.parse('2026-11-02T21:00:00Z'); // 4:00 pm in Toronto

const req = (over: Partial<RequestDTO> = {}): RequestDTO => ({
  id: 'r1',
  child_id: 'maya',
  kind: 'more_time',
  minutes: 15,
  note: 'Finishing my Minecraft build with Zoe',
  status: 'open',
  created_at: '2026-11-02T20:58:00Z',
  expires_at: '2026-11-03T05:00:00Z',
  ...over,
});

afterEach(() => setLocale('en-GB'));

describe('the card’s title (AC1; §5.9: a child’s own request is shown as asked, teen or not)', () => {
  it('more time: "Maya asks for more time"', () => {
    expect(askTitle(en, 'Maya', req())).toBe('Maya asks for more time');
    expect(askTitle(fr, 'Maya', req())).toBe('Maya demande plus de temps');
  });
  it('an unblock names the site or app as asked, for a teen too', () => {
    expect(askTitle(en, 'Leo', req({ kind: 'unblock_site', minutes: undefined, target: 'scratch.mit.edu' }))).toBe('Leo asks to unblock scratch.mit.edu');
    expect(askTitle(en, 'Sam', req({ kind: 'unblock_site', minutes: undefined, target: 'reddit.com' }))).toBe('Sam asks to unblock reddit.com');
    expect(askTitle(en, 'Sam', req({ kind: 'unblock_app', minutes: undefined, target: 'Discord' }))).toBe('Sam asks to unblock Discord');
    expect(askTitle(fr, 'Sam', req({ kind: 'unblock_site', minutes: undefined, target: 'reddit.com' }))).toBe('Sam demande de débloquer reddit.com');
  });
  it('a rule change and a removal', () => {
    expect(askTitle(en, 'Sam', req({ kind: 'rule_change', minutes: undefined }))).toBe('Sam asks to change a rule');
    expect(askTitle(en, 'Leo', req({ kind: 'removal', minutes: undefined }))).toBe('Leo asks to remove Openkin from a device');
  });
  it('history says it in the past: "Maya asked for 15 more minutes"', () => {
    expect(pastTitle(en, 'Maya', req())).toBe('Maya asked for 15 more minutes');
    expect(pastTitle(en, 'Leo', req({ kind: 'unblock_site', minutes: undefined, target: 'scratch.mit.edu' }))).toBe('Leo asked to unblock scratch.mit.edu');
    expect(pastTitle(fr, 'Maya', req())).toBe('Maya a demandé 15 minutes de plus');
  });
});

describe('the line under the title (AC1: "2 min ago · 25 min left today")', () => {
  it('how long ago, then the time left today', () => {
    expect(askedLine(en, req(), { time_left: 25, budget: 180 }, NOW)).toBe('2 min ago · 25 min left today');
    expect(askedLine(en, req({ created_at: '2026-11-02T20:59:40Z' }), { time_left: 70, budget: 180 }, NOW)).toBe('just now · 1 h 10 left today');
    expect(askedLine(en, req({ created_at: '2026-11-02T18:00:00Z' }), { time_left: 0, budget: 180 }, NOW)).toBe('3 h ago · 0 min left today');
  });
  it('no limit, or no Today card for the child: what is known', () => {
    expect(askedLine(en, req(), { time_left: null, budget: null }, NOW)).toBe('2 min ago · No limit today');
    expect(askedLine(en, req(), null, NOW)).toBe('2 min ago');
  });
  it('in French', () => {
    setLocale('fr-CA');
    expect(askedLine(fr, req(), { time_left: 25, budget: 180 }, NOW)).toBe('il y a 2 min · 25 min restantes aujourd’hui');
  });
});

describe('the answers a request offers (FR-36)', () => {
  it('more time: +15, +30, +60 min and Not now; the minutes asked for is the filled one', () => {
    const c = answerChoices(en, req({ minutes: 30 }));
    expect(c.map((x) => x.label)).toEqual(['+15 min', '+30 min', '+60 min', 'Not now']);
    expect(c.filter((x) => x.filled).map((x) => x.label)).toEqual(['+30 min']);
    expect(c[0]).toMatchObject({ decision: 'approve', minutes: 15 });
    expect(c[3]).toMatchObject({ decision: 'not_now' });
    expect(answerChoices(en, req({ minutes: undefined })).find((x) => x.filled)?.label).toBe('+15 min');
  });
  it('an unblock: Allow (filled) and Not now', () => {
    const c = answerChoices(en, req({ kind: 'unblock_site', minutes: undefined, target: 'scratch.mit.edu' }));
    expect(c.map((x) => [x.label, x.decision, x.filled])).toEqual([
      ['Allow', 'approve', true],
      ['Not now', 'not_now', false],
    ]);
    expect(c[0]!.minutes).toBeUndefined();
  });
  it('a rule change (Accept and Talk about it come with FR-35b) and a removal (allowed on Protection, OK-164): Not now only', () => {
    expect(answerChoices(en, req({ kind: 'rule_change', minutes: undefined })).map((x) => x.label)).toEqual(['Not now']);
    expect(answerChoices(en, req({ kind: 'removal', minutes: undefined })).map((x) => x.label)).toEqual(['Not now']);
  });
  it('French labels', () => {
    expect(answerChoices(fr, req()).map((x) => x.label)).toEqual(['+15 min', '+30 min', '+60 min', 'Pas maintenant']);
    expect(answerChoices(fr, req({ kind: 'unblock_app', minutes: undefined, target: 'Discord' }))[0]!.label).toBe('Autoriser');
  });
});

describe('the body sent (contract requestAnswer)', () => {
  it('the decision, the minutes for more time, and the note only when there is one', () => {
    expect(answerBody({ decision: 'approve', minutes: 15 }, '  Then dinner!  ')).toEqual({ decision: 'approve', minutes: 15, note: 'Then dinner!' });
    expect(answerBody({ decision: 'not_now' }, '   ')).toEqual({ decision: 'not_now' });
    expect(answerBody({ decision: 'approve' }, '')).toEqual({ decision: 'approve' });
  });
  it('a note is at most 140 characters', () => {
    expect(NOTE_MAX).toBe(140);
    expect(answerBody({ decision: 'not_now' }, 'x'.repeat(200)).note).toHaveLength(140);
  });
});

describe('what an answer turns the card into (AC2, AC3, AC4, AC7)', () => {
  const mine = (over: Partial<RequestDTO>): Outcome => ({ kind: 'mine', request: req({ status: 'approved', answer: { decision: 'approve', minutes: 15 }, ...over }) });
  it('"You said yes: +15 min" and "You said not now."', () => {
    expect(outcomeText(en, mine({}))).toBe('You said yes: +15 min');
    expect(outcomeText(en, mine({ status: 'not_now', answer: { decision: 'not_now' } }))).toBe('You said not now.');
    expect(outcomeText(fr, mine({}))).toBe('Vous avez dit oui : +15 min');
  });
  it('an allowed site is on the always-allowed list now', () => {
    expect(outcomeText(en, mine({ kind: 'unblock_site', minutes: undefined, target: 'scratch.mit.edu', answer: { decision: 'approve' } }))).toBe(
      'You allowed it. It is on the always-allowed list now.',
    );
  });
  it('another parent first: "Marc already answered: +30 min"', () => {
    expect(outcomeText(en, { kind: 'other', name: 'Marc', answer: '+30 min' })).toBe('Marc already answered: +30 min');
    expect(outcomeText(fr, { kind: 'other', name: 'Marc', answer: '+30 min' })).toBe('Marc a déjà répondu : +30 min');
  });
  it('expired: "Not answered"', () => {
    expect(outcomeText(en, { kind: 'expired' })).toBe('Not answered');
    expect(outcomeText(fr, { kind: 'expired' })).toBe('Sans réponse');
  });
});

describe('a refused answer (AC3, AC5, AC7; DoD 8)', () => {
  it('409 already_answered → the other parent’s answer, from the localised details', () => {
    const e = new ApiError(409, 'already_answered', 'Marc already answered: +30 min', null, {
      answered_by_name: 'Marc',
      answer: '+30 min',
      decision: 'approve',
      minutes: 30,
      answered_at: '2026-11-02T20:59:00Z',
    });
    expect(outcomeOfError(e)).toEqual({ kind: 'other', name: 'Marc', answer: '+30 min' });
  });
  it('a parent is named by their first name, as the family says it ("Marc", not "Marc Moreno")', () => {
    const e = new ApiError(409, 'already_answered', 'Marc Moreno already answered: +30 min', null, {
      answered_by_name: 'Marc Moreno',
      answer: '+30 min',
      decision: 'approve',
      minutes: 30,
      answered_at: '2026-11-02T20:59:00Z',
    });
    expect(outcomeOfError(e)).toEqual({ kind: 'other', name: 'Marc', answer: '+30 min' });
    expect(parentName('  Ana  Moreno ')).toBe('Ana');
    expect(parentName('Marc')).toBe('Marc');
    expect(parentName('')).toBe('');
  });
  it('410 request_expired → expired', () => {
    expect(outcomeOfError(new ApiError(410, 'request_expired', 'This request expired before you answered.', null))).toEqual({ kind: 'expired', late: true });
  });
  it('a network failure or a 5xx changes nothing (null: the buttons stay)', () => {
    expect(outcomeOfError(new ApiError(0, 'network_error', 'Failed to fetch', null))).toBeNull();
    expect(outcomeOfError(new ApiError(500, 'internal', 'boom', null))).toBeNull();
    // A 409 without the details can't say who answered: treated as a failure, not overwritten.
    expect(outcomeOfError(new ApiError(409, 'already_answered', 'x', null))).toBeNull();
  });
});

describe('history (answered and expired requests)', () => {
  it('who answered and what, or "Not answered"', () => {
    const answered = req({ status: 'approved', answer: { decision: 'approve', minutes: 30 }, answered_by_name: 'Marc', answered_at: '2026-11-02T20:30:00Z' });
    expect(historyLine(en, answered, TZ, NOW)).toBe('Marc answered: +30 min · 15:30');
    const no = req({ status: 'not_now', answer: { decision: 'not_now' }, answered_by_name: 'Ana', answered_at: '2026-11-02T20:30:00Z' });
    expect(historyLine(en, no, TZ, NOW)).toMatch(/^Ana answered: Not now · /);
    const allowed = req({ kind: 'unblock_site', minutes: undefined, target: 'scratch.mit.edu', status: 'approved', answer: { decision: 'approve' }, answered_by_name: 'Ana', answered_at: '2026-11-02T20:30:00Z' });
    expect(historyLine(en, allowed, TZ, NOW)).toMatch(/^Ana answered: Allowed · /);
    expect(historyLine(en, req({ status: 'expired' }), TZ, NOW)).toBe('Not answered');
  });
  it('an answer from another day carries its date', () => {
    const old = req({ status: 'approved', answer: { decision: 'approve', minutes: 15 }, answered_by_name: 'Ana Moreno', answered_at: '2026-10-30T20:30:00Z' });
    expect(historyLine(en, old, TZ, NOW)).toBe('Ana answered: +15 min · 30 Oct');
  });
  it('answer labels', () => {
    expect(answerLabel(en, { decision: 'approve', minutes: 60 })).toBe('+60 min');
    expect(answerLabel(en, { decision: 'approve' })).toBe('Allowed');
    expect(answerLabel(fr, { decision: 'not_now' })).toBe('Pas maintenant');
  });
});

describe('waiting and history', () => {
  const items = [
    req({ id: 'new', created_at: '2026-11-02T20:59:00Z' }),
    req({ id: 'done', status: 'approved', answer: { decision: 'approve', minutes: 15 }, created_at: '2026-11-02T20:00:00Z' }),
    req({ id: 'old', created_at: '2026-11-02T20:30:00Z', status: 'talking' }),
    req({ id: 'gone', status: 'expired', created_at: '2026-11-02T19:00:00Z' }),
    req({ id: 'justAnswered', status: 'approved', created_at: '2026-11-02T20:40:00Z' }),
  ];
  it('open (and talking) requests wait, oldest first; the rest is history, newest first', () => {
    const { waiting, history } = splitRequests(items, {});
    expect(waiting.map((r) => r.id)).toEqual(['old', 'new']);
    expect(history.map((r) => r.id)).toEqual(['justAnswered', 'done', 'gone']);
  });
  it('a card answered on this page stays where it was, with its outcome (AC2)', () => {
    const { waiting, history } = splitRequests(items, { justAnswered: { kind: 'expired' } });
    expect(waiting.map((r) => r.id)).toEqual(['old', 'justAnswered', 'new']);
    expect(history.map((r) => r.id)).toEqual(['done', 'gone']);
  });
});
