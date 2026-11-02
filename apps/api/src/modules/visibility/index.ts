import {
  localDateOf,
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
  type ProductCategory,
  type SiteVisits,
  type SummaryDTO,
  type Tier,
  type TodayCardDTO,
  type VideoView,
} from '@openkin/contracts';
import { many, one, type Queryable } from '../../db/pool';
import { errors } from '../../lib/errors';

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
  category_tier_from: string;
  timezone: string;
  /** A change that would make a teen detail tier, waiting to apply (OK-142a). */
  pending_downgrade: { effective_at: string } | null;
}

/**
 * The tier at `instant`: `category` once the child's local date (in their timezone) reaches
 * `category_tier_from`, else `detail`; a pending downgrade keeps `category` until it applies.
 */
export function tierAt(child: TierChild, instant: Date): Tier {
  if (child.pending_downgrade && instant.getTime() < Date.parse(child.pending_downgrade.effective_at)) return 'category';
  return localDateOf(instant, child.timezone || 'UTC') >= child.category_tier_from ? 'category' : 'detail';
}

/** Loads what tierAt needs for one child of the current scope (404 if not this family's). */
export async function childForTier(q: Queryable, childId: string): Promise<TierChild & { child_id: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(childId)) throw errors.notFound('Child');
  const r = await one<{ child_id: string; category_tier_from: string; timezone: string }>(
    q,
    `SELECT c.user_id AS child_id, c.category_tier_from::text AS category_tier_from, u.timezone
     FROM child_profiles c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1`,
    [childId],
  );
  if (!r) throw errors.notFound('Child');
  // pending_profile_changes arrives with OK-142a; until then there is never a pending downgrade.
  return { ...r, pending_downgrade: null };
}

type WithId = TierChild & { child_id: string };

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function rangeDates(range: ActivityRange, today: string): { from: string; to: string } {
  return range === 'today' ? { from: today, to: today } : { from: addDays(today, -6), to: today };
}

// ───────── counts every tier may read ─────────

async function totalMinutes(q: Queryable, childId: string, from: string, to: string): Promise<number> {
  const r = await one<{ n: number }>(
    q,
    `SELECT coalesce(sum(minutes), 0)::int AS n FROM screen_time_days WHERE child_id = $1 AND local_date BETWEEN $2 AND $3`,
    [childId, from, to],
  );
  return r?.n ?? 0;
}

async function categoryMinutes(q: Queryable, childId: string, from: string, to: string): Promise<CategoryMinutes[]> {
  return many<CategoryMinutes>(
    q,
    `SELECT category, sum(minutes)::int AS minutes FROM usage_category_days WHERE child_id = $1 AND local_date BETWEEN $2 AND $3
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
    `SELECT app_id, max(app_name) AS name, max(category) AS category, sum(minutes)::int AS minutes FROM usage_app_days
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

// ───────── surface builders ─────────

/** A child's card on Today (FR-31). */
export async function shapeToday(q: Queryable, child: WithId, now: Date): Promise<TodayCardDTO> {
  const date = localDateOf(now, child.timezone || 'UTC');
  const used = await totalMinutes(q, child.child_id, date, date);
  if (tierAt(child, now) === 'category') {
    return { tier: 'category', child_id: child.child_id, date, used_minutes: used, categories: await categoryMinutes(q, child.child_id, date, date) };
  }
  return { tier: 'detail', child_id: child.child_id, date, used_minutes: used, top_apps: await appMinutes(q, child.child_id, date, date, 5) };
}

/** A child's day (FR-32). The tier is the child's tier now, whatever the day's date (FR-16). */
export async function shapeDay(q: Queryable, child: WithId, date: string, now: Date): Promise<ChildDayDTO> {
  const total = await totalMinutes(q, child.child_id, date, date);
  const categories = await categoryMinutes(q, child.child_id, date, date);
  if (tierAt(child, now) === 'category') {
    return { tier: 'category', child_id: child.child_id, date, total_minutes: total, categories, blocked_count: await blockedCount(q, child.child_id, date, date) };
  }
  return {
    tier: 'detail',
    child_id: child.child_id,
    date,
    total_minutes: total,
    categories,
    apps: await appMinutes(q, child.child_id, date, date),
    sites: await sites(q, child.child_id, date, date),
    videos: await videos(q, child.child_id, date, date),
    blocked: await blockedTargets(q, child.child_id, date, date),
  };
}

/** Activity, today or the last 7 days (FR-43, FR-44). */
export async function shapeActivity(q: Queryable, child: WithId, range: ActivityRange, now: Date): Promise<ActivityDTO> {
  const { from, to } = rangeDates(range, localDateOf(now, child.timezone || 'UTC'));
  const total = await totalMinutes(q, child.child_id, from, to);
  const categories = await categoryMinutes(q, child.child_id, from, to);
  if (tierAt(child, now) === 'category') {
    return { tier: 'category', child_id: child.child_id, range, from, to, total_minutes: total, categories, blocked_count: await blockedCount(q, child.child_id, from, to) };
  }
  return {
    tier: 'detail',
    child_id: child.child_id,
    range,
    from,
    to,
    total_minutes: total,
    categories,
    apps: await appMinutes(q, child.child_id, from, to),
    sites: await sites(q, child.child_id, from, to),
    videos: await videos(q, child.child_id, from, to),
    blocked: await blockedTargets(q, child.child_id, from, to),
  };
}

/** A stored alert row (OK-133 writes them), shaped at read with the tier now — never trusting the tier at write. */
export interface AlertRow {
  id: string;
  kind: string;
  child_id: string;
  created_at: string;
  data: Record<string, unknown>;
}

export function shapeAlert(row: AlertRow, tier: Tier): AlertDTO {
  const d = row.data;
  const str = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : undefined);
  const base = { id: row.id, kind: row.kind, child_id: row.child_id, created_at: row.created_at, rule_kind: str('rule_kind'), device_name: str('device_name') };
  if (tier === 'category') return { tier, ...base, category: str('category') as ProductCategory | undefined };
  return { tier, ...base, app: str('app'), domain: str('domain'), browser: str('browser'), minutes: typeof d.minutes === 'number' ? d.minutes : undefined };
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

export function shapeNotification(row: NotificationRow, tier: Tier): NotificationShapedDTO {
  const base = { id: row.id, kind: row.kind, child_id: row.child_id, created_at: row.created_at, read_at: row.read_at, message_key: row.message_key, link: row.link };
  const child_name = row.child_name ?? undefined;
  if (tier === 'category') return { tier, ...base, vars: { child_name, category: row.ref?.category } };
  return { tier, ...base, vars: { child_name, app: row.ref?.app, minutes: row.ref?.minutes } };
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

/** One message per source line outside visibility and usage that names a usage table (OK-105a). */
export function lintUsageTableUse(file: string, source: string): string[] {
  if (ALLOWED_DIRS.some((d) => file.startsWith(d))) return [];
  return source.split('\n').flatMap((line, i) => {
    const m = USAGE_RE.exec(line);
    return m ? [`${file}:${i + 1}: ${m[1]} is read outside the visibility and usage modules`] : [];
  });
}
