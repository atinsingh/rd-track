import { describe, expect, it } from 'vitest';
import { FAMILY_RULE_DEFAULTS, type FamilyRules } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import {
  MAX_SITES,
  addApp,
  addSites,
  appIdFor,
  appName,
  appsDiffer,
  appsSummary,
  isProtectedSite,
  resetApps,
  resetWeb,
  setWebField,
  webDiffers,
  webSummary,
} from './webRules';

/**
 * OK-128 (PRD FR-25, FR-26, FR-77; board Rules.dc.html "Websites", "Apps"): the pure rules of
 * the Websites and Apps editors — the summary rows, the list editors' checks, and a child's
 * per-setting override with Reset to family.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const rules = (over: Partial<FamilyRules> = {}): FamilyRules => ({ ...FAMILY_RULE_DEFAULTS, ...over, web: { ...FAMILY_RULE_DEFAULTS.web, ...over.web } });

describe('sites (AC1, AC2, AC4)', () => {
  it('normalises a pasted link to its domain (https://khanacademy.org/x → khanacademy.org)', () => {
    expect(addSites([], 'https://khanacademy.org/x', [])).toEqual({ ok: true, items: ['khanacademy.org'], added: ['khanacademy.org'] });
    expect(addSites([], 'https://www.KhanAcademy.org/x?y=1', [])).toMatchObject({ ok: true, items: ['khanacademy.org'] });
  });

  it('refuses words that are not a domain ("khan academy"), adding nothing', () => {
    expect(addSites(['code.org'], 'khan academy', [])).toEqual({ ok: false, error: 'notDomain', item: 'khan academy' });
  });

  it('adds several pasted sites at once, skipping ones already listed', () => {
    expect(addSites(['code.org'], 'scratch.mit.edu, code.org\nwikipedia.org', [])).toEqual({
      ok: true,
      items: ['code.org', 'scratch.mit.edu', 'wikipedia.org'],
      added: ['scratch.mit.edu', 'wikipedia.org'],
    });
  });

  it('allows up to 500 sites and refuses the 501st, adding nothing', () => {
    const full = Array.from({ length: MAX_SITES - 1 }, (_, i) => `site${i}.example`);
    expect(MAX_SITES).toBe(500);
    expect(addSites(full, 'one.example', [])).toMatchObject({ ok: true });
    expect(addSites(full, 'one.example two.example', [])).toEqual({ ok: false, error: 'tooMany' });
  });

  it('refuses a help line in the blocked list (FR-77), including a page or a subdomain of it', () => {
    const helpLines = ['kidshelpphone.ca', 'jeunessejecoute.ca'];
    expect(isProtectedSite('kidshelpphone.ca', helpLines)).toBe(true);
    expect(isProtectedSite('chat.kidshelpphone.ca', helpLines)).toBe(true);
    expect(isProtectedSite('notkidshelpphone.ca', helpLines)).toBe(false);
    expect(addSites([], 'kidshelpphone.ca/chat', helpLines)).toEqual({ ok: false, error: 'protected', item: 'kidshelpphone.ca' });
  });
});

describe('apps (AC5)', () => {
  it('knows Khan Academy by name and by id; an unknown id stays as typed (lower case)', () => {
    expect(appIdFor('Khan Academy')).toBe('org.khanacademy.app');
    expect(appIdFor('  khan academy ')).toBe('org.khanacademy.app');
    expect(appIdFor('Com.Example.App')).toBe('com.example.app');
    expect(appIdFor('')).toBeNull();
    expect(appName('org.khanacademy.app')).toBe('Khan Academy');
    expect(appName('com.example.app')).toBe('com.example.app');
  });

  it('adds an always-allowed app, and refuses one that is blocked with its name', () => {
    expect(addApp([], 'Khan Academy', [])).toEqual({ ok: true, items: ['org.khanacademy.app'], added: ['org.khanacademy.app'] });
    expect(addApp([], 'Khan Academy', ['org.khanacademy.app'])).toEqual({ ok: false, error: 'blocked', item: 'Khan Academy' });
    expect(addApp(['org.khanacademy.app'], 'org.khanacademy.app', [])).toEqual({ ok: true, items: ['org.khanacademy.app'], added: [] });
    expect(addApp([], 'a/b', [])).toEqual({ ok: false, error: 'notApp', item: 'a/b' });
  });
});

describe('the summary rows (board: "Websites", "Apps")', () => {
  // Once the filter is in force (OK-208): the board's "Adult sites blocked · SafeSearch on".
  const all = new Set(['adult', 'malware', 'phishing', 'gambling', 'social'] as const);

  it('Websites: never "blocked" before the filter is in force on the child’s computers (OK-1001)', () => {
    expect(webSummary(en, rules().web)).toBe('Adult sites: not blocked yet · SafeSearch on');
    expect(webSummary(en, rules().web, all)).toBe('Adult sites blocked · SafeSearch on');
  });

  it('names the lists and any category turned off', () => {
    const web = { ...rules().web, block_gambling: false, safe_search: false, blocked_domains: ['roblox.com'], allowed_domains: ['khanacademy.org', 'code.org'] };
    expect(webSummary(en, web, all)).toBe('Adult sites blocked · Gambling sites allowed · SafeSearch off · 1 site blocked · 2 sites always allowed');
    expect(webSummary(en, { ...web, block_adult: false })).toMatch(/^Adult sites allowed · /);
  });

  it('names social media only when a parent turned it on, and never as blocked before its list is in force (OK-1001)', () => {
    expect(webSummary(en, { ...rules().web, block_social: true })).toBe('Adult sites: not blocked yet · Social media: not blocked yet · SafeSearch on');
    expect(webSummary(fr, { ...rules().web, block_social: true })).toBe('Sites pour adultes : pas encore bloqués · Réseaux sociaux : pas encore bloqués · SafeSearch activé');
    expect(webSummary(en, { ...rules().web, block_social: true }, all)).toBe('Adult sites blocked · Social media blocked · SafeSearch on');
  });

  it('is in French from the FR catalogue', () => {
    expect(webSummary(fr, rules().web, all)).toBe('Sites pour adultes bloqués · SafeSearch activé');
  });

  it('Apps: "Khan Academy always allowed", then blocked apps and limits', () => {
    expect(appsSummary(en, rules({ always_allowed_apps: ['org.khanacademy.app'] }))).toBe('Khan Academy always allowed');
    expect(appsSummary(en, rules({ blocked_apps: ['com.roblox.client'], app_limits: [{ app: 'com.mojang.minecraft', minutes: 90 }] }))).toBe(
      'Roblox not allowed · Minecraft 1 h 30 a day',
    );
    expect(appsSummary(en, rules())).toBe('No app rules');
  });
});

describe('a child’s override, one setting at a time', () => {
  it('sets one web setting for the child only, and Reset to family drops them all', () => {
    const doc = setWebField({ daily_budget: { sat: 60 } }, 'block_gambling', false);
    expect(doc).toEqual({ daily_budget: { sat: 60 }, web: { block_gambling: false } });
    expect(webDiffers(doc)).toBe(true);
    expect(resetWeb(doc)).toEqual({ daily_budget: { sat: 60 } });
    expect(webDiffers({})).toBe(false);
  });

  it('the apps differ when the child sets blocked, always-allowed or limited apps; Reset drops all three', () => {
    const doc = { always_allowed_apps: ['org.khanacademy.app'], blocked_apps: [], allow_requests: false };
    expect(appsDiffer(doc)).toBe(true);
    expect(resetApps(doc)).toEqual({ allow_requests: false });
    expect(appsDiffer({ allow_requests: false })).toBe(false);
  });
});
