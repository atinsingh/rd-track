import { describe, expect, it } from 'vitest';
import { hostOf, isUrlShaped, normalizeAppId, normalizeDomain } from '../src/targets';
import { partialFamilyRulesSchema } from '../src/family';
import { usageDayV1 } from '../src/family-device';

/**
 * CR1-1 / CR2-1 / counsel F3: one normaliser for every domain and app id Openkin stores or
 * compares. A host only, lower case, no trailing dot, IDN as A-labels (punycode); anything
 * URL-shaped is refused by `normalizeDomain` and reduced to its host by `hostOf`.
 */
describe('normalizeDomain', () => {
  it('lower-cases, strips one trailing dot and converts IDN to punycode', () => {
    expect(normalizeDomain('KidsHelpPhone.ca.')).toBe('kidshelpphone.ca');
    expect(normalizeDomain('  kidshelpphone.ca ')).toBe('kidshelpphone.ca');
    expect(normalizeDomain('jeunessejécoute.ca')).toBe('xn--jeunessejcoute-jkb.ca');
    expect(normalizeDomain('xn--jeunessejcoute-jkb.ca')).toBe('xn--jeunessejcoute-jkb.ca');
  });

  it('refuses every URL shape: scheme, path, query, fragment, port, user info', () => {
    for (const s of ['kidshelpphone.ca/chat', 'https://kidshelpphone.ca', 'https://kidshelpphone.ca/chat?x=1', 'kidshelpphone.ca:443', 'kidshelpphone.ca#a', 'a@kidshelpphone.ca', 'kids helpphone.ca']) {
      expect(isUrlShaped(s), s).toBe(true);
      expect(normalizeDomain(s), s).toBeNull();
    }
  });

  it('refuses what is not a registrable domain', () => {
    for (const s of ['', 'localhost', 'ca', '-x.ca', 'x..ca', '1.2.3.4', 'a'.repeat(64) + '.ca']) expect(normalizeDomain(s), s).toBeNull();
  });

  it('an IDN look-alike stays a different domain: it is not the help line (written down on purpose)', () => {
    // Cyrillic "о" in place of the Latin "o".
    const lookAlike = normalizeDomain('kidshelpphоne.ca');
    expect(lookAlike).toMatch(/^xn--/);
    expect(lookAlike).not.toBe('kidshelpphone.ca');
    expect(normalizeDomain('kidshe1pphone.ca')).toBe('kidshe1pphone.ca');
  });
});

describe('hostOf (the lenient form, for matching only)', () => {
  it('reduces any URL-shaped input to its normalised host', () => {
    for (const s of ['kidshelpphone.ca/chat', 'KidsHelpPhone.ca.', 'kidshelpphone.ca:443', 'https://kidshelpphone.ca', 'HTTPS://KidsHelpPhone.ca./chat?x#y', 'user@kidshelpphone.ca']) {
      expect(hostOf(s), s).toBe('kidshelpphone.ca');
    }
    expect(hostOf('https://jeunessejécoute.ca/aide')).toBe('xn--jeunessejcoute-jkb.ca');
    expect(hostOf('not a host')).toBeNull();
  });
});

describe('normalizeAppId', () => {
  it('trims and lower-cases; refuses URLs and paths', () => {
    expect(normalizeAppId(' Com.Example.Help ')).toBe('com.example.help');
    expect(normalizeAppId('Teams.exe')).toBe('teams.exe');
    for (const s of ['', 'https://x.com', 'com.x/y', 'a:b', 'x'.repeat(201)]) expect(normalizeAppId(s), s).toBeNull();
  });
});

describe('the contracts use the normaliser', () => {
  it('rules lists store hosts and app ids in canonical form', () => {
    const r = partialFamilyRulesSchema.parse({
      web: { blocked_domains: ['Roblox.com.', 'jeunessejécoute.ca'], allowed_domains: ['KhanAcademy.org'] },
      blocked_apps: ['Com.Roblox.Client'],
      always_allowed_apps: ['Com.Khan.App'],
    });
    expect(r.web?.blocked_domains).toEqual(['roblox.com', 'xn--jeunessejcoute-jkb.ca']);
    expect(r.web?.allowed_domains).toEqual(['khanacademy.org']);
    expect(r.blocked_apps).toEqual(['com.roblox.client']);
    expect(r.always_allowed_apps).toEqual(['com.khan.app']);
    expect(partialFamilyRulesSchema.safeParse({ web: { blocked_domains: ['https://x.com/a'] } }).success).toBe(false);
  });

  it('usage.v1 sites and blocked site targets are normalised hosts; a URL-shaped one is refused', () => {
    const d = usageDayV1.parse({
      local_date: '2026-10-26',
      total_minutes: 10,
      sites: [{ domain: 'Roblox.com.', minutes: null, visits: 1 }],
      blocked: [
        { kind: 'site', target: 'KidsHelpPhone.ca.', count: 1 },
        { kind: 'app', target: 'Com.Roblox.Client', count: 1 },
      ],
    });
    expect(d.sites?.[0]?.domain).toBe('roblox.com');
    expect(d.blocked?.map((b) => b.target)).toEqual(['kidshelpphone.ca', 'com.roblox.client']);
    for (const target of ['kidshelpphone.ca/chat', 'https://kidshelpphone.ca', 'kidshelpphone.ca:443']) {
      expect(usageDayV1.safeParse({ local_date: '2026-10-26', total_minutes: 1, blocked: [{ kind: 'site', target, count: 1 }] }).success, target).toBe(false);
    }
  });
});
