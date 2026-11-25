import {
  WEEKDAYS,
  type ChildTransparencyDTO,
  type DeviceProtectionFact,
  type NEVER_SEEN,
  type ParentSees,
  type RuleFactsDTO,
  type WebFactCategory,
  type Weekday,
} from '@openkin/contracts';
import type { MessageKey, Translate } from './i18n';
import { appName } from './webRules';

/**
 * "Preview what Maya sees" (OK-158 AC5, FR-2) and the rule facts as the child reads them
 * (OK-129 AC2, AC8): the transparency document's facts rendered here in the **child's** language
 * and register, as the child's own app renders them (`GET /v1/device/transparency`; the server's
 * `facts` module, whose catalogue lines `fam.kid.*` copy). Pure, so the words are unit-tested.
 */

/** "A", "A and B", "A, B and C" in the reader's language. */
export function joinWords(t: Translate, items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} ${t('fam.kid.facts.and')} ${items.at(-1)}`;
}

/** "Ana and Marc Moreno" when the adults share a last name, else their full names. */
function adultsNames(t: Translate, names: readonly string[]): string {
  const parts = names.map((n) => n.trim().split(/\s+/));
  const last = parts[0] && parts[0].length > 1 ? parts[0].at(-1) : null;
  if (names.length > 1 && last && parts.every((p) => p.length > 1 && p.at(-1) === last))
    return `${joinWords(
      t,
      parts.map((p) => p.slice(0, -1).join(' ')),
    )} ${last}`;
  return joinWords(
    t,
    names.map((n) => n.trim()),
  );
}

/** "What Ana and Marc Moreno can see" / "Ce qu’Ana et Marc Moreno peuvent voir". */
export function previewTitle(t: Translate, adults: readonly { name: string }[]): string {
  const names = adultsNames(
    t,
    adults.map((a) => a.name),
  );
  const vowel = /^[aeiouyàâéèêëîïôûùüÿæœh]/i.test(names) ? '.vowel' : '';
  return t(`fam.kid.facts.title.${adults.length > 1 ? 'many' : 'one'}${vowel}` as MessageKey, { names });
}

const SEES: Record<'detail' | 'category', Partial<Record<ParentSees, string>>> = {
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
const NEVER: Record<(typeof NEVER_SEEN)[number], string> = {
  apps_sites_videos: 'family.never.apps.teen',
  messages: 'family.never.messages',
  screens: 'family.never.screens',
  typing: 'family.never.typing',
  pages: 'family.never.pages',
  contacts: 'family.never.contacts',
};
const kid = (t: Translate, key: string, vars?: Record<string, string | number>) => t(`fam.kid.${key}` as MessageKey, vars);

/** One line per web category: typed, so a category without its message doesn't compile (OK-1001). */
const WEB_LINE: Record<WebFactCategory, MessageKey> = {
  adult: 'fam.kid.facts.web.adult.in',
  malware: 'fam.kid.facts.web.malware.in',
  phishing: 'fam.kid.facts.web.phishing.in',
  gambling: 'fam.kid.facts.web.gambling.in',
  social: 'fam.kid.facts.web.social.in',
};
const WEB_PENDING_LINE: Record<WebFactCategory, MessageKey> = {
  adult: 'fam.kid.facts.web.adult.pending',
  malware: 'fam.kid.facts.web.malware.pending',
  phishing: 'fam.kid.facts.web.phishing.pending',
  gambling: 'fam.kid.facts.web.gambling.pending',
  social: 'fam.kid.facts.web.social.pending',
};

/** What the parents can see, as the child reads it (a teen's: time by category, never an app or a site). */
export const previewCanSee = (t: Translate, doc: Pick<ChildTransparencyDTO, 'tier' | 'parent_sees'>): string[] =>
  doc.parent_sees.flatMap((k) => (SEES[doc.tier][k] ? [kid(t, SEES[doc.tier][k]!)] : []));

/** What no one ever sees. */
export const previewNever = (t: Translate, doc: Pick<ChildTransparencyDTO, 'never_seen'>): string[] => doc.never_seen.map((k) => kid(t, NEVER[k]));

// ───────── the rule facts, by group (OK-129 AC8) ─────────

const WEEKDAYS_ONLY: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri'];
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

function duration(t: Translate, minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return kid(t, 'facts.duration.m', { m });
  return m ? kid(t, 'facts.duration.hm', { h, m: String(m).padStart(2, '0') }) : kid(t, 'facts.duration.h', { h });
}

function days(t: Translate, list: readonly Weekday[]): string {
  if (same(list, WEEKDAYS)) return kid(t, 'facts.days.every');
  if (same(list, WEEKDAYS_ONLY)) return kid(t, 'facts.days.weekdays');
  if (same(list, ['sat', 'sun'])) return kid(t, 'facts.days.weekends');
  return joinWords(
    t,
    WEEKDAYS.filter((d) => list.includes(d)).map((d) => kid(t, `facts.day.${d}`)),
  );
}

function budgetLine(t: Translate, minutes: Record<Weekday, number | null>): string {
  const v = (m: number | null) => (m === null ? kid(t, 'facts.no_limit') : duration(t, m));
  const vals = WEEKDAYS.map((d) => minutes[d]);
  if (vals.every((m) => m === vals[0])) return kid(t, 'facts.budget.every', { d: v(vals[0]!) }).replace(/^[^:]+:\s*/, '');
  const wd = WEEKDAYS_ONLY.map((d) => minutes[d]);
  if (wd.every((m) => m === wd[0]) && minutes.sat === minutes.sun) return kid(t, 'facts.budget.split', { wd: v(wd[0]!), we: v(minutes.sat) }).replace(/^[^:]+:\s*/, '');
  return WEEKDAYS.map((d) => `${kid(t, `facts.day.${d}`)} ${v(minutes[d])}`).join(', ');
}

const BROWSERS: Record<'chrome' | 'edge', string> = { chrome: 'Chrome', edge: 'Edge' };

export interface FactGroupView {
  group: string;
  heading: string;
  lines: string[];
}

/**
 * The facts as the child's app shows them: one group per rule kind, each with its heading and
 * lines (the apps and the always-allowed apps under one heading). Web lines are never the
 * unqualified "Adult sites blocked" (REC-5); an admin account adds "On this computer" (FR-82).
 */
export function factGroups(t: Translate, facts: RuleFactsDTO): FactGroupView[] {
  const out: FactGroupView[] = [];
  const push = (group: string, lines: string[]) => {
    if (!lines.length) return;
    const at = out.find((g) => g.group === group);
    if (at) at.lines.push(...lines);
    else out.push({ group, heading: kid(t, `group.${group}`), lines });
  };
  const routine = (r: { name: string; days: Weekday[]; start: string; end: string; allow_apps?: string[] }) =>
    r.allow_apps?.length
      ? kid(t, 'facts.routine.apps', { name: r.name, days: days(t, r.days), start: r.start, end: r.end, apps: joinWords(t, r.allow_apps.map(appName)) })
      : kid(t, 'facts.routine', { name: r.name, days: days(t, r.days), start: r.start, end: r.end });
  for (const g of facts.groups) {
    switch (g.group) {
      case 'daily_budget':
        push('daily_budget', [budgetLine(t, g.minutes)]);
        break;
      case 'bedtime':
        push('bedtime', g.routines.length ? g.routines.map(routine) : [kid(t, 'facts.bedtime.none')]);
        break;
      case 'school':
        push('school', g.routines.length ? g.routines.map(routine) : [kid(t, 'facts.school.none')]);
        break;
      case 'apps': {
        const lines: string[] = [];
        if (!g.blocked.length && !g.limits.length) lines.push(kid(t, 'facts.apps.none'));
        if (g.blocked.length) lines.push(kid(t, 'facts.apps.blocked', { apps: joinWords(t, g.blocked.map(appName)) }));
        for (const x of g.limits) lines.push(kid(t, 'facts.apps.limit', { app: appName(x.app), d: duration(t, x.minutes) }));
        push('apps', lines);
        break;
      }
      case 'apps_always':
        if (g.apps.length) push('apps', [kid(t, 'facts.apps.always', { apps: joinWords(t, g.apps.map(appName)) })]);
        break;
      case 'websites': {
        const lines: string[] = [];
        const browsers = joinWords(
          t,
          g.browsers.map((b) => BROWSERS[b]),
        );
        if (g.blocked_categories.length && !g.browsers.length) lines.push(kid(t, g.blocked_categories.includes('adult') ? 'facts.web.adult.none' : 'facts.web.none'));
        else for (const c of g.blocked_categories) lines.push(t(WEB_LINE[c], { browsers }));
        for (const c of g.pending_categories ?? []) lines.push(t(WEB_PENDING_LINE[c]));
        if (g.safe_search) lines.push(kid(t, 'facts.web.safe_search'));
        if (g.blocked_domains.length) lines.push(kid(t, 'facts.web.blocked_sites', { sites: joinWords(t, g.blocked_domains) }));
        if (g.allowed_domains.length) lines.push(kid(t, 'facts.web.allowed_sites', { sites: joinWords(t, g.allowed_domains) }));
        push('websites', lines);
        break;
      }
      case 'asking':
        push('asking', [kid(t, g.allowed ? 'facts.asking.on.child' : 'facts.asking.off.child')]);
        break;
      case 'protected':
        push('protected', [kid(t, 'facts.protected.child')]);
        break;
    }
  }
  if (facts.admin_account) push('computer', [kid(t, 'facts.admin_account')]);
  return out;
}

/** Each device's line about removing Openkin (FR-7), from its effective state, in the child's language. */
export const protectionLines = (t: Translate, devices: readonly DeviceProtectionFact[]): { device: string; lines: string[] }[] =>
  devices.map((d) => ({ device: d.name, lines: [kid(t, d.line), ...(d.admin ? [kid(t, 'child.protection.admin')] : [])] }));
