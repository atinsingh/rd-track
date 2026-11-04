import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RequestDTO } from '@openkin/contracts';
import { RequestCard, RequestHistory, type ChildInfo } from './RequestsScreen';

/**
 * OK-124 — the Requests screen as rendered (server markup; the flows, axe, FR, keyboard and the
 * phone layout run in tests/e2e/specs/requests.spec.ts). Board: Requests.dc.html.
 */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const noop = () => undefined;
const TZ = 'America/Toronto';
const NOW = Date.parse('2026-11-02T21:00:00Z');

const maya: ChildInfo = { name: 'Maya', color: '#B4460C', today: { time_left: 25, budget: 180 } };
const sam: ChildInfo = { name: 'Sam', color: '#7C3AED', today: { time_left: 70, budget: 120 } };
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

const card = (over: Partial<Parameters<typeof RequestCard>[0]> = {}) =>
  html(
    <ul>
      <RequestCard request={req()} child={maya} now={NOW} outcome={null} busy={false} failed={false} disabled={false} inline onAnswer={noop} onOpenSheet={noop} {...over} />
    </ul>,
  );

describe('an open request (AC1, AC6)', () => {
  const out = card();
  it('reads "Maya asks for more time", "2 min ago · 25 min left today" and the note in quotes', () => {
    expect(text(out)).toContain('Maya asks for more time');
    expect(text(out)).toContain('2 min ago · 25 min left today');
    expect(text(out)).toContain('“Finishing my Minecraft build with Zoe”');
  });
  it('is an article named by its title, marked with its request id (for the OK-150a sweep)', () => {
    const id = /<article[^>]*aria-labelledby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toMatch(new RegExp(`id="${id}"[^>]*>Maya asks for more time<`));
    expect(out).toMatch(/<li[^>]*data-request-id="r1"/);
  });
  it('the answers are a group named "Answer Maya’s request": +15, +30, +60 min and Not now', () => {
    expect(out).toMatch(/role="group"[^>]*aria-label="Answer Maya’s request"/);
    const buttons = [...out.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);
    expect(buttons).toEqual(['+15 min', '+30 min', '+60 min', 'Not now']);
  });
  it('a note field with a visible label and a 140-character counter', () => {
    const id = /<input[^>]*id="([^"]+)"[^>]*>/.exec(out)?.[1] ?? /<input[^>]*>/.exec(out)?.[0];
    expect(out).toMatch(/<label[^>]*for="[^"]+"[^>]*>Add a note for Maya \(optional\)<\/label>/);
    expect(out).toMatch(/<input[^>]*maxLength="140"/);
    expect(id).toBeTruthy();
    expect(text(out)).toContain('0/140');
    expect(out).toMatch(/<input[^>]*aria-describedby="[^"]+"/);
  });
  it('the request named by Today’s Answer is marked current', () => {
    expect(card({ current: true })).toMatch(/<li[^>]*aria-current="true"/);
    expect(card()).not.toMatch(/aria-current/);
  });
});

describe('on a phone the card opens the answer sheet (NFR-21)', () => {
  const out = card({ inline: false });
  it('one Answer button and no inline answers or note field', () => {
    expect(out).toMatch(/<button[^>]*>Answer<\/button>/);
    expect(out).not.toMatch(/role="group"/);
    expect(out).not.toMatch(/<input/);
  });
});

describe('a teen’s own request is shown as asked (PRD §5.9)', () => {
  it('Sam’s site and note are on his card', () => {
    const out = card({ child: sam, request: req({ child_id: 'sam', kind: 'unblock_site', minutes: undefined, target: 'reddit.com', note: 'For a school project' }) });
    expect(text(out)).toContain('Sam asks to unblock reddit.com');
    expect(text(out)).toContain('“For a school project”');
    const buttons = [...out.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);
    expect(buttons).toEqual(['Allow', 'Not now']);
  });
});

describe('a removal request links to Allow removal (OK-164)', () => {
  it('Review opens Protection; Not now answers here', () => {
    const out = card({ child: { ...maya, name: 'Leo' }, request: req({ kind: 'removal', minutes: undefined, note: undefined, device_id: 'd1' }) });
    // CCc-6: with the device and the request, so the approval answers it.
    expect(out).toMatch(/<a[^>]*href="\/family\/protection\?device=d1&amp;request=r1"[^>]*>Review<\/a>/);
    expect([...out.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1])).toEqual(['Not now']);
  });
});

describe('after an answer, no buttons (AC2, AC3, AC4, AC7)', () => {
  it('"You said yes: +15 min"', () => {
    const out = card({ outcome: { kind: 'mine', request: req({ status: 'approved', answer: { decision: 'approve', minutes: 15 } }) } });
    expect(text(out)).toContain('You said yes: +15 min');
    expect(out).not.toMatch(/<button/);
    expect(out).not.toMatch(/<input/);
  });
  it('"Marc already answered: +30 min"', () => {
    const out = card({ outcome: { kind: 'other', name: 'Marc', answer: '+30 min' } });
    expect(text(out)).toContain('Marc already answered: +30 min');
    expect(out).not.toMatch(/<button/);
  });
  it('expired: "Not answered", and why when it expired while open', () => {
    const out = card({ outcome: { kind: 'expired', late: true } });
    expect(text(out)).toContain('Not answered');
    expect(text(out)).toContain('This request expired before you answered.');
    expect(out).not.toMatch(/<button/);
  });
});

describe('a failed answer (AC5)', () => {
  it('"That didn’t work. Nothing changed. Try again in a moment." and the buttons stay enabled', () => {
    const out = card({ failed: true });
    expect(out).toMatch(/role="alert"[^>]*>That didn’t work. Nothing changed. Try again in a moment.</);
    expect(out).toMatch(/<button[^>]*>\+15 min<\/button>/);
    expect(out).not.toMatch(/<button[^>]*disabled/);
  });
  it('while sending, and offline, the buttons are disabled', () => {
    expect(card({ busy: true })).toMatch(/<button[^>]*disabled=""[^>]*>\+15 min/);
    expect(card({ disabled: true })).toMatch(/<button[^>]*disabled=""[^>]*>\+15 min/);
  });
});

describe('history', () => {
  const items = [
    req({ id: 'h1', status: 'approved', answer: { decision: 'approve', minutes: 30 }, answered_by_name: 'Marc', answered_at: '2026-11-02T20:30:00Z' }),
    req({ id: 'h2', child_id: 'sam', kind: 'unblock_site', minutes: undefined, target: 'reddit.com', note: 'For a school project', status: 'expired' }),
  ];
  const out = html(<RequestHistory items={items} childOf={(id) => (id === 'sam' ? sam : maya)} tz={TZ} now={NOW} />);
  it('a section "Earlier" listing each request with who answered, or "Not answered"', () => {
    expect(out).toMatch(/<h2[^>]*>Earlier<\/h2>/);
    expect(text(out)).toContain('Maya asked for 15 more minutes');
    expect(text(out)).toContain('Marc answered: +30 min · 15:30');
    expect(text(out)).toContain('Sam asked to unblock reddit.com');
    expect(text(out)).toContain('Not answered');
    expect(out).toMatch(/<li[^>]*data-request-id="h2"/);
    expect(out).not.toMatch(/<button/);
  });
  it('nothing at all: no section', () => {
    expect(html(<RequestHistory items={[]} childOf={() => maya} tz={TZ} now={NOW} />)).toBe('');
  });
});
