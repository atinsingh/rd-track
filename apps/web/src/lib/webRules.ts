import { CATEGORIES_IN_FORCE, MAX_DOMAINS, normalizeAppId, type FamilyRules, type PartialFamilyRules, type WebFactCategory } from '@openkin/contracts';
import { normalizeDomain } from './family';
import type { Translate } from './i18n';
import { durationText } from './rules';

/**
 * The Websites and Apps rules (OK-128; PRD FR-25, FR-26, FR-77; board Rules.dc.html): what
 * their rows say, the checks of their list editors, and a child's override one setting at a time.
 * Pure, so the screen's rules are unit-tested (webRules.test.ts).
 */

export const MAX_SITES = MAX_DOMAINS;
/** Blocked and always-allowed apps, each (the contract's bound). */
export const MAX_APPS = 200;

/**
 * Apps a parent names in words, with the id the device knows them by. Shown by name wherever
 * the rules list them. Common apps only: none is a string seeded for Sam, so the teen sweep
 * (OK-150a) can never mistake a name here for a teen's detail.
 */
export const KNOWN_APPS: readonly { id: string; name: string }[] = [
  { id: 'org.khanacademy.app', name: 'Khan Academy' },
  { id: 'com.mojang.minecraft', name: 'Minecraft' },
  { id: 'com.roblox.client', name: 'Roblox' },
  { id: 'com.google.chrome', name: 'Chrome' },
  { id: 'com.apple.safari', name: 'Safari' },
  { id: 'com.microsoft.edge', name: 'Microsoft Edge' },
  { id: 'com.spotify.client', name: 'Spotify' },
  { id: 'com.duolingo', name: 'Duolingo' },
  { id: 'edu.mit.scratch', name: 'Scratch' },
  { id: 'com.zhiliaoapp.musically', name: 'TikTok' },
  { id: 'steam.exe', name: 'Steam' },
];

/** An app's name when known, else its id as stored. */
export function appName(id: string): string {
  return KNOWN_APPS.find((a) => a.id === id)?.name ?? id;
}

/** "Khan Academy" or an id ("Com.Example.App") → the stored id; null when it can't be one. */
export function appIdFor(input: string): string | null {
  const v = input.trim();
  if (!v) return null;
  const known = KNOWN_APPS.find((a) => a.name.toLowerCase() === v.toLowerCase().replace(/\s+/g, ' '));
  return known ? known.id : normalizeAppId(v);
}

export type AddResult = { ok: true; items: string[]; added: string[] } | { ok: false; error: 'notDomain' | 'protected' | 'tooMany' | 'notApp' | 'blocked' | 'allowed'; item?: string };

/** A help line or health site, or a page or subdomain of one (FR-77). */
export function isProtectedSite(domain: string, protectedDomains: readonly string[]): boolean {
  return protectedDomains.some((p) => domain === p || domain.endsWith(`.${p}`));
}

/**
 * Adds what the parent typed or pasted (one or more sites, links kept as their domain) to a
 * site list. All or nothing: a word that isn't a domain, a help line (blocked list only) or a
 * list past 500 adds nothing.
 */
export function addSites(items: readonly string[], input: string, protectedDomains: readonly string[]): AddResult {
  const typed = input.split(/[\s,]+/).filter(Boolean);
  const bad = typed.filter((x) => normalizeDomain(x) === null);
  if (!typed.length || bad.length) return { ok: false, error: 'notDomain', item: (bad.length ? bad : typed).join(' ') || input.trim() };
  const domains = [...new Set(typed.map((x) => normalizeDomain(x)!))];
  const help = domains.find((d) => isProtectedSite(d, protectedDomains));
  if (help) return { ok: false, error: 'protected', item: help };
  const added = domains.filter((d) => !items.includes(d));
  if (items.length + added.length > MAX_SITES) return { ok: false, error: 'tooMany' };
  return { ok: true, items: [...items, ...added], added };
}

/** Adds one app to a list; one already in `conflict` (the other list) is refused by name. */
export function addApp(items: readonly string[], input: string, conflict: readonly string[], conflictKind: 'blocked' | 'allowed' = 'blocked'): AddResult {
  const id = appIdFor(input);
  if (!id) return { ok: false, error: 'notApp', item: input.trim() };
  if (conflict.includes(id)) return { ok: false, error: conflictKind, item: appName(id) };
  if (items.includes(id)) return { ok: true, items: [...items], added: [] };
  if (items.length >= MAX_APPS) return { ok: false, error: 'tooMany' };
  return { ok: true, items: [...items, id], added: [id] };
}

/** The words of a refused addition, for the field's inline error. */
export function addError(t: Translate, r: Extract<AddResult, { ok: false }>, kind: 'site' | 'app'): string {
  switch (r.error) {
    case 'notDomain':
      return t('fam.web.notDomain');
    case 'protected':
      return t('fam.web.helpLine');
    case 'tooMany':
      return kind === 'site' ? t('fam.web.tooMany', { n: MAX_SITES }) : t('fam.apps.tooMany', { n: MAX_APPS });
    case 'notApp':
      return t('fam.apps.notApp');
    case 'blocked':
      return t('fam.apps.isBlocked', { name: r.item ?? '' });
    case 'allowed':
      return t('fam.apps.isAllowed', { name: r.item ?? '' });
  }
}

const join = (parts: string[]) => parts.join(' · ');

/** The Websites row: "Adult sites blocked · SafeSearch on" (board) once in force, then what differs from that. */
export function webSummary(t: Translate, web: FamilyRules['web'], inForce: ReadonlySet<WebFactCategory> = CATEGORIES_IN_FORCE): string {
  // Never "blocked" before the filter is in force on the child's computers (OK-1001).
  const parts = [t(!web.block_adult ? 'fam.web.adultAllowed' : inForce.has('adult') ? 'fam.web.adultBlocked' : 'fam.web.adultPending')];
  if (!web.block_malware) parts.push(t('fam.web.malwareAllowed'));
  if (!web.block_phishing) parts.push(t('fam.web.phishingAllowed'));
  if (!web.block_gambling) parts.push(t('fam.web.gamblingAllowed'));
  // Social media is off by default (OK-1001): say it when a parent turned it on.
  if (web.block_social) parts.push(t(inForce.has('social') ? 'fam.web.socialBlocked' : 'fam.web.socialPending'));
  parts.push(t(web.safe_search ? 'fam.web.safeSearchOn' : 'fam.web.safeSearchOff'));
  const n = web.blocked_domains.length;
  if (n) parts.push(t(n === 1 ? 'fam.web.blockedOne' : 'fam.web.blockedMany', { n }));
  const a = web.allowed_domains.length;
  if (a) parts.push(t(a === 1 ? 'fam.web.allowedOne' : 'fam.web.allowedMany', { n: a }));
  return join(parts);
}

const names = (ids: readonly string[]) => ids.map(appName).join(', ');

/** The Apps row: "Roblox not allowed · Minecraft 1 h 30 a day" (board), and the always-allowed apps. */
export function appsSummary(t: Translate, rules: Pick<FamilyRules, 'blocked_apps' | 'app_limits' | 'always_allowed_apps'>): string {
  const parts: string[] = [];
  if (rules.blocked_apps.length) parts.push(t('fam.apps.notAllowed', { names: names(rules.blocked_apps) }));
  for (const l of rules.app_limits) parts.push(t('fam.apps.limit', { name: appName(l.app), time: durationText(t, l.minutes) }));
  if (rules.always_allowed_apps.length) parts.push(t('fam.apps.alwaysAllowed', { names: names(rules.always_allowed_apps) }));
  return parts.length ? join(parts) : t('fam.apps.none');
}

// ───────────── a child's override, one setting at a time ─────────────

type WebKey = keyof FamilyRules['web'];

/** The web settings in force: the document's own, else the base's, one setting at a time. */
export function effectiveWeb(doc: PartialFamilyRules, base: FamilyRules): FamilyRules['web'] {
  return { ...base.web, ...(doc.web ?? {}) } as FamilyRules['web'];
}

/** The document with one web setting set (a copy); the others keep following the base. */
export function setWebField<K extends WebKey>(doc: PartialFamilyRules, key: K, value: FamilyRules['web'][K]): PartialFamilyRules {
  return { ...doc, web: { ...doc.web, [key]: value } };
}

/** The child sets some web setting themself ("Maya differs"). */
export function webDiffers(doc: PartialFamilyRules): boolean {
  return !!doc.web && Object.keys(doc.web).length > 0;
}

/** Reset to family: the document without its web settings (a copy). */
export function resetWeb(doc: PartialFamilyRules): PartialFamilyRules {
  const next = { ...doc };
  delete next.web;
  return next;
}

const APP_FIELDS = ['blocked_apps', 'always_allowed_apps', 'app_limits'] as const;

/** The child sets blocked, always-allowed or limited apps themself. */
export function appsDiffer(doc: PartialFamilyRules): boolean {
  return APP_FIELDS.some((f) => doc[f] !== undefined);
}

/** Reset to family: the document without its app rules (a copy). */
export function resetApps(doc: PartialFamilyRules): PartialFamilyRules {
  const next = { ...doc };
  for (const f of APP_FIELDS) delete next[f];
  return next;
}
