import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChildCardDTO, TodayDTO } from '@openkin/contracts';
import { RequestsWaitingList } from './RequestsWaiting';
import { TodayError, TodayView } from './TodayView';

/**
 * OK-121 — the Today screen as rendered (server markup; axe, FR and the viewport checks run in
 * the e2e suite): the header, the request banner, Maya's under-13 card, Sam's teen card, Leo's
 * empty state, the offline variant and the error state. Board: ParentToday.dc.html.
 */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const TZ = 'America/Toronto';

const common = { date: '2026-10-31', routine: null, paused_until: null, open_requests: [] as ChildCardDTO['open_requests'] };
const maya: ChildCardDTO = {
  ...common,
  tier: 'detail',
  child_id: 'maya',
  display_name: 'Maya',
  color: 'amber',
  used_minutes: 155,
  top_apps: [
    { app_id: 'mc', name: 'Minecraft', category: 'games', minutes: 70 },
    { app_id: 'yt', name: 'YouTube', category: 'video', minutes: 45 },
    { app_id: 'ka', name: 'Khan Academy', category: 'school', minutes: 40 },
  ],
  budget: { weekday: 'sat', minutes: 180, bonus_minutes: 0 },
  time_left: 25,
  state: 'normal',
  devices_line: [{ device_id: 'd1', name: 'MacBook', os: 'macos', online: true, last_seen_at: '2026-10-31T20:58:00.000Z' }],
  open_requests: [{ id: 'r1', kind: 'more_time', created_at: '2026-10-31T20:50:00.000Z', minutes: 15, note: 'Finishing my Minecraft build with Zoe' } as ChildCardDTO['open_requests'][number]],
};
const sam: ChildCardDTO = {
  ...common,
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
  devices_line: [{ device_id: 'd2', name: 'Windows laptop', os: 'windows', online: true, last_seen_at: '2026-10-31T20:58:00.000Z' }],
};
const leo: ChildCardDTO = {
  ...common,
  tier: 'detail',
  child_id: 'leo',
  display_name: 'Leo',
  color: 'teal',
  used_minutes: 0,
  top_apps: [],
  budget: { weekday: 'sat', minutes: 180, bonus_minutes: 0 },
  time_left: 180,
  state: 'no_devices',
  devices_line: [],
};
const TODAY: TodayDTO = { date: '2026-10-31', family_name: 'The Morenos', children: [maya, leo, sam] };
const AGES = { maya: 12, leo: 9, sam: 15 };

/** The markup of one child's card (its region, up to the next one). */
function card(out: string, name: string): string {
  const start = out.indexOf(`aria-label="${name}"`);
  expect(start, name).toBeGreaterThan(-1);
  const next = out.indexOf('<section', start + 1);
  return out.slice(start, next === -1 ? undefined : next);
}

describe('the header (AC1)', () => {
  const out = html(<TodayView today={TODAY} ages={AGES} timezone={TZ} />);
  it('reads the date and the family name, the family name as the page title', () => {
    expect(out).toMatch(/<h1[^>]*>The Morenos<\/h1>/);
    // en-GB in unit tests ("Saturday 31 Oct"); en-US "Saturday, Oct 31" is in lib/today.test.ts.
    expect(text(out)).toMatch(/Saturday,? (Oct 31|31 Oct)/);
  });
});

describe('the request banner (AC4, AC8)', () => {
  const out = html(<TodayView today={TODAY} ages={AGES} timezone={TZ} />);
  it('is a region with a heading, before the cards', () => {
    const m = out.match(/<section[^>]*aria-labelledby="([^"]+)"[^>]*>/);
    expect(m).not.toBeNull();
    expect(out).toMatch(new RegExp(`<h2[^>]*id="${m![1]}"[^>]*>Waiting for you</h2>`));
    expect(out.indexOf('Waiting for you')).toBeLessThan(out.indexOf('aria-label="Maya"'));
  });
  it('reads "Maya asks for 15 more minutes" with the note in quotes', () => {
    expect(text(out)).toContain('Maya asks for 15 more minutes');
    expect(text(out)).toContain('“Finishing my Minecraft build with Zoe”');
  });
  it('has Answer, opening Requests and alerts on that request', () => {
    expect(out).toMatch(/<a[^>]*href="\/family\/requests\?request=r1"[^>]*>(<[^>]+>)*Answer/);
  });
  it('is not there when nothing is waiting', () => {
    const quiet = html(<TodayView today={{ ...TODAY, children: [{ ...maya, open_requests: [] }, sam] }} ages={AGES} timezone={TZ} />);
    expect(quiet).not.toContain('Waiting for you');
    expect(quiet).not.toContain('Answer');
  });
  it('offline, Answer cannot be pressed: nothing on the page writes (OK-149 AC4)', () => {
    const off = html(<TodayView today={TODAY} ages={AGES} timezone={TZ} offline />);
    expect(text(off)).toContain('Maya asks for 15 more minutes');
    expect(off).not.toContain('href="/family/requests');
    expect(off).toMatch(/<button[^>]*disabled=""[^>]*>Answer<\/button>/);
  });
});

describe('Maya, under 13 (AC1, AC2, AC8)', () => {
  const out = card(html(<TodayView today={TODAY} ages={AGES} timezone={TZ} />), 'Maya');
  it('has her initial, her name linking to her day, and "12 · MacBook online"', () => {
    expect(out).toMatch(/aria-hidden="true"[^>]*>M<\/span>/);
    expect(out).toMatch(/<h2[^>]*><a[^>]*href="\/family\/children\/maya"[^>]*>Maya<\/a><\/h2>/);
    expect(text(out)).toContain('12 · MacBook online');
  });
  it('says "25 min left of 3 h", with a meter that says it in words', () => {
    expect(text(out)).toContain('25 min left of 3 h');
    expect(out).toMatch(/role="meter"/);
    expect(out).toMatch(/aria-valuetext="25 minutes left of 3 hours"/);
    expect(out).toMatch(/aria-valuemin="0"/);
    expect(out).toMatch(/aria-valuemax="180"/);
    expect(out).toMatch(/aria-valuenow="25"/);
    expect(out).toMatch(/aria-label="Maya’s time left today"/);
  });
  it('lists up to three apps with their time', () => {
    const items = [...out.matchAll(/<li[^>]*>([^<]+)<\/li>/g)].map((m) => m[1]);
    expect(items).toEqual(['Minecraft 1 h 10', 'YouTube 45 min', 'Khan Academy 40 min']);
  });
  it('shows the state when it is not normal', () => {
    const limit = card(html(<TodayView today={{ ...TODAY, children: [{ ...maya, used_minutes: 180, time_left: 0, state: 'limit_reached' }] }} ages={AGES} timezone={TZ} />), 'Maya');
    expect(text(limit)).toContain('Out of time for today');
    expect(text(card(html(<TodayView today={TODAY} ages={AGES} timezone={TZ} />), 'Maya'))).not.toContain('Out of time');
  });
});

describe('Sam, a teen (AC3, FR-5)', () => {
  const page = html(<TodayView today={TODAY} ages={AGES} timezone={TZ} />);
  const out = card(page, 'Sam');
  it('reads "1 h 10 left of 2 h · Social, Video, Games", with the teen badge', () => {
    expect(text(out)).toContain('1 h 10 left of 2 h · Social, Video, Games');
    expect(text(out)).toContain('Teen');
  });
  it('lists no app (the DTO has none), and the page names none of his', () => {
    expect(out).not.toMatch(/<li/);
    expect(out).toMatch(/role="meter"/);
  });
});

describe('a child with no devices (AC5)', () => {
  const out = card(html(<TodayView today={TODAY} ages={AGES} timezone={TZ} />), 'Leo');
  it('reads "No devices yet. Add Leo’s computer to see today here." with a link to Connect devices', () => {
    expect(text(out)).toContain('No devices yet. Add Leo’s computer to see today here.');
    expect(out).toMatch(/<a[^>]*href="\/family\/connect"[^>]*>Connect devices<\/a>/);
  });
  it('has no meter (nothing to measure yet)', () => {
    expect(out).not.toContain('role="meter"');
  });
});

describe('offline (OK-149): the cached Today has no ages', () => {
  it('still renders each card, the status line without the age', () => {
    const out = html(<TodayView today={TODAY} timezone={TZ} offline />);
    expect(text(card(out, 'Maya'))).toContain('MacBook online');
    expect(text(card(out, 'Maya'))).not.toContain('12 ·');
  });
});

describe('a family with no children yet', () => {
  it('says how to start, with Add a child', () => {
    const out = html(<TodayView today={{ ...TODAY, children: [] }} timezone={TZ} />);
    expect(text(out)).toContain('Start your family');
    expect(out).toContain('href="/family/children/new"');
  });
});

describe('the error state (AC7)', () => {
  it('"That didn’t work. Try again in a moment." with Retry', () => {
    const out = html(<TodayError onRetry={() => undefined} />);
    expect(out).toMatch(/role="alert"/);
    expect(text(out)).toContain('That didn’t work. Try again in a moment.');
    expect(out).toMatch(/<button[^>]*>Retry<\/button>/);
  });
});

describe('Requests and alerts until OK-124 builds it: what is waiting, read-only', () => {
  it('lists each open request, marks the one Answer opened, and says answering comes soon', () => {
    const out = html(<RequestsWaitingList today={TODAY} selected="r1" />);
    expect(text(out)).toContain('Maya asks for 15 more minutes');
    expect(out).toMatch(/aria-current="true"/);
    expect(text(out)).toContain('You’ll be able to answer here soon.');
  });
  it('says so when nothing is waiting', () => {
    const out = html(<RequestsWaitingList today={{ ...TODAY, children: [sam] }} selected={null} />);
    expect(text(out)).toContain('Nothing is waiting for you.');
  });
});
