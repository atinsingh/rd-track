import { NEVER_COLLECTED_KEYS, isUrlShaped, localDateOf, usageV1, type ProductCategory, type UsageDayV1, type UsageResponse, type UsageV1 } from '@openkin/contracts';
import type { DeviceActor, Deps } from '../../context';
import { many, one, type Queryable } from '../../db/pool';
import { AppError, errors } from '../../lib/errors';
import { metrics } from '../../lib/metrics';
import { isProtectedApp, isProtectedDomain, protectedFor, type ProtectedResource } from '../protected';
import { jurisdictionRules } from '../family/jurisdiction';
import { childForTier, recordTriggerViolation, tierAt } from '../visibility';
import type { Tier } from '@openkin/contracts';

/**
 * Ingestion of `usage.v1` (OK-116a, FR-42, architecture §5.4): one strict contract for every
 * client. Each upload is a snapshot of whole local days for one device; a replay replaces that
 * device's rows for the day. Order: schema (never-collected fields refused) → consent (the
 * route's [VPC] gate) → date window → tier (OK-116b: a teen's apps, sites, videos and blocked
 * targets are discarded before any SQL) → titles flag → protected resources dropped (FR-77) →
 * category fill → write, one savepoint per row.
 * The response and the logs never echo a dropped value.
 */

const MAX_AGE_DAYS = 8;
const TOLERANCE_MS = 10 * 60_000;

interface Issue {
  path: string;
  message: string;
}

/** The value at a parse path in the raw body (to tell a URL-shaped domain from a typo). */
function at(input: unknown, path: readonly PropertyKey[]): unknown {
  let v = input;
  for (const k of path) v = v && typeof v === 'object' ? (v as Record<PropertyKey, unknown>)[k] : undefined;
  return v;
}

/**
 * Parses the body. Any unknown key (`url`, `content`, `message`, `keystrokes` or anything else)
 * and any domain, blocked target or app id that is URL-shaped (scheme, `/ ? # @ :`) is `forbidden_field`; any other failure is a
 * validation error. Details name paths only, never values.
 */
export function parseUsage(input: unknown): UsageV1 {
  const r = usageV1.safeParse(input);
  if (r.success) return r.data;
  const forbidden: Issue[] = [];
  const other: Issue[] = [];
  for (const i of r.error.issues) {
    if (i.code === 'unrecognized_keys') {
      for (const k of i.keys) {
        const known = (NEVER_COLLECTED_KEYS as readonly string[]).includes(k);
        forbidden.push({ path: [...i.path, k].join('.'), message: known ? 'never collected' : 'not part of usage.v1' });
      }
    } else if (['domain', 'target', 'app_id'].includes(String(i.path.at(-1))) && isUrlShaped(String(at(input, i.path) ?? ''))) {
      // A URL, path, port or query is never collected (FR-6, CR1-1): a privacy signal, not a typo.
      forbidden.push({ path: i.path.join('.'), message: 'a registrable domain or app id only: no scheme, port, path, query or fragment' });
    } else other.push({ path: i.path.join('.'), message: i.message });
  }
  if (forbidden.length) throw new AppError(400, 'forbidden_field', 'This field is never collected.', forbidden);
  throw errors.validation('Request validation failed', other);
}

/** The day's window in the child's timezone: up to 8 days back, never after local today (10 min tolerance). */
function inWindow(day: UsageDayV1, tz: string, now: Date): boolean {
  const today = localDateOf(now, tz);
  const latest = localDateOf(new Date(now.getTime() + TOLERANCE_MS), tz);
  const earliest = new Date(Date.parse(`${today}T12:00:00Z`) - MAX_AGE_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (day.local_date < earliest || day.local_date > latest) return false;
  return !(day.videos ?? []).some((v) => Date.parse(v.started_at) > now.getTime() + TOLERANCE_MS);
}

type Counts = UsageResponse['stored'];

/**
 * OK-116b: what may be stored for this child, decided before any SQL. Category tier (tier at
 * ingestion time, `tierAt(child, now)`): no apps, sites or videos, blocked attempts as counts
 * with target `*`. Any tier: protected domains and apps (and blocked attempts on them) are
 * dropped and counted, never echoed.
 */
export function filterDay(day: UsageDayV1, tier: Tier, shield: readonly ProtectedResource[], titlesOn: boolean): UsageDayV1 {
  let protectedDrops = 0;
  const keep = <T>(items: readonly T[], isProtected: (t: T) => boolean): T[] =>
    items.filter((t) => {
      if (!isProtected(t)) return true;
      protectedDrops++;
      return false;
    });
  const blocked = keep(day.blocked ?? [], (b) => b.target !== undefined && (b.kind === 'site' ? isProtectedDomain(b.target, shield) : isProtectedApp(b.target, shield)));
  const out: UsageDayV1 =
    tier === 'category'
      ? { ...day, apps: [], sites: [], videos: [], blocked: blocked.map((b) => ({ kind: b.kind, count: b.count })) }
      : {
          ...day,
          apps: keep(day.apps ?? [], (a) => isProtectedApp(a.app_id, shield)),
          sites: keep(day.sites ?? [], (s) => isProtectedDomain(s.domain, shield)),
          videos: titlesOn ? (day.videos ?? []) : [],
          blocked,
        };
  if (tier === 'category') {
    const detail = (day.apps?.length ?? 0) + (day.sites?.length ?? 0) + (day.videos?.length ?? 0);
    if (detail) metrics.inc('ingest_dropped_total', { reason: 'tier' }, detail);
  }
  if (protectedDrops) metrics.inc('ingest_dropped_total', { reason: 'protected' }, protectedDrops);
  return out;
}

/** A category-tier child's limit events may not name an app or a domain (FR-6): 400 `forbidden_field`. */
function assertCategoryLimitEvents(body: UsageV1): void {
  const paths = body.days.flatMap((d, i) =>
    (d.limit_events ?? []).flatMap((e, j) => [
      ...(e.app_id !== undefined ? [`days.${i}.limit_events.${j}.app_id`] : []),
      ...(e.domain !== undefined ? [`days.${i}.limit_events.${j}.domain`] : []),
    ]),
  );
  if (paths.length) throw new AppError(400, 'forbidden_field', 'This field is never collected.', paths.map((path) => ({ path, message: 'not for the category tier' })));
}

/** Category from the map for a key on this platform (or any), else `other` (ADR-0011). */
async function categoryMap(q: Queryable, platform: string, apps: string[], domains: string[]): Promise<Map<string, ProductCategory>> {
  if (!apps.length && !domains.length) return new Map();
  const found = await many<{ key_type: string; key: string; category: ProductCategory }>(
    q,
    `SELECT DISTINCT ON (key_type, key) key_type, key, category FROM category_map
     WHERE platform IN ($1, 'any') AND ((key_type = 'app' AND key = ANY($2)) OR (key_type = 'domain' AND key = ANY($3)))
     ORDER BY key_type, key, (platform = 'any')`,
    [platform, apps, domains],
  );
  return new Map(found.map((r) => [`${r.key_type}:${r.key}`, r.category]));
}

/** One row under its own savepoint: a database guard raise drops that row only (OK-105b). */
async function writeRow(q: Queryable, sql: string, args: unknown[]): Promise<boolean> {
  await q.query('SAVEPOINT usage_row');
  try {
    await q.query(sql, args);
    await q.query('RELEASE SAVEPOINT usage_row');
    return true;
  } catch (err) {
    await q.query('ROLLBACK TO SAVEPOINT usage_row');
    if (recordTriggerViolation(err)) return false;
    throw err;
  }
}

/** `POST /v1/device/usage` (runs in the device's family scope, in one transaction). */
export async function ingestUsage(deps: Deps, q: Queryable, device: DeviceActor, body: UsageV1): Promise<UsageResponse> {
  const now = deps.now();
  const child = await childForTier(q, device.userId);
  const tz = child.timezone || 'UTC';
  const dev = await one<{ os: string }>(q, 'SELECT os FROM devices WHERE id = $1', [device.deviceId]);
  const titlesOn = (await jurisdictionRules(q, child.jurisdiction)).youtube_titles;
  // The tier now, whatever the days' dates (FR-16: a teen's back-dated days hold no detail either).
  const tier = tierAt(child, now);
  if (tier === 'category') assertCategoryLimitEvents(body);
  const shield = await protectedFor(q, [child.jurisdiction]);

  const accepted = body.days.filter((d) => inWindow(d, tz, now));
  const rejected_days = body.days.filter((d) => !accepted.includes(d)).map((d) => ({ local_date: d.local_date, code: 'date_window' as const }));
  if (!accepted.length) throw new AppError(400, 'date_window', 'Every day is outside the accepted window.', rejected_days.map((r, i) => ({ path: `days.${i}`, message: r.code })));

  const stored: Counts = { categories: 0, apps: 0, sites: 0, videos: 0, blocked: 0 };
  for (const raw of accepted) {
    const day = filterDay(raw, tier, shield, titlesOn);
    const apps = day.apps ?? [];
    const sites = day.sites ?? [];
    const videos = day.videos ?? [];
    const blocked = day.blocked ?? [];
    const map = await categoryMap(q, dev?.os ?? 'any', apps.filter((a) => !a.category).map((a) => a.app_id), sites.filter((s) => !s.category).map((s) => s.domain));
    const key = [device.organizationId, device.userId, device.deviceId, day.local_date];

    // A snapshot: this device's rows for the day are replaced.
    for (const t of ['screen_time_days', 'usage_category_days', 'usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts']) {
      await q.query(`DELETE FROM ${t} WHERE organization_id = $1 AND child_id = $2 AND device_id = $3 AND local_date = $4`, key);
    }
    await q.query(
      `INSERT INTO screen_time_days (organization_id, child_id, device_id, local_date, minutes, updated_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [...key, day.total_minutes, now.toISOString()],
    );
    const byCategory = new Map<string, number>();
    for (const c of day.categories) byCategory.set(c.category, Math.min(1440, (byCategory.get(c.category) ?? 0) + c.minutes));
    for (const [category, minutes] of byCategory) {
      if (await writeRow(q, `INSERT INTO usage_category_days (organization_id, child_id, device_id, local_date, category, minutes) VALUES ($1, $2, $3, $4, $5, $6)`, [...key, category, minutes])) stored.categories++;
    }
    for (const a of mergeBy(apps, (a) => a.app_id, (x, y) => ({ ...x, minutes: Math.min(1440, x.minutes + y.minutes) }))) {
      const category = a.category ?? map.get(`app:${a.app_id}`) ?? 'other';
      if (await writeRow(q, `INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [...key, a.app_id, a.name, category, a.minutes])) stored.apps++;
    }
    for (const s of mergeBy(sites, (s) => s.domain, (x, y) => ({ ...x, visits: x.visits + y.visits, minutes: x.minutes === null && y.minutes === null ? null : Math.min(1440, (x.minutes ?? 0) + (y.minutes ?? 0)) }))) {
      const category = s.category ?? map.get(`domain:${s.domain}`) ?? 'other';
      if (await writeRow(q, `INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, minutes, visits) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [...key, s.domain, category, s.minutes, s.visits])) stored.sites++;
    }
    for (const v of videos) {
      if (await writeRow(q, `INSERT INTO video_views (organization_id, child_id, device_id, local_date, title, category, minutes, started_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [...key, v.title, v.category ?? 'video', v.minutes, v.started_at])) stored.videos++;
    }
    for (const b of mergeBy(blocked.map((b) => ({ ...b, target: b.target ?? '*' })), (b) => `${b.kind}:${b.target}`, (x, y) => ({ ...x, count: x.count + y.count }))) {
      if (await writeRow(q, `INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [...key, b.kind, b.target, b.count])) stored.blocked++;
    }
  }
  return { accepted_days: accepted.length, rejected_days, stored, server_time: now.toISOString() };
}

/** Merges entries with the same key (a device may list an app twice). */
function mergeBy<T>(items: readonly T[], key: (t: T) => string, merge: (a: T, b: T) => T): T[] {
  const out = new Map<string, T>();
  for (const it of items) {
    const k = key(it);
    const cur = out.get(k);
    out.set(k, cur ? merge(cur, it) : it);
  }
  return [...out.values()];
}
