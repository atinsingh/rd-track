import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { TodayDTO } from '@openkin/contracts';
import FamilyHubPage from '@/app/(app)/family/members/page';
import PlacesPage from '@/app/(app)/family/places/page';
import { translate } from '@/lib/i18n';
import { setLocale } from '@/lib/locale';
import { offlineAsOf } from '@/lib/offline';
import { OfflineNotice } from './OfflineNotice';
import { OfflineToday } from './OfflineToday';

/**
 * OK-149: the offline notice (AC4), Today rendered from the cached DTO (AC4, AC5), the Places
 * "Coming soon" state (AC2) and the Family tab (AC1). Server markup; axe runs in the e2e suite.
 */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const TODAY: TodayDTO = {
  date: '2026-11-02',
  family_name: 'The Morenos',
  children: [
    {
      tier: 'detail',
      child_id: 'c1',
      date: '2026-11-02',
      used_minutes: 70,
      top_apps: [{ app_id: 'a', name: 'Minecraft', category: 'games', minutes: 40 }],
      display_name: 'Maya',
      color: 'amber',
      budget: { weekday: 'mon', minutes: 120, bonus_minutes: 0 },
      time_left: 50,
      state: 'normal',
      routine: null,
      paused_until: null,
      devices_line: [{ device_id: 'd1', name: 'MacBook', os: 'macos', online: true, last_seen_at: null }],
      open_requests: [],
    },
    {
      tier: 'category',
      child_id: 'c2',
      date: '2026-11-02',
      used_minutes: 30,
      categories: [{ category: 'social', minutes: 30 }],
      display_name: 'Sam',
      color: 'violet',
      budget: { weekday: 'mon', minutes: 90, bonus_minutes: 0 },
      time_left: 60,
      state: 'normal',
      routine: null,
      paused_until: null,
      devices_line: [],
      open_requests: [],
    },
  ],
};
const SAVED = '2026-11-02T21:05:00.000Z';
const TZ = 'America/Toronto';

afterEach(() => setLocale('en-GB', false));

describe('the offline notice (AC4)', () => {
  it('says Today is the saved copy, and when, and that changes need the internet', () => {
    const out = html(<OfflineNotice savedAt={SAVED} timezone={TZ} />);
    expect(out).toMatch(/role="status"/);
    expect(text(out)).toContain('You’re offline. Showing Today as of 16:05.');
    expect(text(out)).toContain('Connect to the internet to change rules.');
  });
  it('ends with one full stop when the time already has one ("1:58 p.m.", en-CA)', () => {
    setLocale('en-CA', false);
    const out = text(html(<OfflineNotice savedAt="2026-11-02T18:58:00.000Z" timezone={TZ} />));
    expect(out).toMatch(/Showing Today as of 1:58\s?p\.m\.\s/);
    expect(out).not.toContain('..');
  });
  it('without a saved Today, says only that the app is offline', () => {
    const out = text(html(<OfflineNotice savedAt={null} timezone={TZ} />));
    expect(out).toContain('You’re offline.');
    expect(out).not.toContain('Showing Today');
    expect(out).toContain('Connect to the internet to change rules.');
  });
  // Server markup always renders in the server's language (useT hydrates safely), so French is
  // checked on the catalogue with the fr-CA formatter; the e2e suite covers the rendered page.
  it('is in French for a French-speaking parent, with the French time', () => {
    setLocale('fr-CA', false);
    expect(translate('fr', 'offline.asOf', { time: offlineAsOf(SAVED, TZ) })).toBe('Vous êtes hors ligne. Voici Aujourd’hui tel qu’à 16 h 05.');
    expect(translate('fr', 'offline.noWrites')).toBe('Connectez-vous à Internet pour modifier les règles.');
  });
});

describe('Today offline, from the cached Today (AC4, AC5)', () => {
  const out = html(<OfflineToday today={TODAY} savedAt={SAVED} timezone={TZ} />);

  it('has the family name as the page title and the offline notice above it', () => {
    expect(out).toMatch(/<h1[^>]*>The Morenos<\/h1>/);
    expect(text(out)).toContain('Showing Today as of 16:05.');
    expect(out.indexOf('Showing Today')).toBeLessThan(out.indexOf('<h1'));
  });
  it('has one card per child, named by the child, with the time left against the budget (the online cards, OK-121)', () => {
    expect(out).toMatch(/<section[^>]*aria-label="Maya"/);
    expect(out).toMatch(/<section[^>]*aria-label="Sam"/);
    expect(text(out)).toContain('50 min left of 2 h');
    expect(out).toMatch(/role="meter"/);
  });
  it('marks the teen and shows no app, site or title for him (FR-5)', () => {
    const samCard = out.slice(out.indexOf('aria-label="Sam"'));
    expect(text(samCard)).toContain('Teen');
    expect(samCard).not.toMatch(/<li/);
    // Maya (under 13) keeps her apps offline too, as online (OK-121).
    expect(text(out.slice(out.indexOf('aria-label="Maya"'), out.indexOf('aria-label="Sam"')))).toContain('Minecraft 40 min');
  });
  it('keeps the navigation: a Main landmark with Today · Rules · Places · Family, Today current', () => {
    expect(out).toMatch(/<nav[^>]*aria-label="Main"/);
    const tabs = [...out.slice(out.indexOf('aria-label="Tabs"')).matchAll(/<a[^>]*href="([^"]+)"[^>]*>(?:(?!<\/a>).)*?<span[^>]*>([^<]+)<\/span><\/a>/gs)].map((m) => [m[1], m[2]]);
    expect(tabs).toEqual([
      ['/family', 'Today'],
      ['/family/rules', 'Rules'],
      ['/family/places', 'Places'],
      ['/family/members', 'Family'],
    ]);
    const tabList = out.slice(out.indexOf('aria-label="Tabs"'));
    expect(tabList).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/family"/);
    expect((tabList.match(/aria-current="page"/g) ?? []).length).toBe(1);
  });
  it('has nothing to press that would change anything', () => {
    expect(out).not.toMatch(/<button(?![^>]*disabled)/);
    expect(out).not.toMatch(/<form\b/);
  });
});

describe('Places before R2 (AC2)', () => {
  it('says "Coming soon" under the large title', () => {
    const out = html(<PlacesPage />);
    expect(out).toMatch(/<h1[^>]*>Places<\/h1>/);
    expect(text(out)).toContain('Coming soon');
  });
  it('in French too', () => {
    expect(translate('fr', 'fam.places.title')).toBe('Lieux');
    expect(translate('fr', 'fam.places.soon')).toBe('Bientôt disponible');
    expect(translate('fr', 'fam.tab.places')).toBe('Lieux');
    expect(translate('fr', 'fam.tab.family')).toBe('Famille');
  });
});

describe('the Family tab (AC1)', () => {
  it('has the large title and links to connecting a computer, removal protection and the account', () => {
    const out = html(<FamilyHubPage />);
    expect(out).toMatch(/<h1[^>]*>Family<\/h1>/);
    for (const href of ['/family/children/new', '/family/connect', '/family/protection', '/me/settings']) expect(out, href).toContain(`href="${href}"`);
  });
});
