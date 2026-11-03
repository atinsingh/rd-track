import type { ActivityDetailDTO, ActivityDTO } from '@openkin/contracts';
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
