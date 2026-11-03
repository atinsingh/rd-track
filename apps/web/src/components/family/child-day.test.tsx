import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChildDayCategoryDTO, ChildDayDetailDTO } from '@openkin/contracts';
import { ChildDayGone, ChildDayView } from './ChildDay';

/**
 * OK-131 — a child's day as rendered (server markup; axe, FR and the three viewports run in the
 * e2e suite). Board: ChildDay.dc.html.
 */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
const TZ = 'America/Toronto';
const NOW = Date.parse('2026-11-02T21:00:00.000Z');

const devices = [{ device_id: '00000000-0000-4000-8000-0000000000d1', name: 'MacBook', os: 'macos', online: true, last_seen_at: '2026-11-02T20:59:00.000Z' }];
const maya: ChildDayDetailDTO = {
  tier: 'detail',
  child_id: 'maya',
  date: '2026-11-02',
  screen_time: 155,
  budget: { weekday: 'mon', minutes: 180, bonus_minutes: 0 },
  categories: [{ category: 'games', minutes: 70 }],
  devices,
  apps: [
    { app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70, rule_note: { kind: 'limit', minutes: 90 } },
    { app_id: 'org.khanacademy.app', name: 'Khan Academy', category: 'school', minutes: 40, rule_note: { kind: 'always_allowed' } },
  ],
};
const sam: ChildDayCategoryDTO = {
  tier: 'category',
  child_id: 'sam',
  date: '2026-11-02',
  screen_time: 190,
  budget: { weekday: 'mon', minutes: 240, bonus_minutes: 0 },
  categories: [
    { category: 'social', minutes: 65 },
    { category: 'games', minutes: 40 },
  ],
  devices,
  rules: { limits: [{ rule_kind: 'app_limit', category: 'games' }], blocked_count: 1, always_allowed_count: 0 },
};

describe('ChildDayView (OK-131)', () => {
  it('AC1: Maya’s day: the meter with its text, Apps today as a list of name, rule and time, devices, links', () => {
    const out = html(<ChildDayView child={{ id: 'maya', display_name: 'Maya' }} day={maya} tz={TZ} now={NOW} />);
    const words = text(out);
    expect(words).toContain('Screen time');
    expect(words).toContain('2 h 35 of 3 h');
    expect(out).toMatch(/role="meter"[^>]*aria-valuetext="2 hours 35 minutes used of 3 hours"/);
    expect(out).toMatch(/<h2[^>]*>Apps today<\/h2>/);
    expect(words).toMatch(/Minecraft Limit 1 h 30 a day 1 h 10/);
    expect(words).toMatch(/Khan Academy Always allowed 40 min/);
    expect(out.match(/<ul[^>]*aria-label="Apps today"/g)).toHaveLength(1);
    expect(words).toContain('MacBook online');
    expect(out).toContain('href="/family/children/maya/activity"');
    expect(words).toContain('Maya’s activity');
    expect(out).toContain('href="/family/rules?child=maya"');
    expect(words).toContain('Maya’s rules');
    expect(out).toContain('href="/family/children/maya/settings"');
  });

  it('AC4: no stretch control (Pause now, +15 min today, the hourly timeline)', () => {
    const words = text(html(<ChildDayView child={{ id: 'maya', display_name: 'Maya' }} day={maya} tz={TZ} now={NOW} />));
    for (const s of ['Pause now', '+15 min', 'Noon']) expect(words).not.toContain(s);
  });

  it('AC2: Sam’s day: time per category and the rules without per-app minutes; no app key renders', () => {
    const out = html(<ChildDayView child={{ id: 'sam', display_name: 'Sam' }} day={sam} tz={TZ} now={NOW} />);
    const words = text(out);
    expect(words).toContain('3 h 10 of 4 h');
    expect(out).toMatch(/<h2[^>]*>Time by category<\/h2>/);
    expect(words).toMatch(/Social 1 h 05/);
    expect(words).toContain('Games has a time limit');
    expect(words).toContain('1 app not allowed');
    expect(words).not.toContain('Apps today');
    expect(out).toContain('href="/family/children/sam/activity"');
  });

  it('AC3: nothing used yet today', () => {
    const empty = { ...maya, screen_time: 0, apps: [], categories: [] };
    expect(text(html(<ChildDayView child={{ id: 'maya', display_name: 'Maya' }} day={empty} tz={TZ} now={NOW} />))).toContain('Nothing used yet today.');
  });

  it('AC5: a removed child: the line and a link to Today', () => {
    const out = html(<ChildDayGone />);
    expect(text(out)).toContain('This child is no longer in your family.');
    expect(out).toContain('href="/family"');
  });
});
