import type { ActivityCategoryDTO, ActivityDetailDTO, ActivityDTO } from '@openkin/contracts';
import type { MessageKey, Translate } from './i18n';
import { currentLocale } from './locale';
import { durationText } from './rules';

/**
 * A child's activity (OK-137 under 13, OK-138 a teen; FR-43, FR-44, FR-46; boards Activity.dc.html,
 * TeenActivity.dc.html), from `GET /v1/family/children/:id/activity` (OK-136). Pure, so the words
 * are unit-tested. The server shapes the activity by tier; nothing here adds what the DTO lacks.
 */

type Site = ActivityDetailDTO['sites'][number];
type App = ActivityDetailDTO['apps'][number];
/** What a site's line needs from the child's rules in force. */
export interface SiteRules {
  safe_search: boolean;
  allowed_domains: readonly string[];
}

const one = (n: number) => new Intl.PluralRules(currentLocale()).select(n) === 'one';
const category = (t: Translate, c: string) => t(`fam.category.${c}` as MessageKey);

/** Search engines, whose line says SafeSearch rather than a category. */
const SEARCH = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com|yahoo\.com|qwant\.com|ecosia\.org|search\.brave\.com)$/;
const isSearch = (domain: string) => SEARCH.test(domain);
const allowedBy = (domain: string, allowed: readonly string[]) => allowed.some((a) => domain === a || domain.endsWith(`.${a}`));

/** "Search · SafeSearch on", "Games · 2 tries", "School · always allowed". */
export function siteMeta(t: Translate, site: Site, rules: SiteRules): string {
  const parts = [isSearch(site.domain) ? t('fam.act.search') : category(t, site.category)];
  if (isSearch(site.domain) && rules.safe_search) parts.push(t('fam.act.safeSearch'));
  if (site.blocked && site.attempts > 0) parts.push(t(one(site.attempts) ? 'fam.act.tries.one' : 'fam.act.tries.other', { n: site.attempts }));
  else if (!site.blocked && allowedBy(site.domain, rules.allowed_domains)) parts.push(t('fam.act.always'));
  return parts.join(' · ');
}

/** The site's time; without minutes (Android, DNS only) its visits; a blocked site's is 0 min. */
export function siteTime(t: Translate, site: Site): string {
  if (site.minutes !== null) return durationText(t, site.minutes);
  if (site.blocked) return durationText(t, 0);
  return t(one(site.visits) ? 'fam.act.visits.one' : 'fam.act.visits.other', { n: site.visits });
}

export const appMeta = (t: Translate, app: Pick<App, 'category'>): string => category(t, app.category);

/** The footer lines (FR-46): where it is from, the platforms' limits, that the child sees the same, that messages are never shown. */
export function activityFooter(t: Translate, name: string, a: Pick<ActivityDTO, 'footer_facts'> & { devices?: ActivityDetailDTO['devices'] }): string[] {
  const out: string[] = [];
  const devices = a.devices ?? [];
  if (devices.length) out.push(t('fam.act.from', { devices: new Intl.ListFormat(currentLocale(), { type: 'conjunction' }).format(devices.map((d) => d.name)) }));
  if (a.footer_facts.includes('ios_totals_only')) out.push(t('fam.act.ios'));
  if (a.footer_facts.includes('android_sites_without_minutes')) out.push(t('fam.act.android'));
  out.push(t('fam.act.sameList', { name }));
  out.push(t('fam.act.never'));
  return out;
}

/** Nothing for the period: no time, no site, no app. */
export const activityEmpty = (a: Pick<ActivityDetailDTO, 'total' | 'sites' | 'apps'>): boolean => a.total === 0 && a.sites.length === 0 && a.apps.length === 0;

// ───────── a teen's activity (OK-138) ─────────

type Teen = ActivityCategoryDTO;

/** "TEEN · 15". */
export const teenBadge = (t: Translate, a: Pick<Teen, 'badge'>): string => t('fam.act.teenBadge', { age: a.badge.age });

/** "Since Sam turned 13 you see time by category only: not the apps, sites or videos." (14 in Québec). */
export const teenIntro = (t: Translate, name: string, a: Pick<Teen, 'teen_age'>): string => t('fam.act.teenIntro', { name, age: a.teen_age });

/** "3 h 10 of 4 h" (the bonus added); "3 h 10 · No limit" when a day of the range has none. */
export function teenTotal(t: Translate, a: Pick<Teen, 'total' | 'budget'>): string {
  const used = durationText(t, a.total);
  if (a.budget.minutes === null) return t('fam.act.teenNoLimit', { used });
  return t('fam.day.of', { used, budget: durationText(t, a.budget.minutes + a.budget.bonus_minutes) });
}

/** A category bar's text value: "Social, 1 h 05, 34%" ("34 %" in French). */
export const categoryBarText = (t: Translate, c: Teen['categories'][number]): string =>
  t('fam.act.bar', { category: category(t, c.category), time: durationText(t, c.minutes), pct: c.pct });

/** "Blocked today: 2 tries · Sam saw the block page": a count only, never a category or a site (FR-44). */
export function teenBlockedLine(t: Translate, name: string, a: Pick<Teen, 'blocked_count' | 'range'>): string {
  const when = a.range === 'today' ? 'fam.act.blockedToday' : 'fam.act.blockedWeek';
  if (!a.blocked_count) return t(when, { count: t('fam.act.blockedNone') });
  const tries = t(one(a.blocked_count) ? 'fam.act.tries.one' : 'fam.act.tries.other', { n: a.blocked_count });
  return t(when, { count: t('fam.act.blockedSaw', { tries, name }) });
}

/** Nothing for the period: no time, no category, no blocked try. */
export const teenEmpty = (a: Pick<Teen, 'total' | 'categories' | 'blocked_count'>): boolean => a.total === 0 && a.categories.length === 0 && a.blocked_count === 0;
