import { describe, expect, it } from 'vitest';
import type { ChildTransparencyDTO, RuleFactsDTO } from '@rd/contracts';
import { translate, type Translate } from './i18n';
import { factGroups, previewCanSee, previewNever, previewTitle, protectionLines } from './preview';

/**
 * OK-158 AC5 (FR-2) and OK-129 AC8 — "Preview what Maya sees": the transparency document rendered
 * as the child's own app does, in the child's language and age register, with the rule facts as
 * a definition list by group.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);

const facts: RuleFactsDTO = {
  admin_account: false,
  groups: [
    { group: 'daily_budget', minutes: { mon: 120, tue: 120, wed: 120, thu: 120, fri: 150, sat: 180, sun: 150 } },
    { group: 'bedtime', routines: [{ name: 'Bedtime', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '20:30', end: '07:00' }] },
    { group: 'school', routines: [{ name: 'School', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '08:30', end: '15:00', allow_apps: ['org.khanacademy.app'] }] },
    { group: 'apps', blocked: ['com.roblox.client'], limits: [{ app: 'com.mojang.minecraft', minutes: 90 }] },
    { group: 'apps_always', apps: [] },
    {
      group: 'websites',
      blocked_categories: ['adult'],
      coverage: { adult: 'resolver', malware: 'resolver', phishing: 'resolver', gambling: 'openkin_list', social: 'openkin_list' },
      browsers: ['chrome', 'edge'],
      safe_search: true,
      blocked_domains: [],
      allowed_domains: ['khanacademy.org'],
    },
    { group: 'asking', allowed: true },
    { group: 'protected', always_open: true },
  ],
};

const base = {
  child_id: 'maya',
  adults: [{ name: 'Ana Moreno' }, { name: 'Marc Moreno' }],
  title: 'What Ana and Marc Moreno can see',
  can_see: [],
  never_sees: [],
  facts,
  summary: [],
  devices: [],
  rules: {} as ChildTransparencyDTO['rules'],
};
const maya = { ...base, tier: 'detail', teen: false, parent_sees: ['time_by_app', 'screen_time', 'rules', 'devices', 'requests', 'sites', 'blocked_targets'], never_seen: ['messages', 'screens', 'typing', 'pages', 'contacts'] } as ChildTransparencyDTO;
const sam = { ...base, tier: 'category', teen: true, parent_sees: ['time_by_category', 'screen_time', 'rules', 'devices', 'requests', 'blocked_count'], never_seen: ['apps_sites_videos', 'messages', 'screens', 'typing', 'pages', 'contacts'] } as ChildTransparencyDTO;

describe('the preview (OK-158 AC5)', () => {
  it('names the adults, in the child’s language (French elision)', () => {
    expect(previewTitle(en, maya.adults)).toBe('What Ana and Marc Moreno can see');
    expect(previewTitle(fr, maya.adults)).toBe('Ce qu’Ana et Marc Moreno peuvent voir');
    expect(previewTitle(fr, [{ name: 'Jin Lee' }])).toBe('Ce que Jin Lee peut voir');
  });

  it('under 13: apps and sites; a teen: time by category, never apps, sites or videos', () => {
    expect(previewCanSee(en, maya)).toContain('Which apps you use and for how long each day.');
    expect(previewCanSee(en, maya)).toContain('Which websites you visit, and for how long.');
    const teen = previewCanSee(en, sam);
    expect(teen).toContain('How long you spend on screens each day, by category (like games or school).');
    expect(teen.join(' ')).not.toMatch(/Which apps|Which websites|YouTube/);
    expect(previewNever(en, sam)[0]).toBe('Which apps, websites or videos you use.');
    expect(previewCanSee(fr, maya)[0]).toBe('Les applications que tu utilises et combien de temps chaque jour.');
  });

  it('OK-129 AC8: the rule facts by group, each with a heading and its lines, in the child’s register', () => {
    const groups = factGroups(en, facts);
    expect(groups.map((g) => g.heading)).toEqual(['Screen time', 'Bedtime', 'School and homework', 'Apps', 'Websites', 'Asking for more time', 'Help and health']);
    expect(groups[0]!.lines).toEqual(['Mon 2 h, Tue 2 h, Wed 2 h, Thu 2 h, Fri 2 h 30, Sat 3 h, Sun 2 h 30']);
    expect(groups[1]!.lines).toEqual(['Bedtime: every day, 20:30–07:00']);
    expect(groups[2]!.lines).toEqual(['School: Monday to Friday, 08:30–15:00 · Khan Academy allowed']);
    expect(groups[3]!.lines).toEqual(['Blocked apps: Roblox', 'Minecraft: 1 h 30 a day']);
    expect(groups[4]!.lines).toEqual(['Adult sites blocked in Chrome and Edge', 'SafeSearch on', 'Always allowed sites: khanacademy.org']);
    expect(groups[5]!.lines).toEqual(['You can ask for more time.']);
    expect(groups[6]!.lines).toEqual(['Help lines and health sites are always open to you, and never shown to your parents.']);
    const frGroups = factGroups(fr, facts);
    expect(frGroups[4]!.lines[0]).toBe('Les sites pour adultes sont bloqués dans Chrome et Edge');
    expect(frGroups[5]!.lines).toEqual(['Tu peux demander plus de temps.']);
  });

  it('never the unqualified "Adult sites blocked" without a browser (REC-5); the admin account line', () => {
    const none = { ...facts, admin_account: true, groups: facts.groups.map((g) => (g.group === 'websites' ? { ...g, browsers: [] } : g)) } as RuleFactsDTO;
    const groups = factGroups(en, none);
    expect(groups.find((g) => g.heading === 'Websites')!.lines[0]).toBe('Adult sites aren’t blocked yet: no browser has the Clearkin extension on.');
    expect(groups.at(-1)!.lines).toContain('Some rules can be turned off on this computer');
  });

  it('each device’s protection line, in the child’s language', () => {
    const d = { device_id: 'd1', name: 'Maya’s MacBook', os: 'macos' as const, effective: 'on' as const, line: 'child.protection.computer' as const, admin: true, lines: ['x'] };
    expect(protectionLines(en, [d])).toEqual([
      { device: 'Maya’s MacBook', lines: ['Only a parent can remove Clearkin from your account. An adult with this computer’s admin password can also remove it.', 'An adult with this computer’s admin password can remove Clearkin.'] },
    ]);
    expect(protectionLines(fr, [{ ...d, admin: false, line: 'child.protection.told' }])[0]!.lines).toEqual(['Ton parent est averti si Clearkin est retiré.']);
  });
});

describe('OK-1001 list categories in the preview', () => {
  const withWeb = (web: Partial<Extract<RuleFactsDTO['groups'][number], { group: 'websites' }>>): RuleFactsDTO => ({
    ...facts,
    groups: facts.groups.map((g) => (g.group === 'websites' ? { ...g, ...web } : g)),
  });
  const lines = (t: Translate, f: RuleFactsDTO) => factGroups(t, f).flatMap((g) => g.lines);

  it('says a list category isn’t blocked yet, never that it is, in English and French', () => {
    const f = withWeb({ blocked_categories: ['adult'], pending_categories: ['gambling', 'social'] });
    expect(lines(en, f)).toContain('Social media sites aren’t blocked yet: Clearkin’s list isn’t in use yet.');
    expect(lines(en, f)).toContain('Gambling sites aren’t blocked yet: Clearkin’s list isn’t in use yet.');
    expect(lines(en, f).join('\n')).not.toMatch(/(Social media|Gambling) sites blocked/);
    expect(lines(fr, f)).toContain('Les réseaux sociaux ne sont pas encore bloqués : la liste de Clearkin n’est pas en service.');
  });

  it('has a line for every category once in force', () => {
    const f = withWeb({ blocked_categories: ['adult', 'malware', 'phishing', 'gambling', 'social'], pending_categories: [] });
    expect(lines(en, f)).toContain('Social media sites blocked in Chrome and Edge, from Clearkin’s list');
    expect(lines(fr, f)).toContain('Les réseaux sociaux sont bloqués dans Chrome et Edge, d’après la liste de Clearkin');
  });
});
