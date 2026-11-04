import {
  ALERT_CATEGORY_KEYS,
  ageOn,
  type ActivityFooterFact,
  FAMILY_RULE_DEFAULTS,
  WEEKDAYS,
  localDateOf,
  type AppRuleNote,
  type ChildDeviceLine,
  type FamilyRules,
  type Weekday,
  type AlertClosedReason,
  type AlertKind,
  type ActivityCategoryDTO,
  type ActivityDTO,
  type ActivityRange,
  type AlertDTO,
  type AppMinutes,
  type BlockedTarget,
  type CategoryMinutes,
  type ChildDayDTO,
  type FamilyExportDTO,
  type NotificationShapedDTO,
  type OpenRequestCategoryDTO,
  type OpenRequestDetailDTO,
  type ProductCategory,
  type RequestDecision,
  type RequestDTO,
  type RequestKind,
  type RequestStatus,
  type SiteVisits,
  type SummaryDTO,
  type Tier,
  type TodayCardDTO,
  type VideoView,
} from '@openkin/contracts';
import { many, one, type Queryable } from '../../db/pool';
import { errors } from '../../lib/errors';
import { metrics } from '../../lib/metrics';
import { youtubeTitlesOn } from '../family/jurisdiction';
import { isProtectedApp, isProtectedDomain, protectedFor, type ProtectedResource } from '../protected';

/**
 * The visibility module (ADR-0006, OK-105a): the only place that decides what a parent — and
 * the child, who sees the same (FR-45) — may see of a child's activity. Every read of child
 * activity goes through one builder per surface; a builder takes no "reader" input, so the
 * parent and device endpoints get the same output by construction. Category-tier builders
 * read only `screen_time_days`, `usage_category_days` and `blocked_attempts` counts.
 */

/** Fields a category-tier DTO never has, at any depth (also enforced at the type level). */
export const FORBIDDEN_CATEGORY_FIELDS = ['apps', 'app', 'sites', 'domain', 'videos', 'title', 'browser', 'target'] as const;

/** What tierAt needs: the one stored boundary, the child's timezone, a pending downgrade if any. */
export interface TierChild {
  child_id?: string;
  /** For the protected list a detail builder filters with (OK-105b). */
  jurisdiction?: string;
  category_tier_from: string;
  timezone: string;
  /**
   * A change that would make a teen detail tier, waiting to apply (OK-142a): `effective_at` is null
   * until one of the child's devices has shown the notice (OK-142b), and the tier holds until then.
   */
  pending_downgrade: { effective_at: string | null } | null;
}

/**
 * The tier at `instant`: `category` once the child's local date (in their timezone) reaches
 * `category_tier_from`, else `detail`; a pending downgrade keeps `category` until it applies.
 * `instant` is the API's clock (`deps.now()`); the database guard uses the database clock
 * (`now()`). Near a boundary they may disagree for the skew between the two clocks (seconds;
 * the trigger stays the backstop, CR1-7); tests keep away from boundaries.
 */
export function tierAt(child: TierChild, instant: Date): Tier {
  const pending = child.pending_downgrade;
  if (pending && (pending.effective_at === null || instant.getTime() < Date.parse(pending.effective_at))) return 'category';
  return localDateOf(instant, child.timezone || 'UTC') >= child.category_tier_from ? 'category' : 'detail';
}

/** Loads what tierAt needs for one child of the current scope (404 if not this family's). */
export async function childForTier(q: Queryable, childId: string): Promise<WithId> {
  if (!/^[0-9a-f-]{36}$/i.test(childId)) throw errors.notFound('Child');
  const r = await one<TierRow>(
    q,
    `SELECT c.user_id AS child_id, c.jurisdiction, c.category_tier_from::text AS category_tier_from, u.timezone, ${pendingDowngradeSql('c.user_id')} AS pending
     FROM child_profiles c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1`,
    [childId],
  );
  if (!r) throw errors.notFound('Child');
  return tierChildOf(r);
}

/** A child's open downgrade (OK-142a) as `{effective_at}` JSON, or NULL: for the queries `tierChildOf` reads. */
export function pendingDowngradeSql(childCol: string): string {
  return `(SELECT json_build_object('effective_at', p.effective_at) FROM pending_profile_changes p
    WHERE p.child_id = ${childCol} AND p.applied_at IS NULL AND p.cancelled_at IS NULL)`;
}

interface TierRow {
  child_id: string;
  jurisdiction: string;
  category_tier_from: string;
  timezone: string;
  /** From `pendingDowngradeSql`; a caller that didn't select it gets none. */
  pending?: { effective_at: string | null } | null;
}

/**
 * A child row as the tier rule needs it (CR1-8): the one place that fills
 * `pending_downgrade`, for `childForTier` and for callers that read children in bulk
 * (`familyToday`, the alerts list), which select `pendingDowngradeSql(…) AS pending`.
 */
export function tierChildOf<T extends TierRow>(row: T): T & WithId {
  const effective = row.pending ? row.pending.effective_at : undefined;
  return { ...row, pending_downgrade: effective === undefined ? null : { effective_at: effective === null ? null : new Date(effective).toISOString() } };
}

export type WithId = TierChild & { child_id: string; jurisdiction: string };

/**
 * Defence in depth (OK-105b AC4): even if a protected domain or app were stored (the trigger
 * refuses it), a detail builder never returns it.
 */
async function protectedList(q: Queryable, child: WithId): Promise<ProtectedResource[]> {
  return protectedFor(q, [child.jurisdiction]);
}

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function rangeDates(range: ActivityRange, today: string): { from: string; to: string } {
  return range === 'today' ? { from: today, to: today } : { from: addDays(today, -6), to: today };
}

// ───────── counts every tier may read ─────────

/**
 * Screen time per child, computer and local date (OK-110a AC2, carried from OK-120 AC2): the
 * rows of one computer — a reinstall re-enrolled for the same child, same fingerprint HMAC —
 * fold with max(), so a reinstall never doubles a day. Rows without a fingerprint stand alone.
 */
const COMPUTER = 'coalesce(d.install_fingerprint_hmac, d.id::text)';
const FOLDED_SCREEN_TIME = `SELECT t.child_id, t.local_date, max(t.minutes) AS minutes
  FROM screen_time_days t JOIN devices d ON d.id = t.device_id
  GROUP BY t.child_id, t.local_date, ${COMPUTER}`;
/** Category minutes per child, local date, category and computer, folded the same way (CR1b-7). */
const FOLDED_CATEGORIES = `SELECT t.child_id, t.local_date, t.category, max(t.minutes) AS minutes
  FROM usage_category_days t JOIN devices d ON d.id = t.device_id
  GROUP BY t.child_id, t.local_date, t.category, ${COMPUTER}`;
/** App minutes per child, local date, app and computer, folded the same way (CR1b-7). */
const FOLDED_APPS = `SELECT t.child_id, t.local_date, t.app_id, max(t.app_name) AS app_name, max(t.category) AS category, max(t.minutes) AS minutes
  FROM usage_app_days t JOIN devices d ON d.id = t.device_id
  GROUP BY t.child_id, t.local_date, t.app_id, ${COMPUTER}`;

/**
 * The three folded subqueries, for the plan test that pins CR2b-14's pushdown (OK-153, CCb-12):
 * every read filters them by child and date, and Postgres pushes both into the scan.
 */
export const FOLDED_SQL = { screen_time: FOLDED_SCREEN_TIME, categories: FOLDED_CATEGORIES, apps: FOLDED_APPS } as const;

/**
 * CCb-6 (OK-139): today's screen time on the child's **other** computers, folded as Today folds it
 * (one total per computer, a reinstall's rows by max), with the newest upload it counts. The
 * device's own computer (its fingerprint, or itself) is left out. Counts only: every tier.
 */
export async function usedElsewhereOf(q: Queryable, child: WithId, deviceId: string, now: Date): Promise<{ local_date: string; minutes: number; as_of: string | null }> {
  const today = localDateOf(now, child.timezone || 'UTC');
  const r = await one<{ minutes: number; as_of: Date | null }>(
    q,
    `WITH me AS (SELECT coalesce(install_fingerprint_hmac, id::text) AS computer FROM devices WHERE id = $2)
     SELECT coalesce(sum(m), 0)::int AS minutes, max(at) AS as_of FROM (
       SELECT max(t.minutes) AS m, max(t.updated_at) AS at FROM screen_time_days t JOIN devices d ON d.id = t.device_id
       WHERE t.child_id = $1 AND t.local_date = $3 AND ${COMPUTER} <> (SELECT computer FROM me)
       GROUP BY ${COMPUTER}) s`,
    [child.child_id, deviceId, today],
  );
  return { local_date: today, minutes: r?.minutes ?? 0, as_of: r?.as_of ? new Date(r.as_of).toISOString() : null };
}

async function totalMinutes(q: Queryable, childId: string, from: string, to: string): Promise<number> {
  const r = await one<{ n: number }>(
    q,
    `SELECT coalesce(sum(minutes), 0)::int AS n FROM (${FOLDED_SCREEN_TIME}) s WHERE child_id = $1 AND local_date BETWEEN $2 AND $3`,
    [childId, from, to],
  );
  return r?.n ?? 0;
}

async function categoryMinutes(q: Queryable, childId: string, from: string, to: string): Promise<CategoryMinutes[]> {
  return many<CategoryMinutes>(
    q,
    `SELECT category, sum(minutes)::int AS minutes FROM (${FOLDED_CATEGORIES}) s WHERE child_id = $1 AND local_date BETWEEN $2 AND $3
     GROUP BY category ORDER BY minutes DESC, category`,
    [childId, from, to],
  );
}

async function blockedCount(q: Queryable, childId: string, from: string, to: string): Promise<number> {
  const r = await one<{ n: number }>(
    q,
    `SELECT coalesce(sum(count), 0)::int AS n FROM blocked_attempts WHERE child_id = $1 AND local_date BETWEEN $2 AND $3`,
    [childId, from, to],
  );
  return r?.n ?? 0;
}

// ───────── detail tier only ─────────

async function appMinutes(q: Queryable, childId: string, from: string, to: string, limit?: number): Promise<AppMinutes[]> {
  return many<AppMinutes>(
    q,
    `SELECT app_id, max(app_name) AS name, max(category) AS category, sum(minutes)::int AS minutes FROM (${FOLDED_APPS}) s
     WHERE child_id = $1 AND local_date BETWEEN $2 AND $3 GROUP BY app_id ORDER BY minutes DESC, app_id${limit ? ` LIMIT ${Number(limit)}` : ''}`,
    [childId, from, to],
  );
}

async function sites(q: Queryable, childId: string, from: string, to: string): Promise<SiteVisits[]> {
  return many<SiteVisits>(
    q,
    `SELECT domain, max(category) AS category, sum(minutes)::int AS minutes, sum(visits)::int AS visits FROM activity_sites
     WHERE child_id = $1 AND local_date BETWEEN $2 AND $3 GROUP BY domain ORDER BY visits DESC, domain`,
    [childId, from, to],
  );
}

async function videos(q: Queryable, childId: string, from: string, to: string): Promise<VideoView[]> {
  return many<VideoView>(
    q,
    `SELECT title, category, minutes FROM video_views WHERE child_id = $1 AND local_date BETWEEN $2 AND $3 ORDER BY started_at`,
    [childId, from, to],
  );
}

async function blockedTargets(q: Queryable, childId: string, from: string, to: string): Promise<BlockedTarget[]> {
  return many<BlockedTarget>(
    q,
    `SELECT kind, target, sum(count)::int AS count FROM blocked_attempts
     WHERE child_id = $1 AND local_date BETWEEN $2 AND $3 AND target <> '*' GROUP BY kind, target ORDER BY count DESC, target`,
    [childId, from, to],
  );
}

/** Apps, sites, titles and blocked targets for the detail tier, with protected entries left out. */
async function detail(q: Queryable, childId: string, from: string, to: string, shield: readonly ProtectedResource[]) {
  return {
    apps: (await appMinutes(q, childId, from, to)).filter((a) => !isProtectedApp(a.app_id, shield)),
    sites: (await sites(q, childId, from, to)).filter((s) => !isProtectedDomain(s.domain, shield)),
    videos: await videos(q, childId, from, to),
    blocked: (await blockedTargets(q, childId, from, to)).filter((b) => !(b.kind === 'site' ? isProtectedDomain(b.target, shield) : isProtectedApp(b.target, shield))),
  };
}

/**
 * A database guard raise caught by a writer (the usage module, per row): counts
 * `db_trigger_violations_total{reason}` (paged, OK-151) and returns the reason, or null for any
 * other error. A raise means the API's own filter has a bug.
 */
export function recordTriggerViolation(err: unknown): 'teen_detail_forbidden' | 'protected_resource' | null {
  const e = err as { code?: string; message?: string } | null;
  if (e?.code !== 'P0001' || (e.message !== 'teen_detail_forbidden' && e.message !== 'protected_resource')) return null;
  metrics.inc('db_trigger_violations_total', { reason: e.message });
  return e.message;
}

// ───────── surface builders ─────────

/** At most this many apps (detail) or categories (teen) on a Today card (OK-120). */
export const TODAY_TOP = 3;

/**
 * Today's usage part of each child's card (FR-31, OK-120), for many children in a fixed number
 * of queries: screen time for all; categories only for the category tier; apps and the
 * protected list only for the detail tier. A category-tier child's card reads counts only.
 */
export async function shapeTodayCards(q: Queryable, children: readonly WithId[], now: Date): Promise<TodayCardDTO[]> {
  if (!children.length) return [];
  const dates = new Map(children.map((c) => [c.child_id, localDateOf(now, c.timezone || 'UTC')]));
  const tiers = new Map(children.map((c) => [c.child_id, tierAt(c, now)]));
  const ids = (tier: Tier) => children.filter((c) => tiers.get(c.child_id) === tier).map((c) => c.child_id);
  const allDates = [...new Set(dates.values())];
  // Rows for a child's own local date only (children may be in different timezones).
  const mine = <R extends { child_id: string; local_date: string }>(rows: R[]) => rows.filter((r) => dates.get(r.child_id) === r.local_date);

  const used = mine(
    await many<{ child_id: string; local_date: string; minutes: number }>(
      q,
      `SELECT child_id, local_date, sum(minutes)::int AS minutes FROM (${FOLDED_SCREEN_TIME}) s
       WHERE child_id = ANY($1) AND local_date = ANY($2) GROUP BY child_id, local_date`,
      [children.map((c) => c.child_id), allDates],
    ),
  );
  const category = ids('category');
  const cats = category.length
    ? mine(
        await many<{ child_id: string; local_date: string; category: ProductCategory; minutes: number }>(
          q,
          `SELECT child_id, local_date, category, sum(minutes)::int AS minutes FROM (${FOLDED_CATEGORIES}) s
           WHERE child_id = ANY($1) AND local_date = ANY($2) GROUP BY child_id, local_date, category ORDER BY minutes DESC, category`,
          [category, allDates],
        ),
      )
    : [];
  const detail = ids('detail');
  const apps = detail.length
    ? mine(
        await many<AppMinutes & { child_id: string; local_date: string }>(
          q,
          `SELECT child_id, local_date, app_id, max(app_name) AS name, max(category) AS category, sum(minutes)::int AS minutes FROM (${FOLDED_APPS}) s
           WHERE child_id = ANY($1) AND local_date = ANY($2) GROUP BY child_id, local_date, app_id ORDER BY minutes DESC, app_id`,
          [detail, allDates],
        ),
      )
    : [];
  // The protected apps of each detail child's jurisdiction chain, in one query (OK-105b AC4).
  const jurisdictions = [...new Set(children.filter((c) => tiers.get(c.child_id) === 'detail').map((c) => c.jurisdiction))];
  const shields = new Map<string, Pick<ProtectedResource, 'app_id'>[]>();
  if (detail.length) {
    const rows = await many<{ for_code: string; app_id: string }>(
      q,
      `SELECT j.code AS for_code, p.app_id FROM unnest($1::text[]) AS j(code)
       JOIN protected_resources p ON p.jurisdiction IN (SELECT jurisdiction_chain(j.code)) WHERE p.app_id IS NOT NULL`,
      [jurisdictions],
    );
    for (const r of rows) shields.set(r.for_code, [...(shields.get(r.for_code) ?? []), { app_id: r.app_id }]);
  }

  return children.map((c): TodayCardDTO => {
    const date = dates.get(c.child_id)!;
    const used_minutes = used.find((u) => u.child_id === c.child_id)?.minutes ?? 0;
    if (tiers.get(c.child_id) === 'category') {
      const categories = cats.filter((x) => x.child_id === c.child_id).slice(0, TODAY_TOP).map(({ category, minutes }) => ({ category, minutes }));
      return { tier: 'category', child_id: c.child_id, date, used_minutes, categories };
    }
    const shield = shields.get(c.jurisdiction) ?? [];
    const top_apps = apps
      .filter((a) => a.child_id === c.child_id && !isProtectedApp(a.app_id, shield))
      .slice(0, TODAY_TOP)
      .map(({ app_id, name, category, minutes }) => ({ app_id, name, category, minutes }));
    return { tier: 'detail', child_id: c.child_id, date, used_minutes, top_apps };
  });
}

/** A child's card on Today (FR-31): the same builder as the family's Today, for one child. */
export async function shapeToday(q: Queryable, child: WithId, now: Date): Promise<TodayCardDTO> {
  return (await shapeTodayCards(q, [child], now))[0]!;
}

/**
 * What a day's view needs besides usage (OK-130): the child's resolved rules, that day's bonus,
 * the devices line and the platform for `category_map`. None of it depends on who reads.
 */
export interface DayContext {
  rules: Pick<FamilyRules, 'daily_budget' | 'app_limits' | 'always_allowed_apps' | 'blocked_apps'>;
  bonusMinutes: number;
  devices: ChildDeviceLine[];
  /** The child's first device's platform, for `category_map` (else `any`). */
  platform: string;
}

const NO_CONTEXT: DayContext = { rules: FAMILY_RULE_DEFAULTS, bonusMinutes: 0, devices: [], platform: 'any' };

/** The weekday of a calendar date. */
const weekdayOf = (date: string): Weekday => WEEKDAYS[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7]!;

/** How the rules apply to an app (FR-32): blocked, always allowed, a daily limit, or none. */
function ruleNote(rules: DayContext['rules'], appId: string): AppRuleNote | null {
  if (rules.blocked_apps.includes(appId)) return { kind: 'blocked' };
  if (rules.always_allowed_apps.includes(appId)) return { kind: 'always_allowed' };
  const limit = rules.app_limits.find((l) => l.app === appId);
  return limit ? { kind: 'limit', minutes: limit.minutes } : null;
}

/** Apps mapped to their category (`category_map`: the platform first, then `any`, else `other`). */
async function appCategories(q: Queryable, apps: readonly string[], platform: string): Promise<Map<string, ProductCategory>> {
  if (!apps.length) return new Map();
  const rows = await many<{ key: string; category: ProductCategory }>(
    q,
    `SELECT DISTINCT ON (key) key, category FROM category_map WHERE key_type = 'app' AND key = ANY($1) AND platform IN ($2, 'any')
     ORDER BY key, (platform = 'any')`,
    [apps, platform],
  );
  return new Map(rows.map((r) => [r.key, r.category]));
}

/**
 * A child's day (FR-32, OK-130). The tier is the child's tier now, whatever the day's date
 * (FR-16). Under-13: the apps that day with their rule note and time. A teen: the categories and
 * the rules as categories and counts — no app, and no per-app minutes, at any depth.
 */
export async function shapeDay(q: Queryable, child: WithId, date: string, now: Date, ctx: DayContext = NO_CONTEXT): Promise<ChildDayDTO> {
  const screen_time = await totalMinutes(q, child.child_id, date, date);
  const categories = await categoryMinutes(q, child.child_id, date, date);
  const weekday = weekdayOf(date);
  const base = {
    child_id: child.child_id,
    date,
    screen_time,
    budget: { weekday, minutes: ctx.rules.daily_budget[weekday], bonus_minutes: ctx.bonusMinutes },
    categories,
    devices: ctx.devices,
  };
  if (tierAt(child, now) === 'category') {
    const limited = ctx.rules.app_limits.map((l) => l.app);
    const cats = await appCategories(q, limited, ctx.platform);
    const limits = [...new Set(limited.map((a) => cats.get(a) ?? 'other'))].sort().map((category) => ({ rule_kind: 'app_limit' as const, category }));
    return {
      tier: 'category',
      ...base,
      rules: { limits, blocked_count: ctx.rules.blocked_apps.length, always_allowed_count: ctx.rules.always_allowed_apps.length },
    };
  }
  const shield = await protectedList(q, child);
  const apps = (await appMinutes(q, child.child_id, date, date))
    .filter((a) => !isProtectedApp(a.app_id, shield))
    .map((a) => ({ app_id: a.app_id, name: a.name, category: a.category, minutes: a.minutes, rule_note: ruleNote(ctx.rules, a.app_id) }));
  return { tier: 'detail', ...base, apps };
}

/** What an activity view needs besides usage (OK-136): the child's rules (the budget) and devices. */
export type ActivityContext = Pick<DayContext, 'rules' | 'devices'>;

/** FR-46: what the child's platforms can't provide, said plainly; every view ends with the messages line. */
function footerFacts(devices: readonly ChildDeviceLine[]): ActivityFooterFact[] {
  return [
    'messages_never_shown',
    ...(devices.some((d) => d.os === 'ios') ? (['ios_totals_only'] as const) : []),
    ...(devices.some((d) => d.os === 'android') ? (['android_sites_without_minutes'] as const) : []),
  ];
}

/** The dates from `from` to `to`, inclusive. */
function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Activity, today or the last 7 local dates in the child's timezone (FR-43, FR-44, FR-46; OK-136).
 * Under-13: sites (with the blocked ones and their tries), apps and — only where the child's
 * YouTube titles flag is on — titles, most time first, with protected entries left out; the
 * devices; the footer facts. A teen: the "TEEN · <age>" badge and teen age, the total against the
 * range's budget, the categories with their share, and a blocked count — counts only.
 */
export async function shapeActivity(q: Queryable, child: WithId, range: ActivityRange, now: Date, ctx: ActivityContext = NO_CONTEXT): Promise<ActivityDTO> {
  const { from, to } = rangeDates(range, localDateOf(now, child.timezone || 'UTC'));
  const total = await totalMinutes(q, child.child_id, from, to);
  const profile = await one<{ birth_year: number; birth_month: number; teen_age: number }>(
    q,
    `SELECT birth_year, birth_month, jurisdiction_teen_age(jurisdiction) AS teen_age FROM child_profiles WHERE user_id = $1`,
    [child.child_id],
  );
  // CR2c-3: titles only while the child's flag and the region's are both on.
  const titles = await youtubeTitlesOn(q, child.child_id);
  const base = { child_id: child.child_id, range, from, to, total, footer_facts: footerFacts(ctx.devices) };
  if (tierAt(child, now) === 'category') {
    const cats = await categoryMinutes(q, child.child_id, from, to);
    const sum = cats.reduce((n, c) => n + c.minutes, 0);
    const days = datesBetween(from, to).map((d) => ctx.rules.daily_budget[weekdayOf(d)]);
    const bonus = await one<{ n: number }>(q, `SELECT coalesce(sum(minutes), 0)::int AS n FROM daily_bonuses WHERE child_id = $1 AND local_date BETWEEN $2 AND $3`, [child.child_id, from, to]);
    return {
      tier: 'category',
      ...base,
      badge: { age: ageOn(profile!.birth_year, profile!.birth_month, now) },
      teen_age: profile!.teen_age,
      budget: { minutes: days.some((m) => m === null) ? null : days.reduce<number>((n, m) => n + (m ?? 0), 0), bonus_minutes: bonus?.n ?? 0 },
      categories: cats.map((c) => ({ ...c, pct: sum ? Math.round((c.minutes * 100) / sum) : 0 })),
      blocked_count: await blockedCount(q, child.child_id, from, to),
    };
  }
  const shield = await protectedList(q, child);
  const d = await detail(q, child.child_id, from, to, shield);
  // A site's row, and its blocked tries: one entry per domain.
  const byDomain = new Map(d.sites.map((s) => [s.domain, { domain: s.domain, category: s.category, minutes: s.minutes, visits: s.visits, blocked: false, attempts: 0 }]));
  const blockedSites = d.blocked.filter((b) => b.kind === 'site');
  const cats = await domainCategories(
    q,
    blockedSites.map((b) => b.target).filter((t) => !byDomain.has(t)),
  );
  for (const b of blockedSites) {
    const row = byDomain.get(b.target) ?? { domain: b.target, category: cats.get(b.target) ?? 'other', minutes: null, visits: 0, blocked: false, attempts: 0 };
    byDomain.set(b.target, { ...row, blocked: true, attempts: row.attempts + b.count });
  }
  const sites = [...byDomain.values()].sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0) || b.attempts - a.attempts || a.domain.localeCompare(b.domain));
  const apps = d.apps.map(({ app_id, name, category, minutes }) => ({ app_id, name, category, minutes }));
  return {
    tier: 'detail',
    ...base,
    sites,
    apps,
    ...(titles ? { videos: d.videos.map(({ title, category, minutes }) => ({ title, category, minutes })).sort((a, b) => b.minutes - a.minutes) } : {}),
    devices: ctx.devices,
  };
}

/** Domains mapped to their category (`category_map`, `any`), else `other`. */
async function domainCategories(q: Queryable, domains: readonly string[]): Promise<Map<string, ProductCategory>> {
  if (!domains.length) return new Map();
  const rows = await many<{ key: string; category: ProductCategory }>(q, `SELECT key, category FROM category_map WHERE key_type = 'domain' AND platform = 'any' AND key = ANY($1)`, [domains]);
  return new Map(rows.map((r) => [r.key, r.category]));
}

/** A stored alert row (OK-133 writes them), with the names read at read time. */
export interface AlertRow {
  id: string;
  kind: string;
  child_id: string;
  created_at: string | Date;
  data: Record<string, unknown>;
  device_id?: string | null;
  /** The device's name now (its row), never stored in `data`. */
  device_name?: string | null;
  closed_at?: string | Date | null;
  closed_reason?: string | null;
  /** The answering parent's display name, for `data.by` (CCb-4). */
  by_name?: string | null;
}

/** The child's protected list, as alert and notification builders need it (CR2-12). */
type Shield = readonly Pick<ProtectedResource, 'domain' | 'app_id'>[];

/** The `data` keys a detail-tier alert may show (anything else stored is not read out). */
const ALERT_DETAIL_KEYS = [
  'rule_kind',
  'category',
  'request_id',
  'request_kind',
  'decision',
  'skew_s',
  'notice',
  'age',
  'device_name',
  'app',
  'domain',
  'browser',
  'minutes',
  'state',
  // OK-163b: a removal attempt's kind (detail only), its count and time, an admin's removal; a silence's cause.
  'attempt',
  'count',
  'last_at',
  'admin_removal',
  'after',
];

/**
 * One alert, shaped at read with the tier NOW (OK-133 AC4; ADR-0006), never trusting
 * `tier_at_write`: the category form keeps only the kind's category keys (`ALERT_CATEGORY_KEYS`;
 * an unknown kind keeps none), so a detail alert stored before a teen switch reads with no app,
 * domain, browser, minutes or state after it. The detail form leaves out a protected app or
 * domain (CR2-12). Optional fields are absent, never null.
 */
export function shapeAlert(row: AlertRow, tier: Tier, shield: Shield): AlertDTO {
  const d = row.data ?? {};
  const iso = (v: string | Date) => new Date(v).toISOString();
  const keys = tier === 'category' ? (ALERT_CATEGORY_KEYS[row.kind as AlertKind] ?? []) : ALERT_DETAIL_KEYS;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = d[k];
    if (v === undefined || v === null || k === 'by') continue;
    if (k === 'app' && (typeof v !== 'string' || isProtectedApp(v, shield))) continue;
    if (k === 'domain' && (typeof v !== 'string' || isProtectedDomain(v, shield))) continue;
    out[k] = v;
  }
  return {
    tier,
    id: row.id,
    kind: row.kind as AlertKind,
    child_id: row.child_id,
    ...(row.device_id ? { device_id: row.device_id } : {}),
    ...(row.device_name ? { device_name: row.device_name } : {}),
    created_at: iso(row.created_at),
    ...(row.closed_at ? { closed_at: iso(row.closed_at) } : {}),
    ...(row.closed_reason ? { closed_reason: row.closed_reason as AlertClosedReason } : {}),
    ...(typeof d.by === 'string' && row.by_name ? { by_name: row.by_name } : {}),
    ...out,
    // OK-163b AC3, CC-8: a silence after an approval or a shown code is informational.
    ...(row.kind === 'device_silent' && out.after ? { informational: true } : {}),
  } as AlertDTO;
}

/** A stored notification (references and keys only, OK-107), shaped at read. */
export interface NotificationRow {
  id: string;
  kind: string;
  child_id: string | null;
  child_name?: string | null;
  created_at: string;
  read_at: string | null;
  message_key: string;
  link: string | null;
  ref?: { app?: string; minutes?: number; category?: ProductCategory } | null;
}

export function shapeNotification(row: NotificationRow, tier: Tier, shield: Shield): NotificationShapedDTO {
  const base = { id: row.id, kind: row.kind, child_id: row.child_id, created_at: row.created_at, read_at: row.read_at, message_key: row.message_key, link: row.link };
  const child_name = row.child_name ?? undefined;
  if (tier === 'category') return { tier, ...base, vars: { child_name, category: row.ref?.category } };
  const app = row.ref?.app;
  return { tier, ...base, vars: { child_name, app: app && !isProtectedApp(app, shield) ? app : undefined, minutes: row.ref?.minutes } };
}

/** An open request as Today's head query reads it (OK-122; OK-121 follow-up). */
export interface OpenRequestRow {
  id: string;
  kind: string;
  created_at: string;
  minutes: number | null;
  note: string | null;
  target: string | null;
}

/**
 * An open request on a Today card, by tier. Under-13: the minutes, the note and the target. A
 * teen: the kind and the minutes only — Today is a summary surface, and a note or a target could
 * name an app or a site (the Requests screen shows the request as asked, `shapeRequest`).
 */
export function shapeOpenRequest(row: OpenRequestRow, tier: 'detail'): OpenRequestDetailDTO;
export function shapeOpenRequest(row: OpenRequestRow, tier: 'category'): OpenRequestCategoryDTO;
export function shapeOpenRequest(row: OpenRequestRow, tier: Tier): OpenRequestDetailDTO | OpenRequestCategoryDTO;
export function shapeOpenRequest(row: OpenRequestRow, tier: Tier): OpenRequestDetailDTO | OpenRequestCategoryDTO {
  const base = { id: row.id, kind: row.kind, created_at: new Date(row.created_at).toISOString(), ...(row.minutes !== null ? { minutes: row.minutes } : {}) };
  if (tier === 'category') return base;
  return { ...base, ...(row.note !== null ? { note: row.note } : {}), ...(row.target !== null ? { target: row.target } : {}) };
}

/**
 * A stored request (OK-122, OK-123): the row as `REQUEST_SELECT` (modules/requests) reads it.
 * `answered_by_name` is the answering parent's display name.
 */
export interface RequestRow {
  id: string;
  child_id: string;
  kind: RequestKind;
  minutes: number | null;
  target: string | null;
  note: string | null;
  status: RequestStatus;
  created_at: string | Date;
  expires_at: string | Date;
  answer_minutes: number | null;
  answer_note: string | null;
  answered_by_name: string | null;
  answered_at: string | Date | null;
  /** OK-163b: the device a `removal` request came from, and its name now. */
  device_id?: string | null;
  device_name?: string | null;
}

/**
 * One request, for the parents' list and the child's device alike (OK-123, OK-160; FR-45): one
 * builder, no reader input. A request is shown **as asked** for every tier (PRD §5.9, "The
 * child's own requests": the teen chose to send it), so it takes no tier: unlike activity, a
 * teen's note and target are in it. `status` is the effective one: open past its expiry reads
 * `expired`, before the `requests.expire` job gets to it (both sides see "Not answered").
 * Optional fields are left out, never null.
 */
export function shapeRequest(row: RequestRow, now: Date): RequestDTO {
  const iso = (v: string | Date) => new Date(v).toISOString();
  const open = row.status === 'open' || row.status === 'talking';
  const status: RequestStatus = open && new Date(row.expires_at).getTime() <= now.getTime() ? 'expired' : row.status;
  const answered = status === 'approved' || status === 'not_now';
  const decision: RequestDecision = status === 'approved' ? 'approve' : 'not_now';
  return {
    id: row.id,
    child_id: row.child_id,
    kind: row.kind,
    ...(row.minutes !== null ? { minutes: row.minutes } : {}),
    ...(row.target !== null ? { target: row.target } : {}),
    ...(row.note !== null ? { note: row.note } : {}),
    status,
    created_at: iso(row.created_at),
    expires_at: iso(row.expires_at),
    ...(answered ? { answer: { decision, ...(row.answer_minutes !== null ? { minutes: row.answer_minutes } : {}) } } : {}),
    ...(answered && row.answer_note !== null ? { note_from_parent: row.answer_note } : {}),
    ...(answered && row.answered_by_name !== null ? { answered_by_name: row.answered_by_name } : {}),
    ...(answered && row.answered_at !== null ? { answered_at: iso(row.answered_at) } : {}),
    // OK-163b: "Review" on a removal request opens Allow removal for that device.
    ...(row.kind === 'removal' && row.device_id ? { device_id: row.device_id, ...(row.device_name ? { device_name: row.device_name } : {}) } : {}),
  };
}

/** The weekly summary (FR-41, E7): typed now, built when its surface ships. */
export async function shapeSummary(_q: Queryable, _child: WithId, _week: string, _now: Date): Promise<SummaryDTO> {
  throw new Error('shapeSummary ships with the weekly summary (E7)');
}

/** A family export section (FR-51, E3): built from the activity builder, so the tier rule holds. */
export async function shapeExport(q: Queryable, child: WithId, now: Date): Promise<FamilyExportDTO> {
  const activity = await shapeActivity(q, child, '7d', now);
  return activity.tier === 'category'
    ? { tier: 'category', child_id: child.child_id, activity: activity satisfies ActivityCategoryDTO }
    : { tier: 'detail', child_id: child.child_id, activity };
}

// ───────── lint: usage tables are read only here and by ingestion ─────────

export const USAGE_TABLES = ['screen_time_days', 'usage_category_days', 'usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts'] as const;
const USAGE_RE = new RegExp(`\\b(${USAGE_TABLES.join('|')})\\b`);
const ALLOWED_DIRS = ['modules/visibility/', 'modules/usage/', 'db/migrations/'];
/** Files that name the tables only to refuse them (the raw-export refusal, OK-105b). */
const NAMES_TO_REFUSE = ['modules/lifecycle/tables.ts'];
/** The seed (OK-119 end-of-seed checks) and the weekly privacy check (OK-152) read them only to count what is forbidden. */
const PRIVACY_ASSERTIONS = ['seed/families.ts', 'modules/privacy/weekly-check.ts'];
/** The family erasure branch names them only to delete a removed child's rows (OK-144a); it reads none. */
const ERASURE = ['modules/family/erasure.ts'];
/** Retention (OK-148) names them only to delete rows older than 30 days; it reads none. */
const RETENTION = ['modules/retention/service.ts'];

/** One message per source line outside visibility and usage that names a usage table (OK-105a). */
export function lintUsageTableUse(file: string, source: string): string[] {
  if (ALLOWED_DIRS.some((d) => file.startsWith(d)) || NAMES_TO_REFUSE.includes(file) || PRIVACY_ASSERTIONS.includes(file) || ERASURE.includes(file) || RETENTION.includes(file)) return [];
  return source.split('\n').flatMap((line, i) => {
    const m = USAGE_RE.exec(line);
    return m ? [`${file}:${i + 1}: ${m[1]} is read outside the visibility and usage modules`] : [];
  });
}
