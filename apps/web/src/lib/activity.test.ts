import { describe, expect, it } from 'vitest';
import type { ActivityDetailDTO } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import { activityEmpty, activityFooter, appMeta, siteMeta, siteTime } from './activity';

/**
 * OK-137 — the under-13 activity screen, the pure part (FR-43, FR-46, FR-45; board
 * Activity.dc.html): each site's line ("google.com — Search · SafeSearch on — 12 min",
 * "roblox.com — Games · 2 tries — Blocked"), each app's, the footer from `footer_facts`, the
 * empty state.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const rules = { safe_search: true, allowed_domains: ['khanacademy.org'] };

const site = (over: Partial<ActivityDetailDTO['sites'][number]>): ActivityDetailDTO['sites'][number] => ({
  domain: 'example.org',
  category: 'other',
  minutes: 10,
  visits: 1,
  blocked: false,
  attempts: 0,
  ...over,
});
const devices = [{ device_id: '00000000-0000-4000-8000-0000000000d1', name: 'Maya’s MacBook', os: 'macos', online: true, last_seen_at: null }];
const maya: ActivityDetailDTO = {
  tier: 'detail',
  child_id: '00000000-0000-4000-8000-000000000001',
  range: 'today',
  from: '2026-11-02',
  to: '2026-11-02',
  total: 155,
  footer_facts: ['messages_never_shown'],
  sites: [site({ domain: 'google.com', category: 'browsing', minutes: 12 })],
  apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70 }],
  devices,
};

describe('activity lines (OK-137)', () => {
  it('AC1: a search engine says SafeSearch; a blocked site its tries; an always-allowed site says so', () => {
    expect(siteMeta(en, site({ domain: 'google.com', category: 'browsing' }), rules)).toBe('Search · SafeSearch on');
    expect(siteMeta(en, site({ domain: 'google.com', category: 'browsing' }), { ...rules, safe_search: false })).toBe('Search');
    expect(siteMeta(en, site({ domain: 'roblox.com', category: 'games', blocked: true, attempts: 2, minutes: 0 }), rules)).toBe('Games · 2 tries');
    expect(siteMeta(en, site({ domain: 'casino.example', category: 'other', blocked: true, attempts: 1, minutes: null }), rules)).toBe('Other · 1 try');
    expect(siteMeta(en, site({ domain: 'khanacademy.org', category: 'school' }), rules)).toBe('School · always allowed');
    expect(siteMeta(fr, site({ domain: 'roblox.com', category: 'games', blocked: true, attempts: 2 }), rules)).toBe('Jeux · 2 tentatives');
    expect(siteMeta(fr, site({ domain: 'google.com', category: 'browsing' }), rules)).toBe('Recherche · SafeSearch activé');
  });

  it('AC1: a site’s time; without minutes (Android, DNS only), its visits', () => {
    expect(siteTime(en, site({ minutes: 12 }))).toBe('12 min');
    expect(siteTime(en, site({ minutes: 75 }))).toBe('1 h 15');
    expect(siteTime(en, site({ minutes: null, visits: 2 }))).toBe('2 visits');
    expect(siteTime(en, site({ minutes: null, visits: 1 }))).toBe('1 visit');
    expect(siteTime(en, site({ minutes: null, blocked: true, attempts: 2 }))).toBe('0 min');
    expect(siteTime(fr, site({ minutes: null, visits: 2 }))).toBe('2 visites');
  });

  it('an app’s category', () => {
    expect(appMeta(en, maya.apps[0]!)).toBe('Games');
    expect(appMeta(fr, maya.apps[0]!)).toBe('Jeux');
  });

  it('AC3: the footer names the devices, says Maya sees the same list, and that messages are never shown', () => {
    expect(activityFooter(en, 'Maya', maya)).toEqual(['From Maya’s MacBook.', 'Maya can see this same list.', 'Messages and posts are never shown.']);
    const two = { ...maya, devices: [...devices, { ...devices[0]!, device_id: '00000000-0000-4000-8000-0000000000d2', name: 'Maya’s iPhone', os: 'ios' }] };
    const withIos = { ...two, footer_facts: ['messages_never_shown', 'ios_totals_only'] as ActivityDetailDTO['footer_facts'] };
    expect(activityFooter(en, 'Maya', withIos)).toEqual([
      'From Maya’s MacBook and Maya’s iPhone.',
      'iPhone browsing, YouTube and app times stay private to Apple; its screen time is still counted.',
      'Maya can see this same list.',
      'Messages and posts are never shown.',
    ]);
    expect(activityFooter(en, 'Leo', { ...maya, devices: [] })).toEqual(['Leo can see this same list.', 'Messages and posts are never shown.']);
    expect(activityFooter(fr, 'Maya', maya)).toEqual(['Sur Maya’s MacBook.', 'Maya peut voir cette même liste.', 'Les messages et les publications ne sont jamais montrés.']);
  });

  it('AC5: no activity for the period', () => {
    expect(activityEmpty(maya)).toBe(false);
    expect(activityEmpty({ ...maya, total: 0, sites: [], apps: [] })).toBe(true);
  });
});
