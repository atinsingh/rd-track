import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AlertDTO } from '@openkin/contracts';
import { AlertsList } from './AlertsList';

/** OK-135 — the alerts list as rendered (AC3, AC4, AC7): list items with a time and a named dot. */
const TZ = 'America/Toronto';
const NOW = Date.parse('2026-11-03T22:00:00Z');
const items: AlertDTO[] = [
  { tier: 'category', id: 'a2', kind: 'limit_reached', child_id: 'sam', created_at: '2026-11-03T21:58:00Z', rule_kind: 'app_limit', category: 'games' },
  { tier: 'detail', id: 'a1', kind: 'device_silent', child_id: 'leo', device_name: 'Leo’s tablet', created_at: '2026-11-03T18:40:00Z', closed_at: '2026-11-03T19:05:00Z', closed_reason: 'device_back' },
];
const kids = new Map([
  ['sam', { name: 'Sam', color: '#0369A1' }],
  ['leo', { name: 'Leo', color: '#0E7490' }],
]);
const html = (over: Partial<Parameters<typeof AlertsList>[0]> = {}) =>
  renderToStaticMarkup(<AlertsList items={items} childOf={(id) => kids.get(id) ?? { name: '…', color: '#000' }} tz={TZ} locale="en-CA" now={NOW} more={false} loadingMore={false} onMore={() => undefined} selected="a1" {...over} />);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the alerts list (OK-135)', () => {
  const out = html();
  it('is a region "Alerts" with the day’s heading "Earlier today"', () => {
    expect(out).toMatch(/<section[^>]*aria-labelledby="([^"]+)"/);
    expect(out).toMatch(/<h2[^>]*>Alerts<\/h2>/);
    expect(out).toMatch(/<h3[^>]*>Earlier today<\/h3>/);
  });
  it('each alert is a list item with its title, body, a time element and a dot named by the child', () => {
    expect(text(out)).toContain('Sam reached a Games limit');
    expect(text(out)).toContain('Leo’s tablet stopped checking in');
    expect(text(out)).toContain('It may be off or out of battery. Back online at 2:05 pm.');
    expect(out).toMatch(/<time dateTime="2026-11-03T21:58:00Z"[^>]*>4:58 pm<\/time>/);
    expect([...out.matchAll(/role="img" aria-label="(\w+)"/g)].map((m) => m[1])).toEqual(['Sam', 'Leo']);
    expect(out).toMatch(/<li[^>]*aria-current="true"[^>]*data-alert-id="a1"|<li[^>]*data-alert-id="a1"[^>]*aria-current="true"/);
  });
  it('"Show earlier" only when there is more', () => {
    expect(out).not.toContain('Show earlier');
    expect(html({ more: true })).toMatch(/<button[^>]*>Show earlier<\/button>/);
  });
  it('nothing at all: no section', () => {
    expect(html({ items: [] })).toBe('');
  });
});
