import {
  ALERT_CATEGORY_KEYS,
  ALERT_DATA,
  ALERTS_PAGE,
  EXTENSION_BROWSERS,
  LIMIT_RULE_KINDS,
  REMOVAL_ATTEMPT_COUNT_MAX,
  WEEKDAYS,
  deviceAlertsQuery,
  familyAlertsQuery,
  type AlertKind,
  type AlertList,
  type ExtensionStatesV1,
  type FamilyRules,
  type LimitRuleKind,
  type ProductCategory,
  type RequestKind,
  type RequestOutcome,
  type SilenceAfter,
  type StoredRemovalAttemptKind,
  type UsageDayV1,
} from '@openkin/contracts';
import type { Deps, DeviceActor, UserActor } from '../../context';
import { errors } from '../../lib/errors';
import { many, one, type Queryable } from '../../db/pool';
import { metrics } from '../../lib/metrics';
import { recordAlertWritten } from '../../lib/ops-metrics';
import { parse } from '../../lib/validate';
import { dbNow } from '../family/clock';
import { notify } from '../engine/notify';
import { assertFamily, rulesForChild } from '../family/service';
import { notifyChildInbox } from '../family/sync';
import { protectedFor, type ProtectedResource } from '../protected';
import { childForTier, pendingDowngradeSql, shapeAlert, tierAt, tierChildOf, type AlertRow, type WithId } from '../visibility';
import { recordView } from '../who-looked';

/**
 * The alerts module (OK-133; FR-37, FR-38, FR-5, FR-81, FR-82; ADR-0006, ADR-0011; architecture
 * §3.3 `alerts`, §4.3 `family_alerts`, §5.2, §5.4 step 9, §6.7).
 *
 * - **One writer.** Every alert goes through `alertsWriter.write`: the child's tier at the
 *   write decides the form of `data`; the category form keeps only the kind's category keys,
 *   and both forms are validated against the kind's schema (`ALERT_DATA`) before the INSERT. A
 *   database CHECK refuses app, domain, browser or minutes in a category-tier row (072).
 * - **Dedupe.** `dedupe_key` is unique per family: a second alert with the same key is not
 *   written. Device alerts of FR-38 (a)–(c) are one per device and kind within 24 h: a repeat
 *   while one is open is nothing, a repeat after it closed reopens it (`once24h`) and notifies
 *   no one again (CCc-7: its bell item is unread again).
 * - **Closure.** A heartbeat closes the device's open `device_silent` ("Back online at 2:05 pm",
 *   `closed_reason: device_back`); the extension back on every browser closes `extension_off`.
 * - **Reads** go through `visibility.shapeAlert` with the tier now (`listFamilyAlerts`).
 * - Every new or reopened alert wakes the child's devices (`NOTIFY child_inbox`) and is a notice
 *   in the parents' bell (OK-134, `bellForAlert`); nothing here names a child in a log or an email.
 */

/** What one alert is about. `data` is the detail form; the writer derives the category form. */
export interface AlertWrite {
  organizationId: string;
  childId: string;
  deviceId?: string | null;
  kind: AlertKind;
  data: Record<string, unknown>;
  dedupeKey: string;
  /** The server time of the event (the database clock). */
  at: Date;
  /**
   * When the event happened, if earlier than `at` (a device's own report: a removal attempt's
   * `at`). A tamper case's latency is timed from it (OK-163b); else from `at`.
   */
  occurredAt?: Date;
}

/** Keeps the keys the category form of `kind` may hold (a teen's alert never names an app). */
function categoryForm(kind: AlertKind, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ALERT_CATEGORY_KEYS[kind]) if (data[k] !== undefined) out[k] = data[k];
  return out;
}

/**
 * The stored form of an alert's data: the child's tier at `at` decides it (a teen's keeps only
 * the kind's category keys), validated against the kind's schema (`ALERT_DATA`).
 */
async function tierForm(q: Queryable, childId: string, kind: AlertKind, raw: Record<string, unknown>, at: Date): Promise<{ tier: 'detail' | 'category'; data: Record<string, unknown> }> {
  const tier = tierAt(await childForTier(q, childId), at);
  return { tier, data: ALERT_DATA[kind][tier].parse(tier === 'category' ? categoryForm(kind, raw) : raw) as Record<string, unknown> };
}

/** A device's change of extension state, as the heartbeat reports it (OK-156 AC5). */
export interface ExtensionStateChange {
  organizationId: string;
  childId: string;
  deviceId: string;
  /** The last reported state (null before the first `heartbeat.v1`). */
  before: ExtensionStatesV1 | null;
  after: ExtensionStatesV1;
  /** The server time of the heartbeat. */
  at: Date;
}

interface DeviceEvent {
  organizationId: string;
  childId: string;
  deviceId: string;
  at: Date;
}

/** FR-38: repeats of (a)–(c) for one device within 24 h are suppressed; (d) counts them on the open alert (OK-163b). */
const REPEAT_WINDOW_MS = 24 * 3_600_000;
const OFF_STATES = new Set(['missing', 'installed_disabled']);

/** A limit event of `usage.v1` (`limit_events[]`), with what resolving it needs. */
export interface LimitEvent {
  organizationId: string;
  deviceId: string;
  child: WithId;
  /** The device's platform, for `category_map`. */
  os: string;
  localDate: string;
  event: NonNullable<UsageDayV1['limit_events']>[number];
  at: Date;
}

/** How a request ended (CCb-4), for the parents and the child. Never the note or the target. */
export interface RequestOutcomeWrite {
  organizationId: string;
  childId: string;
  requestId: string;
  requestKind: RequestKind;
  decision: RequestOutcome;
  /** An approved `more_time`: the parent's +15, +30 or +60. */
  minutes?: number;
  /** The answering parent (read as `by_name`): the other parent sees "Ana gave Maya +15 min". */
  by?: string;
  at: Date;
}

/** A removal attempt as `POST /v1/device/events` stored it (OK-163b, FR-38 case (d)). */
export interface RemovalAttemptWrite extends DeviceEvent {
  kind: StoredRemovalAttemptKind;
  /** The device's own time of the attempt (`last_at`; the latency is timed from it). */
  occurredAt: Date;
}

/** The FR-38 tamper case of an alert kind: (a) silence, (b) a reported extension off, (d) a removal attempt (OK-163b). */
const TAMPER_CASE: Partial<Record<AlertKind, 'a' | 'b' | 'c' | 'd'>> = { device_silent: 'a', extension_off: 'b', removal_attempt: 'd' };

/**
 * A silence after a parent allowed the removal, or was shown a parent code, within the last 24 h
 * and with no `removal-started` (OK-163b AC3, CC-8): the device most likely uninstalled offline.
 * The alert says so and is informational (in-app only, never emailed).
 */
const informational = (kind: AlertKind, data: Record<string, unknown>) => kind === 'device_silent' && typeof data.after === 'string';

/**
 * Whether an alert is emailed (CCb-15, FR-39: requests and tamper alerts): the FR-38 tamper
 * cases, unless informational; and a family's own device that left it for another family
 * (CCc-4: its alert is about that device, `device_id`; the family the computer joined is told
 * in-app only). The email is the generic `needs_attention` template: no child data.
 */
const emailed = (kind: AlertKind, data: Record<string, unknown>, deviceId: string | null) =>
  (TAMPER_CASE[kind] !== undefined && !informational(kind, data)) || (kind === 'device_reenrolled' && deviceId !== null);

/**
 * The writers. Properties of one object so a test can observe or replace a call (the
 * heartbeat's hook, the expiry job's per-family failure).
 */
export const alertsWriter = {
  /** Writes one alert unless its dedupe key exists. True when a row was written. */
  async write(deps: Pick<Deps, 'now'>, q: Queryable, w: AlertWrite): Promise<boolean> {
    const { tier, data } = await tierForm(q, w.childId, w.kind, w.data, w.at);
    const r = await one<{ id: string }>(
      q,
      `INSERT INTO family_alerts (organization_id, child_id, device_id, kind, data, tier_at_write, dedupe_key, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (organization_id, dedupe_key) DO NOTHING RETURNING id`,
      [w.organizationId, w.childId, w.deviceId ?? null, w.kind, JSON.stringify(data), tier, w.dedupeKey, w.at.toISOString()],
    );
    if (!r) return false;
    await bellForAlert(q, {
      organizationId: w.organizationId,
      alertId: r.id,
      kind: w.kind,
      by: typeof data.by === 'string' ? data.by : undefined,
      at: w.at,
      emailed: emailed(w.kind, data, w.deviceId ?? null),
    });
    // OK-151: `alerts_written_total{kind}`; a tamper case also times the event → stored alert.
    recordAlertWritten(w.kind, { tamperCase: TAMPER_CASE[w.kind], latencySeconds: (deps.now().getTime() - (w.occurredAt ?? w.at).getTime()) / 1000 });
    await notifyChildInbox(q, w.childId);
    return true;
  },

  /**
   * One alert per device and kind within 24 h (FR-38 (a)–(c)): nothing while one is open; a
   * closed one younger than 24 h is reopened (no new notice or email, CCc-7); else a new one.
   * Serialised per device and kind.
   */
  async once24h(deps: Pick<Deps, 'now'>, q: Queryable, kind: 'extension_off' | 'device_silent', e: DeviceEvent, data: Record<string, unknown> = {}): Promise<boolean> {
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`alert:${kind}:${e.deviceId}`]);
    const last = await one<{ id: string; closed_at: string | null; created_at: Date; data: Record<string, unknown> }>(
      q,
      `SELECT id, closed_at, created_at, data FROM family_alerts WHERE organization_id = $1 AND device_id = $2 AND kind = $3 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [e.organizationId, e.deviceId, kind],
    );
    if (last && last.closed_at === null) return false;
    if (last && e.at.getTime() - new Date(last.created_at).getTime() < REPEAT_WINDOW_MS) {
      // CR1c-1: the reopened alert says what happened this time (a silence after an approval is
      // `after` and informational; another browser is named), in the child's tier form now.
      const next = await tierForm(q, e.childId, kind, data, e.at);
      await q.query(`UPDATE family_alerts SET closed_at = NULL, closed_reason = NULL, data = $2, tier_at_write = $3 WHERE id = $1`, [last.id, JSON.stringify(next.data), next.tier]);
      if (emailed(kind, next.data, e.deviceId) && !emailed(kind, last.data ?? {}, e.deviceId)) {
        // It was informational (never emailed) and is a tamper case now: tell the parents as new.
        await bellForAlert(q, { organizationId: e.organizationId, alertId: last.id, kind, at: e.at, emailed: true });
      } else {
        // CCc-7: a repeat within 24 h is suppressed (FR-38): no new notice and no new email; the
        // parents' item about it is unread again (a flapping extension notifies once per 24 h).
        await q.query(`UPDATE notifications SET read_at = NULL WHERE organization_id = $1 AND ref_type = 'family_alert' AND ref_id = $2`, [e.organizationId, last.id]);
      }
      await notifyChildInbox(q, e.childId);
      return true;
    }
    return alertsWriter.write(deps, q, { ...e, kind, data, dedupeKey: `${kind}:${e.deviceId}:${e.at.toISOString()}` });
  },

  /**
   * Case (b) (FR-38, FR-81; arch §6.7), inline in the heartbeat's transaction (OK-156 AC5): a
   * browser whose extension became missing or disabled → `extension_off` (the detail form names
   * it); every reported browser back on → the open alert closes (`extension_back`).
   */
  async extensionStateChanged(deps: Pick<Deps, 'now'>, q: Queryable, change: ExtensionStateChange): Promise<void> {
    const off = EXTENSION_BROWSERS.filter((b) => change.after[b] && OFF_STATES.has(change.after[b]!.state));
    const newly = off.filter((b) => change.before?.[b]?.state !== change.after[b]!.state);
    const e = { organizationId: change.organizationId, childId: change.childId, deviceId: change.deviceId, at: change.at };
    if (newly.length) {
      const b = newly[0]!;
      await alertsWriter.extensionOff(deps, q, { ...e, browser: b, state: change.after[b]!.state as 'missing' | 'installed_disabled' });
    } else if (!off.length) {
      await closeOpen(q, e, 'extension_off', 'extension_back');
    }
  },

  /** `extension_off` for a device (the heartbeat, or the uninstall page with no browser named). */
  async extensionOff(deps: Pick<Deps, 'now'>, q: Queryable, e: DeviceEvent & { browser?: string; state?: 'missing' | 'installed_disabled' }): Promise<boolean> {
    const { browser, state, ...ev } = e;
    return alertsWriter.once24h(deps, q, 'extension_off', ev, { ...(browser ? { browser } : {}), ...(state ? { state } : {}) });
  },

  /**
   * Case (a): the silence sweep's writer (E2, OK-207). After an unused approval or a shown,
   * unused parent code of the last 24 h (OK-163b AC3, CC-8), the alert says so (`after`) and is
   * informational: "<device> stopped checking in after you allowed its removal".
   */
  async deviceSilent(deps: Pick<Deps, 'now'>, q: Queryable, e: DeviceEvent): Promise<boolean> {
    const before = await one<{ via: 'app' | 'code' }>(
      q,
      `SELECT via FROM device_removal_approvals
       WHERE organization_id = $1 AND device_id = $2 AND started_at IS NULL AND approved_at <= $3 AND approved_at > $3::timestamptz - interval '24 hours'
       ORDER BY (via = 'app') DESC, approved_at DESC LIMIT 1`,
      [e.organizationId, e.deviceId, e.at.toISOString()],
    );
    const after: SilenceAfter | undefined = before ? (before.via === 'app' ? 'removal_approval' : 'removal_code') : undefined;
    return alertsWriter.once24h(deps, q, 'device_silent', e, after ? { after } : {});
  },

  /**
   * Case (d) (FR-38, FR-7; OK-163b AC1), inline in `POST /v1/device/events`: a blocked or reported
   * attempt to remove Openkin. The first attempt from a device is a new alert (the parents' bell,
   * the child's devices woken); every further attempt within 24 h of it is **counted** on that
   * alert ("2 attempts") and wakes the devices again, but notifies no one twice: never dropped,
   * so "your parent can see that you tried" stays true. An OS administrator's removal
   * (`admin_uninstall`) is its own alert ("Openkin was removed by an administrator of <device>"),
   * never counted with the blocked attempts. A teen's alert names no app or setting (the
   * writer's category form keeps the count and the time). Serialised per device.
   */
  async removalAttempt(deps: Pick<Deps, 'now'>, q: Queryable, e: RemovalAttemptWrite): Promise<'written' | 'counted'> {
    const admin = e.kind === 'admin_uninstall';
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`alert:removal_attempt:${e.deviceId}`]);
    const open = await one<{ id: string; data: { count?: number; last_at?: string } }>(
      q,
      `SELECT id, data FROM family_alerts
       WHERE organization_id = $1 AND device_id = $2 AND kind = 'removal_attempt' AND closed_at IS NULL AND created_at > $3
         AND (data ? 'admin_removal') = $4
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [e.organizationId, e.deviceId, new Date(e.at.getTime() - REPEAT_WINDOW_MS).toISOString(), admin],
    );
    const at = e.occurredAt.toISOString();
    if (open) {
      const count = Math.min((open.data.count ?? 1) + 1, REMOVAL_ATTEMPT_COUNT_MAX);
      const last = open.data.last_at && open.data.last_at > at ? open.data.last_at : at;
      await q.query(`UPDATE family_alerts SET data = data || $2::jsonb WHERE id = $1`, [open.id, JSON.stringify({ count, last_at: last })]);
      await notifyChildInbox(q, e.childId);
      return 'counted';
    }
    await alertsWriter.write(deps, q, {
      organizationId: e.organizationId,
      childId: e.childId,
      deviceId: e.deviceId,
      kind: 'removal_attempt',
      data: { attempt: e.kind, count: 1, last_at: at, ...(admin ? { admin_removal: true } : {}) },
      dedupeKey: `removal_attempt:${e.deviceId}:${admin ? 'admin' : 'attempt'}:${e.at.toISOString()}`,
      at: e.at,
      occurredAt: e.occurredAt,
    });
    return 'written';
  },

  /** A heartbeat: the device's open silence closes, "Back online at <time>" (FR-37, FR-38). */
  async deviceSeen(q: Queryable, e: DeviceEvent): Promise<void> {
    await closeOpen(q, e, 'device_silent', 'device_back');
  },

  /**
   * A reached limit (arch §5.4 step 9): the rule is resolved against the limits of the event's
   * revision; an app limit's app is mapped through `category_map`. A teen's alert stores
   * `{rule_kind, category}` (the writer's category form) and dedupes per category; an
   * under-13's `{rule_kind, app, minutes, category}`. One per child, local date and limit.
   */
  async limitReached(deps: Pick<Deps, 'now'>, q: Queryable, l: LimitEvent): Promise<boolean> {
    const rule = l.event.rule as LimitRuleKind;
    if (!(LIMIT_RULE_KINDS as readonly string[]).includes(rule)) return unresolved('rule');
    const limits = await limitsAt(q, l.organizationId, l.child.child_id, l.event.revision);
    const tier = tierAt(l.child, l.at);
    const base = { organizationId: l.organizationId, childId: l.child.child_id, deviceId: l.deviceId, kind: 'limit_reached' as const, at: l.at };
    if (rule === 'daily_budget') {
      const minutes = limits.daily_budget[weekdayOf(l.localDate)];
      return alertsWriter.write(deps, q, { ...base, data: { rule_kind: rule, ...(minutes !== undefined ? { minutes } : {}) }, dedupeKey: `limit_reached:${l.child.child_id}:${l.localDate}:daily_budget` });
    }
    const byIndex = l.event.rule_index !== undefined ? limits.app_limits[l.event.rule_index] : undefined;
    // A detail-tier device may name the app; a teen's can't (refused at ingestion, FR-6).
    const app = (tier === 'detail' ? l.event.app_id : undefined) ?? byIndex?.app;
    if (!app) return unresolved('rule_index');
    const minutes = (byIndex?.app === app ? byIndex : limits.app_limits.find((x) => x.app === app))?.minutes;
    const category = await categoryOf(q, l.os, app);
    // The key of a teen's alert holds the category, never the app.
    const key = tier === 'category' ? category : app;
    return alertsWriter.write(deps, q, {
      ...base,
      data: { rule_kind: rule, app, ...(minutes !== undefined ? { minutes } : {}), category },
      dedupeKey: `limit_reached:${l.child.child_id}:${l.localDate}:app_limit:${key}`,
    });
  },

  /** CCb-4: an answer or an expiry. One outcome per request (`request:<id>:outcome`). */
  async requestOutcome(deps: Pick<Deps, 'now'>, q: Queryable, o: RequestOutcomeWrite): Promise<boolean> {
    return alertsWriter.write(deps, q, {
      organizationId: o.organizationId,
      childId: o.childId,
      kind: 'request_outcome',
      data: {
        request_id: o.requestId,
        request_kind: o.requestKind,
        decision: o.decision,
        ...(o.minutes !== undefined ? { minutes: o.minutes } : {}),
        ...(o.by ? { by: o.by } : {}),
      },
      dedupeKey: `request:${o.requestId}:outcome`,
      at: o.at,
    });
  },
};

/**
 * OK-134: a new (or reopened) alert is a notice in each parent's bell — a reference and catalogue
 * keys only (OK-107); the bell words it at read with the child's tier then. An outcome goes to the
 * parents who did not answer (CCb-4). Email (CCb-15): only the tamper cases (FR-38) and a device
 * that left the family (CCc-4, `emailed`), as the generic `needs_attention` template, sent 10
 * minutes later and only if still unread; every other alert is in-app only.
 */
const EMAIL_AFTER_MS = 10 * 60_000;
async function bellForAlert(q: Queryable, a: { organizationId: string; alertId: string; kind: AlertKind; by?: string; at: Date; emailed: boolean }): Promise<void> {
  const parents = await many<{ id: string }>(q, `SELECT id FROM users WHERE organization_id = $1 AND org_role = 'org_admin' AND status = 'active' AND id <> $2::uuid`, [
    a.organizationId,
    a.by ?? '00000000-0000-0000-0000-000000000000',
  ]);
  if (!parents.length) return;
  await notify(q, a.organizationId, parents.map((p) => p.id), {
    kind: 'family.alert',
    category: a.kind === 'request_outcome' ? 'approvals' : 'devices',
    title: 'needs_attention',
    body: 'needs_attention',
    link: '/family/requests',
    emailTemplate: 'needs_attention',
    ref: { type: 'family_alert', id: a.alertId },
    ...(a.emailed ? { emailAt: new Date(a.at.getTime() + EMAIL_AFTER_MS) } : { inAppOnly: true }),
  });
}

function unresolved(reason: 'rule' | 'rule_index'): false {
  metrics.inc('limit_events_unresolved_total', { reason });
  return false;
}

async function closeOpen(q: Queryable, e: DeviceEvent, kind: AlertKind, reason: 'device_back' | 'extension_back'): Promise<void> {
  const r = await q.query(
    `UPDATE family_alerts SET closed_at = $4, closed_reason = $5 WHERE organization_id = $1 AND device_id = $2 AND kind = $3 AND closed_at IS NULL`,
    [e.organizationId, e.deviceId, kind, e.at.toISOString(), reason],
  );
  if (r.rowCount) await notifyChildInbox(q, e.childId);
}

const weekdayOf = (localDate: string) => WEEKDAYS[(new Date(`${localDate}T12:00:00Z`).getUTCDay() + 6) % 7]!;

/** Category from the map for an app on this platform (or any), else `other` (ADR-0011). */
async function categoryOf(q: Queryable, os: string, app: string): Promise<ProductCategory> {
  const r = await one<{ category: ProductCategory }>(
    q,
    `SELECT category FROM category_map WHERE key_type = 'app' AND key = $2 AND platform IN ($1, 'any') ORDER BY (platform = 'any') LIMIT 1`,
    [os, app],
  );
  return r?.category ?? 'other';
}

// ───────── the limits of a revision (072 `rules_limit_history`) ─────────

type Limits = Pick<FamilyRules, 'app_limits' | 'daily_budget'>;

/** Records the limits of each child a rules save reaches, at the revision it made (072). */
export async function recordLimitHistory(q: Queryable, orgId: string, revision: number, children: { childId: string; rules: Limits }[]): Promise<void> {
  for (const c of children) {
    await q.query(
      `INSERT INTO rules_limit_history (organization_id, child_id, revision, app_limits, daily_budget) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (organization_id, child_id, revision) DO UPDATE SET app_limits = EXCLUDED.app_limits, daily_budget = EXCLUDED.daily_budget`,
      [orgId, c.childId, revision, JSON.stringify(c.rules.app_limits), JSON.stringify(c.rules.daily_budget)],
    );
  }
}

/** Limits at `revision`: the latest save at or before it; before any save, the rules now. */
async function limitsAt(q: Queryable, orgId: string, childId: string, revision: number): Promise<Limits> {
  const r = await one<Limits>(
    q,
    `SELECT app_limits, daily_budget FROM rules_limit_history WHERE organization_id = $1 AND child_id = $2 AND revision <= $3 ORDER BY revision DESC LIMIT 1`,
    [orgId, childId, revision],
  );
  return r ?? (await rulesForChild(q, orgId, childId)).rules;
}

// ───────── the parents' read ─────────

/** Alerts are kept 90 days (architecture §4.4); the list shows no more. */
const LIST_DAYS = 90;

/**
 * `GET /v1/family/alerts?child=&before=` (OK-133 AC4; architecture §5.2): newest first, 20 a
 * page, each built by `visibility.shapeAlert(row, tierAt(child, now))` — never from
 * `tier_at_write`. A child or cursor of another family matches nothing. Reading alerts that
 * name a child is a view of that child's alerts (OK-132, FR-47).
 */
export async function listFamilyAlerts(deps: Deps, q: Queryable, actor: UserActor, query: unknown): Promise<AlertList> {
  await assertFamily(q, actor);
  const f = parse(familyAlertsQuery, query);
  const { list, children } = await alertsOf(deps, q, actor.organizationId, f);
  for (const childId of children) await recordView(deps, q, { organizationId: actor.organizationId, viewerId: actor.userId, childId, surface: 'alerts', actor });
  return list;
}

/**
 * `GET /v1/device/alerts?before=` (OK-139, FR-45): the parents' list for the credential's own
 * child, by the same builder; a device read logs no view. A cursor of another child is 404.
 */
export async function deviceAlerts(deps: Deps, q: Queryable, device: DeviceActor, query: unknown): Promise<AlertList> {
  const f = parse(deviceAlertsQuery, query);
  await childForTier(q, device.userId);
  if (f.before && !(await one(q, `SELECT 1 FROM family_alerts WHERE id = $1 AND organization_id = $2 AND child_id = $3`, [f.before, device.organizationId, device.userId]))) {
    throw errors.notFound('Alert');
  }
  return (await alertsOf(deps, q, device.organizationId, { child: device.userId, before: f.before })).list;
}

/** The one builder of the list (parents and device): a page and the children it names. */
async function alertsOf(deps: Deps, q: Queryable, orgId: string, f: { child?: string; before?: string }): Promise<{ list: AlertList; children: string[] }> {
  const now = await dbNow(deps, q);
  const cursor = f.before
    ? await one<{ created_at: Date; id: string }>(q, `SELECT created_at, id FROM family_alerts WHERE id = $1 AND organization_id = $2`, [f.before, orgId])
    : null;
  if (f.before && !cursor) return { list: { items: [] }, children: [] };
  const args: unknown[] = [orgId, now.toISOString()];
  const where = [`a.organization_id = $1`, `a.created_at > $2::timestamptz - make_interval(days => ${LIST_DAYS})`];
  if (f.child) where.push(`a.child_id = $${args.push(f.child)}`);
  if (cursor) where.push(`(a.created_at, a.id) < ($${args.push(new Date(cursor.created_at).toISOString())}::timestamptz, $${args.push(cursor.id)}::uuid)`);
  const rows = await many<AlertRow>(
    q,
    `SELECT a.id, a.kind, a.child_id, a.device_id, d.name AS device_name, a.created_at, a.closed_at, a.closed_reason, a.data, p.display_name AS by_name
     FROM family_alerts a
     LEFT JOIN devices d ON d.id = a.device_id
     LEFT JOIN users p ON p.id = (a.data->>'by')::uuid AND p.organization_id = a.organization_id
     WHERE ${where.join(' AND ')}
     ORDER BY a.created_at DESC, a.id DESC LIMIT ${ALERTS_PAGE + 1}`,
    args,
  );
  const page = rows.slice(0, ALERTS_PAGE);
  const children = await tierChildren(q, orgId, [...new Set(page.map((r) => r.child_id))]);
  const shields = new Map<string, ProtectedResource[]>();
  for (const j of new Set([...children.values()].map((c) => c.jurisdiction))) shields.set(j, await protectedFor(q, [j]));
  const items = page.flatMap((r) => {
    const c = children.get(r.child_id);
    return c ? [shapeAlert(r, tierAt(c, now), shields.get(c.jurisdiction) ?? [])] : [];
  });
  return { list: { items, ...(rows.length > ALERTS_PAGE ? { next_before: page[page.length - 1]!.id } : {}) }, children: [...children.keys()] };
}

/** What `tierAt` needs for several children of the current scope, in one query. */
async function tierChildren(q: Queryable, orgId: string, ids: string[]): Promise<Map<string, WithId>> {
  if (!ids.length) return new Map();
  const rows = await many<{ child_id: string; jurisdiction: string; category_tier_from: string; timezone: string }>(
    q,
    `SELECT c.user_id AS child_id, c.jurisdiction, c.category_tier_from::text AS category_tier_from, u.timezone, ${pendingDowngradeSql('c.user_id')} AS pending
     FROM child_profiles c JOIN users u ON u.id = c.user_id WHERE c.organization_id = $1 AND c.user_id = ANY($2::uuid[])`,
    [orgId, ids],
  );
  return new Map(rows.map((r) => [r.child_id, tierChildOf(r)]));
}
