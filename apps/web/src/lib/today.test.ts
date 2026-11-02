import { afterEach, describe, expect, it } from 'vitest';
import type { ChildCardDTO, TodayDTO } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import { setLocale } from './locale';
import {
  answerHref,
  appLine,
  categoryNames,
  devicesLine,
  formatTodayDate,
  longDuration,
  meterOf,
  onBecameVisible,
  requestNote,
  requestTitle,
  stateLine,
  statusLine,
  timeLeftOf,
  waitingRequests,
  type TodayRequest,
} from './today';

/**
 * OK-121 — the Today screen's pure logic (FR-31, FR-5, NFR-15, NFR-16; board ParentToday.dc.html):
 * what each child's card says, the request banner, the meter's text equivalent, and the refresh
 * when the page becomes visible again (S2-14).
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const TZ = 'America/Toronto';
const NOW = Date.parse('2026-11-02T21:00:00.000Z'); // 16:00 in Toronto

const base = {
  date: '2026-11-02',
  color: 'amber',
  routine: null,
  paused_until: null,
  open_requests: [] as ChildCardDTO['open_requests'],
};

const maya: ChildCardDTO = {
  ...base,
  tier: 'detail',
  child_id: 'maya',
  display_name: 'Maya',
  used_minutes: 155,
  top_apps: [
    { app_id: 'mc', name: 'Minecraft', category: 'games', minutes: 70 },
    { app_id: 'yt', name: 'YouTube', category: 'video', minutes: 45 },
    { app_id: 'ka', name: 'Khan Academy', category: 'school', minutes: 40 },
  ],
  budget: { weekday: 'sat', minutes: 180, bonus_minutes: 0 },
  time_left: 25,
  state: 'normal',
  devices_line: [{ device_id: 'd1', name: 'MacBook', os: 'macos', online: true, last_seen_at: '2026-11-02T20:58:00.000Z' }],
};

const sam: ChildCardDTO = {
  ...base,
  tier: 'category',
  child_id: 'sam',
  display_name: 'Sam',
  color: 'sky',
  used_minutes: 50,
  categories: [
    { category: 'social', minutes: 20 },
    { category: 'video', minutes: 20 },
    { category: 'games', minutes: 10 },
  ],
  budget: { weekday: 'sat', minutes: 120, bonus_minutes: 0 },
  time_left: 70,
  state: 'normal',
  devices_line: [{ device_id: 'd2', name: 'Windows laptop', os: 'windows', online: false, last_seen_at: '2026-11-02T18:05:00.000Z' }],
};

afterEach(() => setLocale('en-GB', false));

describe('time left and the budget (AC1, AC3)', () => {
  it('"25 min left of 3 h" for an under-13', () => {
    expect(timeLeftOf(en, maya)).toEqual({ left: '25 min', rest: 'left of 3 h' });
  });
  it('a teen\'s line names the categories, never an app: "1 h 10 left of 2 h · Social, Video, Games"', () => {
    const t = timeLeftOf(en, sam)!;
    expect(`${t.left} ${t.rest}`).toBe('1 h 10 left of 2 h · Social, Video, Games');
  });
  it('counts today\'s bonus in the budget', () => {
    expect(timeLeftOf(en, { ...maya, budget: { ...maya.budget, bonus_minutes: 15 }, time_left: 40 })).toEqual({ left: '40 min', rest: 'left of 3 h 15' });
  });
  it('with no limit today: no budget, the time used instead', () => {
    expect(timeLeftOf(en, { ...maya, budget: { ...maya.budget, minutes: null }, time_left: null })).toEqual({ left: 'No limit today', rest: '2 h 35 used today' });
  });
  it('in French, with the French duration format', () => {
    const t = timeLeftOf(fr, sam)!;
    expect(`${t.left} ${t.rest}`).toBe('1 h 10 restantes sur 2 h · Réseaux sociaux, Vidéo, Jeux');
  });
});

describe('the meter (AC8, NFR-15)', () => {
  it('fills with the time used and says the time left in words', () => {
    expect(meterOf(en, maya)).toEqual({ max: 180, now: 25, usedPct: 86, valueText: '25 minutes left of 3 hours' });
  });
  it('hours and minutes in words, singular and plural', () => {
    expect(longDuration(en, 70)).toBe('1 hour 10 minutes');
    expect(longDuration(en, 61)).toBe('1 hour 1 minute');
    expect(longDuration(en, 120)).toBe('2 hours');
    expect(longDuration(en, 0)).toBe('0 minutes');
  });
  it('is full when the time is up, and empty at the start of the day', () => {
    expect(meterOf(en, { ...maya, used_minutes: 200, time_left: 0, state: 'limit_reached' })!.usedPct).toBe(100);
    expect(meterOf(en, { ...maya, used_minutes: 0, time_left: 180 })!.usedPct).toBe(0);
  });
  it('is absent without a limit', () => {
    expect(meterOf(en, { ...maya, budget: { ...maya.budget, minutes: null }, time_left: null })).toBeNull();
  });
  it('in French', () => {
    setLocale('fr-CA', false);
    expect(meterOf(fr, maya)!.valueText).toBe('Reste 25 minutes sur 3 heures');
  });
});

describe('apps and categories (AC2, AC3, FR-5)', () => {
  it('an app with its time: "Minecraft 1 h 10"', () => {
    expect(maya.tier === 'detail' && maya.top_apps.map((a) => appLine(en, a))).toEqual(['Minecraft 1 h 10', 'YouTube 45 min', 'Khan Academy 40 min']);
  });
  it('categories by their names in each language', () => {
    expect(categoryNames(en, [{ category: 'school', minutes: 1 }, { category: 'other', minutes: 1 }])).toBe('School, Other');
    expect(categoryNames(fr, [{ category: 'communication', minutes: 1 }, { category: 'browsing', minutes: 1 }])).toBe('Communication, Navigation');
  });
});

describe('the status line: age and devices (AC1)', () => {
  it('"12 · MacBook online"', () => {
    expect(statusLine(12, devicesLine(en, maya.devices_line, TZ, NOW))).toBe('12 · MacBook online');
  });
  it('several devices online, as the language lists them', () => {
    setLocale('en-CA', false);
    const two = [...maya.devices_line, { device_id: 'd3', name: 'iPhone', os: 'ios', online: true, last_seen_at: null }];
    expect(devicesLine(en, two, TZ, NOW)).toBe('MacBook and iPhone online');
  });
  it('no device online: when the last one was seen, today or before', () => {
    expect(devicesLine(en, sam.devices_line, TZ, NOW)).toBe('Windows laptop last seen at 13:05');
    expect(devicesLine(en, [{ ...sam.devices_line[0]!, last_seen_at: '2026-10-30T18:05:00.000Z' }], TZ, NOW)).toBe('Windows laptop last seen 30 Oct 2026, 14:05');
    expect(devicesLine(en, [{ ...sam.devices_line[0]!, last_seen_at: null }], TZ, NOW)).toBe('Windows laptop not seen yet');
  });
  it('the age alone when the age is not known (offline: Today has no age)', () => {
    expect(statusLine(undefined, 'MacBook online')).toBe('MacBook online');
    expect(statusLine(9, '')).toBe('9');
  });
});

describe('the state now (FR-31)', () => {
  it('nothing to say on a normal day', () => {
    expect(stateLine(en, maya, TZ)).toBeNull();
  });
  it('a routine, a pause, the limit reached, and "Almost out" under 15 minutes (never by colour alone)', () => {
    expect(stateLine(en, { ...maya, state: 'routine', routine: { name: 'Bedtime', until: '2026-11-03T12:00:00.000Z' } }, TZ)).toBe('Bedtime until 07:00');
    expect(stateLine(en, { ...maya, state: 'paused', paused_until: '2026-11-02T22:00:00.000Z' }, TZ)).toBe('Paused until 17:00');
    expect(stateLine(en, { ...maya, state: 'limit_reached', time_left: 0 }, TZ)).toBe('Out of time for today');
    expect(stateLine(en, { ...maya, time_left: 10 }, TZ)).toBe('Almost out');
  });
});

describe('the request banner (AC4)', () => {
  const r = (x: Partial<TodayRequest>): TodayRequest => ({ id: 'r1', kind: 'more_time', created_at: '2026-11-02T20:50:00.000Z', ...x });
  it('"Maya asks for 15 more minutes" with the note in quotes', () => {
    expect(requestTitle(en, maya, r({ minutes: 15 }))).toBe('Maya asks for 15 more minutes');
    expect(requestNote(en, r({ note: 'Finishing my Minecraft build with Zoe' }))).toBe('“Finishing my Minecraft build with Zoe”');
    expect(requestNote(fr, r({ note: 'Je finis ma construction' }))).toBe('« Je finis ma construction »');
    expect(requestNote(en, r({}))).toBeNull();
  });
  it('without the minutes (Today names the kind only so far), still says what is asked', () => {
    expect(requestTitle(en, maya, r({}))).toBe('Maya asks for more time');
    expect(requestTitle(fr, maya, r({}))).toBe('Maya demande plus de temps');
  });
  it('an unblock request names the site for an under-13, never for a teen (FR-5)', () => {
    expect(requestTitle(en, maya, r({ kind: 'unblock_site', target: 'scratch.mit.edu' }))).toBe('Maya asks to unblock scratch.mit.edu');
    expect(requestTitle(en, sam, r({ kind: 'unblock_site', target: 'reddit.com' }))).toBe('Sam asks to unblock a site');
    expect(requestTitle(en, maya, r({ kind: 'unblock_site' }))).toBe('Maya asks to unblock a site');
    expect(requestTitle(en, maya, r({ kind: 'rule_change' }))).toBe('Maya asks to change a rule');
    expect(requestTitle(en, maya, r({ kind: 'something_new' }))).toBe('Maya has a request');
  });
  it('a teen\'s note is not shown on Today (it could name an app or a site)', () => {
    const today: TodayDTO = { date: '2026-11-02', family_name: 'The Morenos', children: [{ ...sam, open_requests: [r({ id: 's1', kind: 'more_time', minutes: 30, note: 'Fortnite finale' } as Partial<TodayRequest>)] }] };
    const [w] = waitingRequests(en, today);
    expect(w).toMatchObject({ id: 's1', childId: 'sam', title: 'Sam asks for 30 more minutes', note: null });
  });
  it('lists every child\'s open requests, oldest first, each opening Requests and alerts on it', () => {
    const today: TodayDTO = {
      date: '2026-11-02',
      family_name: 'The Morenos',
      children: [
        { ...maya, open_requests: [r({ id: 'm1', created_at: '2026-11-02T20:55:00.000Z', minutes: 15, note: 'Please' })] },
        { ...sam, open_requests: [r({ id: 's1', created_at: '2026-11-02T20:40:00.000Z' })] },
      ],
    };
    expect(waitingRequests(en, today)).toEqual([
      { id: 's1', childId: 'sam', title: 'Sam asks for more time', note: null, href: '/family/requests?request=s1' },
      { id: 'm1', childId: 'maya', title: 'Maya asks for 15 more minutes', note: '“Please”', href: '/family/requests?request=m1' },
    ]);
    expect(answerHref('a b')).toBe('/family/requests?request=a%20b');
  });
});

describe('the date in the header (AC1)', () => {
  it('as the locale writes it', () => {
    setLocale('en-US', false);
    expect(formatTodayDate('2026-10-31')).toBe('Saturday, Oct 31');
    setLocale('fr-CA', false);
    expect(formatTodayDate('2026-10-31')).toBe('samedi 31 oct.');
  });
});

describe('refresh when the page is visible again (AC6, S2-14)', () => {
  function fakeDoc() {
    const target = new EventTarget();
    const doc = Object.assign(target, { visibilityState: 'visible' as DocumentVisibilityState });
    const flip = (v: DocumentVisibilityState) => {
      doc.visibilityState = v;
      target.dispatchEvent(new Event('visibilitychange'));
    };
    return { doc, flip };
  }
  it('calls once per hidden → visible, never on hiding, and stops when unsubscribed', () => {
    const { doc, flip } = fakeDoc();
    let n = 0;
    const off = onBecameVisible(doc, () => n++);
    flip('hidden');
    expect(n).toBe(0);
    flip('visible');
    expect(n).toBe(1);
    flip('visible'); // no hide in between: not a return to the page
    expect(n).toBe(1);
    flip('hidden');
    flip('visible');
    expect(n).toBe(2);
    off();
    flip('hidden');
    flip('visible');
    expect(n).toBe(2);
  });
});
