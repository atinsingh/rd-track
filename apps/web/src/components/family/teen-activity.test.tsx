import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ActivityCategoryDTO } from '@openkin/contracts';
import { TeenActivityView } from './TeenActivity';

/** OK-138 — the teen activity view as rendered (board TeenActivity.dc.html). */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

const sam: ActivityCategoryDTO = {
  tier: 'category',
  child_id: 'sam',
  range: 'today',
  from: '2026-11-02',
  to: '2026-11-02',
  total: 190,
  footer_facts: ['messages_never_shown'],
  badge: { age: 15 },
  teen_age: 13,
  budget: { minutes: 240, bonus_minutes: 0 },
  categories: [
    { category: 'social', minutes: 65, pct: 34 },
    { category: 'games', minutes: 40, pct: 21 },
  ],
  blocked_count: 2,
};

describe('TeenActivityView (OK-138)', () => {
  it('AC1, AC2, AC6: badge, intro, total, categories with text values, the blocked count', () => {
    const out = html(<TeenActivityView name="Sam" activity={sam} />);
    const words = text(out);
    expect(words).toContain('TEEN · 15');
    expect(words).toContain('Since Sam turned 13 you see time by category only: not the apps, sites or videos.');
    expect(words).toContain('3 h 10 of 4 h');
    expect(out).toMatch(/<ul[^>]*aria-label="Time by category"/);
    expect(out).toContain('aria-label="Social, 1 h 05, 34%"');
    expect(words).toContain('Blocked today: 2 tries · Sam saw the block page');
    expect(words).toContain('Sam can see this same list.');
  });

  it('AC5: no "Talk about it" link, and no link at all', () => {
    const out = html(<TeenActivityView name="Sam" activity={sam} />);
    expect(text(out)).not.toMatch(/Talk about it/);
    expect(out).not.toContain('<a ');
  });

  it('no activity: the empty line', () => {
    expect(text(html(<TeenActivityView name="Sam" activity={{ ...sam, total: 0, categories: [], blocked_count: 0 }} />))).toContain('No activity yet for this day.');
  });
});
