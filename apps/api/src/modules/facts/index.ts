import {
  CHILD_PARENT_SEES,
  WEB_COVERAGE,
  WEB_COVERAGE_BROWSERS,
  CATEGORIES_IN_FORCE,
  WEB_FACT_CATEGORIES,
  WEEKDAYS,
  childProtectionLine,
  effectiveProtection,
  type ChildTransparencyDTO,
  type DeviceProtectionFact,
  type DeviceProtectionReport,
  type FamilyRules,
  type ParentSees,
  type RuleFactGroup,
  type RuleFactsDTO,
  type Tier,
  type WebFactCategory,
  type Weekday,
} from '@rd/contracts';
import { many, one, type Queryable } from '../../db/pool';
import type { Lang, ServerMessageKey } from '../../i18n';
import { consentStatus } from '../family-consent';
import { youtubeTitlesOn } from '../family/jurisdiction';

/**
 * The `facts` module (OK-129; FR-2, FR-7, FR-30, FR-82, FR-77; architecture §3.3, §5.5 `RuleFactsDTO`,
 * §16.1). One builder of the rule facts per child, used by the parent's rules summary, the
 * parent's preview and the child's device, so they are the same facts by construction. Then
 * each reader gets the facts as lines in their own language and register.
 *
 * Every enforcement line is true for the child's devices (REC-5): the web categories are
 * enforced only in the browsers whose extension is on on **every** one of the child's computers
 * (the heartbeat's `extension_state`), and an OS admin account qualifies the whole summary. The
 * protection line of a device comes from its effective state: the signed switch (off while
 * consent is revoked or rejected, RC14-1) and the heartbeat's own report (RC14-3).
 */

/** A child's active device, as the facts need it (no activity, no name of anything used). */
export interface FactsDevice {
  id: string;
  name: string;
  os: 'windows' | 'macos' | 'linux' | 'android' | 'ios';
  account_type: 'standard' | 'admin' | null;
  extension_state: Partial<Record<'chrome' | 'edge', { state: string; alive?: boolean }>> | null;
  removal_protection: 'on' | 'off';
  protection_state: DeviceProtectionReport | null;
}

const COMPUTER = new Set(['windows', 'macos', 'linux']);

/** The child's active, connected devices, oldest first. */
export async function devicesForFacts(q: Queryable, orgId: string, childId: string): Promise<FactsDevice[]> {
  return many<FactsDevice>(
    q,
    `SELECT id, name, os, account_type, extension_state, removal_protection, protection_state FROM devices
     WHERE organization_id = $1 AND user_id = $2 AND credential_status = 'active' AND lifecycle_state = 'active'
     ORDER BY enrolled_at, id`,
    [orgId, childId],
  );
}

/** The browsers where the extension is on, on every one of the child's computers (none without a computer). */
function coveredBrowsers(devices: readonly FactsDevice[]): ('chrome' | 'edge')[] {
  const computers = devices.filter((d) => COMPUTER.has(d.os));
  if (!computers.length) return [];
  return WEB_COVERAGE_BROWSERS.filter((b) => computers.every((d) => d.extension_state?.[b]?.state === 'installed_enabled'));
}

/** The rule facts of one child (AC1): the resolved rules and what holds on their computers. */
export function ruleFactsOf(rules: FamilyRules, devices: readonly FactsDevice[], inForce: ReadonlySet<WebFactCategory> = CATEGORIES_IN_FORCE): RuleFactsDTO {
  const fact = (r: FamilyRules['routines'][number]) => ({ name: r.name, days: [...r.days], start: r.start, end: r.end });
  const web = rules.web;
  const blocked: Record<WebFactCategory, boolean> = {
    adult: web.block_adult,
    malware: web.block_malware,
    phishing: web.block_phishing,
    gambling: web.block_gambling,
    social: web.block_social,
  };
  const pending = (c: WebFactCategory) => !inForce.has(c);
  const groups: RuleFactGroup[] = [
    { group: 'daily_budget', minutes: { ...rules.daily_budget } },
    { group: 'bedtime', routines: rules.routines.filter((r) => r.kind === 'bedtime').map(fact) },
    { group: 'school', routines: rules.routines.filter((r) => r.kind !== 'bedtime').map((r) => ({ ...fact(r), allow_apps: [...r.allow_apps] })) },
    { group: 'apps', blocked: [...rules.blocked_apps], limits: rules.app_limits.map((l) => ({ app: l.app, minutes: l.minutes })) },
    { group: 'apps_always', apps: [...rules.always_allowed_apps] },
    {
      group: 'websites',
      blocked_categories: WEB_FACT_CATEGORIES.filter((c) => blocked[c] && !pending(c)),
      coverage: { ...WEB_COVERAGE },
      pending_categories: WEB_FACT_CATEGORIES.filter((c) => blocked[c] && pending(c)),
      browsers: coveredBrowsers(devices),
      safe_search: web.safe_search,
      blocked_domains: [...web.blocked_domains],
      allowed_domains: [...web.allowed_domains],
    },
    { group: 'asking', allowed: rules.allow_requests },
    { group: 'protected', always_open: true },
  ];
  return { groups, admin_account: devices.some((d) => COMPUTER.has(d.os) && d.account_type === 'admin') };
}

// ───────── rendering, in the reader's language ─────────

/** "A", "A and B", "A, B and C". */
export function joinList(items: readonly string[], l: Lang): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} ${l.t('facts.and')} ${items.at(-1)}`;
}

export function duration(minutes: number, l: Lang): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return l.t('facts.duration.m', { m });
  return m ? l.t('facts.duration.hm', { h, m: String(m).padStart(2, '0') }) : l.t('facts.duration.h', { h });
}

const BROWSER_NAMES: Record<'chrome' | 'edge', string> = { chrome: 'Chrome', edge: 'Edge' };
const WEEKDAYS_ONLY: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri'];
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

function days(list: readonly Weekday[], l: Lang): string {
  if (same(list, WEEKDAYS)) return l.t('facts.days.every');
  if (same(list, WEEKDAYS_ONLY)) return l.t('facts.days.weekdays');
  if (same(list, ['sat', 'sun'])) return l.t('facts.days.weekends');
  return joinList(
    WEEKDAYS.filter((d) => list.includes(d)).map((d) => l.t(`facts.day.${d}` as ServerMessageKey)),
    l,
  );
}

function budgetLine(minutes: Record<Weekday, number | null>, l: Lang): string {
  const v = (m: number | null) => (m === null ? l.t('facts.no_limit') : duration(m, l));
  const vals = WEEKDAYS.map((d) => minutes[d]);
  if (vals.every((m) => m === vals[0])) return l.t('facts.budget.every', { d: v(vals[0]!) });
  const wd = WEEKDAYS_ONLY.map((d) => minutes[d]);
  if (wd.every((m) => m === wd[0]) && minutes.sat === minutes.sun) return l.t('facts.budget.split', { wd: v(wd[0]!), we: v(minutes.sat) });
  return l.t('facts.budget.days', { list: WEEKDAYS.map((d) => `${l.t(`facts.day.${d}` as ServerMessageKey)} ${v(minutes[d])}`).join(', ') });
}

/** `parent`: the rules summary ("Your children see these rules on their devices"); `child`: the child's home. */
export type FactsReader = 'parent' | 'child';

/** One line per web category: typed, so a category without its message doesn't compile (OK-1001). */
const WEB_FACT_LINE: Record<WebFactCategory, ServerMessageKey> = {
  adult: 'facts.web.adult.in',
  malware: 'facts.web.malware.in',
  phishing: 'facts.web.phishing.in',
  gambling: 'facts.web.gambling.in',
  social: 'facts.web.social.in',
};
const WEB_PENDING_LINE: Record<WebFactCategory, ServerMessageKey> = {
  adult: 'facts.web.adult.pending',
  malware: 'facts.web.malware.pending',
  phishing: 'facts.web.phishing.pending',
  gambling: 'facts.web.gambling.pending',
  social: 'facts.web.social.pending',
};

/** The facts as one line per rule, in the reader's language and register (AC2). */
export function renderFacts(facts: RuleFactsDTO, l: Lang, reader: FactsReader): string[] {
  const out: string[] = [];
  const routine = (r: { name: string; days: Weekday[]; start: string; end: string; allow_apps?: string[] }) =>
    r.allow_apps?.length
      ? l.t('facts.routine.apps', { name: r.name, days: days(r.days, l), start: r.start, end: r.end, apps: joinList(r.allow_apps, l) })
      : l.t('facts.routine', { name: r.name, days: days(r.days, l), start: r.start, end: r.end });
  for (const g of facts.groups) {
    switch (g.group) {
      case 'daily_budget':
        out.push(budgetLine(g.minutes, l));
        break;
      case 'bedtime':
        out.push(...(g.routines.length ? g.routines.map(routine) : [l.t('facts.bedtime.none')]));
        break;
      case 'school':
        out.push(...(g.routines.length ? g.routines.map(routine) : [l.t('facts.school.none')]));
        break;
      case 'apps':
        if (!g.blocked.length && !g.limits.length) out.push(l.t('facts.apps.none'));
        if (g.blocked.length) out.push(l.t('facts.apps.blocked', { apps: joinList(g.blocked, l) }));
        for (const x of g.limits) out.push(l.t('facts.apps.limit', { app: x.app, d: duration(x.minutes, l) }));
        break;
      case 'apps_always':
        if (g.apps.length) out.push(l.t('facts.apps.always', { apps: joinList(g.apps, l) }));
        break;
      case 'websites': {
        // REC-5: never the unqualified "Adult sites blocked": where it holds, or that it doesn't yet.
        const browsers = joinList(
          g.browsers.map((b) => BROWSER_NAMES[b]),
          l,
        );
        if (g.blocked_categories.length && !g.browsers.length) {
          out.push(l.t(g.blocked_categories.includes('adult') ? 'facts.web.adult.none' : 'facts.web.none'));
        } else {
          for (const c of g.blocked_categories) out.push(l.t(WEB_FACT_LINE[c], { browsers }));
        }
        for (const c of g.pending_categories ?? []) out.push(l.t(WEB_PENDING_LINE[c]));
        if (g.safe_search) out.push(l.t('facts.web.safe_search'));
        if (g.blocked_domains.length) out.push(l.t('facts.web.blocked_sites', { sites: joinList(g.blocked_domains, l) }));
        if (g.allowed_domains.length) out.push(l.t('facts.web.allowed_sites', { sites: joinList(g.allowed_domains, l) }));
        break;
      }
      case 'asking':
        out.push(l.t(`facts.asking.${g.allowed ? 'on' : 'off'}${reader === 'child' ? '.child' : ''}` as ServerMessageKey));
        break;
      case 'protected':
        out.push(l.t(reader === 'child' ? 'facts.protected.child' : 'facts.protected'));
        break;
    }
  }
  // FR-82: on both sides, whenever one of the child's computers is an OS admin account.
  if (facts.admin_account) out.push(l.t('facts.admin_account'));
  return out;
}

// ───────── the protection line, by device ─────────

/** FR-7 (RC14-3): the line of each device from its effective state, in the reader's language. */
export function protectionFacts(devices: readonly FactsDevice[], consentLost: boolean, l: Lang): DeviceProtectionFact[] {
  return devices.map((d) => {
    const signed = consentLost ? 'off' : d.removal_protection;
    const effective = effectiveProtection(signed, d.protection_state);
    const { line, admin } = childProtectionLine(effective, d.os, d.account_type);
    return {
      device_id: d.id,
      name: d.name,
      os: d.os,
      effective,
      line,
      admin,
      lines: [l.t(line), ...(admin ? [l.t('child.protection.admin')] : [])],
    };
  });
}

// ───────── the transparency document ─────────

/** "Ana and Marc Moreno" when the adults share a last name, else their full names. */
export function adultsNames(names: readonly string[], l: Lang): string {
  const parts = names.map((n) => n.trim().split(/\s+/));
  const last = parts[0]?.length && parts[0].length > 1 ? parts[0].at(-1) : null;
  if (names.length > 1 && last && parts.every((p) => p.length > 1 && p.at(-1) === last)) {
    return `${joinList(
      parts.map((p) => p.slice(0, -1).join(' ')),
      l,
    )} ${last}`;
  }
  return joinList(
    names.map((n) => n.trim()),
    l,
  );
}

const SEES_KEYS: Record<Tier, Partial<Record<ParentSees, ServerMessageKey>>> = {
  detail: {
    time_by_app: 'family.see.apps',
    screen_time: 'family.see.budget',
    rules: 'family.see.rules',
    devices: 'family.see.devices',
    requests: 'family.see.requests',
    sites: 'family.see.sites',
    youtube_titles: 'family.see.videos',
    blocked_targets: 'family.see.web',
  },
  category: {
    time_by_category: 'family.see.categories.teen',
    screen_time: 'family.see.budget',
    rules: 'family.see.rules.teen',
    devices: 'family.see.devices',
    requests: 'family.see.requests',
    blocked_count: 'family.see.web.teen',
  },
};
const NEVER_KEYS: Record<string, ServerMessageKey> = {
  apps_sites_videos: 'family.never.apps.teen',
  messages: 'family.never.messages',
  screens: 'family.never.screens',
  typing: 'family.never.typing',
  pages: 'family.never.pages',
  contacts: 'family.never.contacts',
};

export interface TransparencyInput {
  orgId: string;
  childId: string;
  tier: Tier;
  /** The child's YouTube titles flag (LQ-2, stored at creation). */
  youtubeTitles: boolean;
  rules: FamilyRules;
  /** The rules as the reader reads them (the built-in bedtime named in their language). */
  shownRules: FamilyRules;
}

/**
 * The one builder of `ChildTransparencyDTO` (AC2, AC4, AC6, AC7): for the child's device in the
 * child's language, and for the parents' preview in theirs; nothing in it depends on who reads
 * but the language.
 */
export async function transparencyOf(q: Queryable, input: TransparencyInput, l: Lang): Promise<ChildTransparencyDTO> {
  const devices = await devicesForFacts(q, input.orgId, input.childId);
  const consentLost = ['revoked', 'rejected'].includes(await consentStatus(q, input.orgId));
  const adults = await many<{ name: string }>(
    q,
    `SELECT display_name AS name FROM users WHERE organization_id = $1 AND org_role IN ('org_admin', 'super_admin') AND status = 'active' ORDER BY created_at, display_name, id`,
    [input.orgId],
  );
  const facts = ruleFactsOf(input.rules, devices);
  const parent_sees = CHILD_PARENT_SEES[input.tier].filter((k) => (k !== 'youtube_titles' || input.youtubeTitles) && (k !== 'requests' || input.rules.allow_requests));
  const never_seen = input.tier === 'category' ? (['apps_sites_videos', 'messages', 'screens', 'typing', 'pages', 'contacts'] as const) : (['messages', 'screens', 'typing', 'pages', 'contacts'] as const);
  const names = adultsNames(
    adults.map((a) => a.name),
    l,
  );
  const vowel = /^[aeiouyàâäéèêëîïôöûüh]/i.test(names) ? '.vowel' : '';
  return {
    child_id: input.childId,
    tier: input.tier,
    teen: input.tier === 'category',
    adults: adults.map((a) => ({ name: a.name })),
    title: l.t(`facts.title.${adults.length > 1 ? 'many' : 'one'}${vowel}` as ServerMessageKey, { names }),
    parent_sees: [...parent_sees],
    never_seen: [...never_seen],
    can_see: parent_sees.flatMap((k) => (SEES_KEYS[input.tier][k] ? [l.t(SEES_KEYS[input.tier][k]!)] : [])),
    never_sees: never_seen.map((k) => l.t(NEVER_KEYS[k]!)),
    facts,
    summary: renderFacts(facts, l, 'child'),
    devices: protectionFacts(devices, consentLost, l),
    rules: input.shownRules,
  };
}

/** The rules summary of a child for the parents (AC2): the same facts, in the parent's register. */
export async function parentSummary(q: Queryable, orgId: string, childId: string, rules: FamilyRules, l: Lang): Promise<{ facts: RuleFactsDTO; summary: string[] }> {
  const facts = ruleFactsOf(rules, await devicesForFacts(q, orgId, childId));
  return { facts, summary: renderFacts(facts, l, 'parent') };
}

/** Whether the child's YouTube titles are on: the child's flag and the region's (CR2c-3). */
export const youtubeTitlesOf = youtubeTitlesOn;
