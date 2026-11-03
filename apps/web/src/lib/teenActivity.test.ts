import { describe, expect, it } from 'vitest';
import type { ActivityCategoryDTO } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import { categoryBarText, teenBadge, teenBlockedLine, teenIntro, teenTotal } from './activity';

/**
 * OK-138 — the teen activity screen, the pure part (FR-44, FR-5; board TeenActivity.dc.html):
 * "TEEN · 15", "Since Sam turned 13 …", the total against the budget, each category's text value,
 * and the blocked line with a count only.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);

const sam: ActivityCategoryDTO = {
  tier: 'category',
  child_id: '00000000-0000-4000-8000-000000000003',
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
    { category: 'video', minutes: 50, pct: 26 },
  ],
  blocked_count: 2,
};

describe('teen activity (OK-138)', () => {
  it('AC1: the badge and the line on what the parents see', () => {
    expect(teenBadge(en, sam)).toBe('TEEN · 15');
    expect(teenBadge(fr, sam)).toBe('ADO · 15');
    expect(teenIntro(en, 'Sam', sam)).toBe('Since Sam turned 13 you see time by category only: not the apps, sites or videos.');
    expect(teenIntro(fr, 'Sam', sam)).toBe('Depuis que Sam a eu 13 ans, vous voyez le temps par catégorie seulement : pas les applications, les sites ni les vidéos.');
  });

  it('AC4: in Québec the age is 14', () => {
    expect(teenIntro(en, 'Maya', { ...sam, teen_age: 14 })).toBe('Since Maya turned 14 you see time by category only: not the apps, sites or videos.');
  });

  it('AC1: the total against the budget, with the bonus; without a limit', () => {
    expect(teenTotal(en, sam)).toBe('3 h 10 of 4 h');
    expect(teenTotal(en, { ...sam, budget: { minutes: 240, bonus_minutes: 15 } })).toBe('3 h 10 of 4 h 15');
    expect(teenTotal(en, { ...sam, budget: { minutes: null, bonus_minutes: 0 } })).toBe('3 h 10 · No limit');
    expect(teenTotal(fr, sam)).toBe('3 h 10 sur 4 h');
  });

  it('AC6: each bar’s text value', () => {
    expect(categoryBarText(en, sam.categories[0]!)).toBe('Social, 1 h 05, 34%');
    expect(categoryBarText(fr, sam.categories[0]!)).toMatch(/^Réseaux sociaux, 1 h 05, 34\s%$/);
  });

  it('AC2: the blocked line is a count only, with no category or site', () => {
    expect(teenBlockedLine(en, 'Sam', sam)).toBe('Blocked today: 2 tries · Sam saw the block page');
    expect(teenBlockedLine(en, 'Sam', { ...sam, blocked_count: 1 })).toBe('Blocked today: 1 try · Sam saw the block page');
    expect(teenBlockedLine(en, 'Sam', { ...sam, blocked_count: 0 })).toBe('Blocked today: none');
    expect(teenBlockedLine(en, 'Sam', { ...sam, range: '7d' })).toBe('Blocked in the last 7 days: 2 tries · Sam saw the block page');
    expect(teenBlockedLine(fr, 'Sam', sam)).toBe('Bloqué aujourd’hui : 2 tentatives · Sam a vu la page de blocage');
  });
});
