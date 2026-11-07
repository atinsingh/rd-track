import type { Deps } from '../../context';
import { one } from '../../db/pool';
import { withSystemScope } from '../../db/tenant-scope';
import { metrics } from '../../lib/metrics';

/**
 * The weekly privacy check (OK-152; NFR-2, G-5, FR-5, FR-77; ADR-0006): production is checked
 * every week for anything stored that the rules say must never be, so a mistake is caught even
 * if a test missed it. The system job `privacy.weekly_check` counts across every family, in the
 * system scope (S1-16; reads only, counts only):
 *
 * - **detail rows** (`usage_app_days`, `activity_sites`, `video_views`, a `blocked_attempts`
 *   target) of a category-tier child dated on or after the day they became category tier (their
 *   boundary, or the day a pending downgrade began holding them); a child whose switch was less
 *   than 24 h ago is tolerated (an upload in flight at the switch);
 * - **alert data** naming `app`, `domain`, `minutes` or `browser` for a category-tier child,
 *   written after the switch;
 * - **family notifications** whose title or body is text rather than a catalogue key (OK-107);
 * - **protected rows** for any child (a protected domain or app id in sites, apps or blocks), of
 *   the child's own jurisdiction chain (CR1c-2), as ingestion and the guards protect it.
 *
 * The total is the gauge `privacy_check_violations` (alarmed at Sev-1 above 0); the log line holds
 * the four counts and nothing else.
 */
export interface PrivacyCheckResult {
  violations: number;
  detail_rows: number;
  alert_keys: number;
  notification_text: number;
  protected_rows: number;
}

/** Children in the category tier now, with the instant they switched (in their time zone). */
const CATEGORY_CHILDREN = `
  SELECT c.user_id AS child_id, s.since, s.since_at FROM child_profiles c JOIN users u ON u.id = c.user_id
  CROSS JOIN LATERAL (
    SELECT least(c.category_tier_from, (SELECT (p.requested_at AT TIME ZONE coalesce(u.timezone, 'UTC'))::date FROM pending_profile_changes p
                                         WHERE p.child_id = c.user_id AND p.applied_at IS NULL AND p.cancelled_at IS NULL)) AS since
  ) d
  CROSS JOIN LATERAL (SELECT d.since, (d.since::timestamp AT TIME ZONE coalesce(u.timezone, 'UTC')) AS since_at) s
  WHERE s.since <= ($1::timestamptz AT TIME ZONE coalesce(u.timezone, 'UTC'))::date`;

/**
 * A protected resource **in the child's own jurisdiction chain** (CR1c-2): the predicate of the
 * ingestion filter and of the database guards (039, 045), so a French child who opens a Canadian
 * help line (stored, rightly, for FR) is no violation.
 */
const SHIELD = (child: string) => `JOIN child_profiles cp ON cp.user_id = ${child} WHERE p.jurisdiction IN (SELECT jurisdiction_chain(cp.jurisdiction))`;
const PROTECTED_DOMAIN = (col: string, child: string) =>
  `EXISTS (SELECT 1 FROM protected_resources p ${SHIELD(child)} AND p.domain IS NOT NULL AND (${col} = p.domain OR ${col} LIKE '%.' || p.domain))`;
const PROTECTED_APP = (col: string, child: string) => `EXISTS (SELECT 1 FROM protected_resources p ${SHIELD(child)} AND p.app_id IS NOT NULL AND lower(${col}) = lower(p.app_id))`;
const FAMILY = `(SELECT id FROM organizations WHERE kind = 'family')`;

export async function runPrivacyCheck(deps: Pick<Deps, 'pool' | 'now'>): Promise<PrivacyCheckResult> {
  const now = deps.now().toISOString();
  const n = async (sql: string, args: unknown[] = []) => (await one<{ n: number }>(deps.pool, sql, args))!.n;
  const r = await withSystemScope('privacy.weekly_check', async () => {
    const teen = `WITH teen AS (${CATEGORY_CHILDREN}) `;
    // Tolerated: rows of a child who switched less than 24 h ago.
    const recent = `t.since_at <= $1::timestamptz - interval '24 hours'`;
    const detail = (table: string, extra = '') =>
      n(`${teen}SELECT count(*)::int AS n FROM ${table} x JOIN teen t ON t.child_id = x.child_id WHERE x.local_date >= t.since AND ${recent} ${extra}`, [now]);
    const detail_rows =
      (await detail('usage_app_days')) + (await detail('activity_sites')) + (await detail('video_views')) + (await detail('blocked_attempts', `AND x.target <> '*'`));
    const alert_keys = await n(
      `${teen}SELECT count(*)::int AS n FROM family_alerts a JOIN teen t ON t.child_id = a.child_id
       WHERE a.created_at >= t.since_at AND a.data ?| array['app', 'domain', 'minutes', 'browser']`,
      [now],
    );
    const key = `'^[a-z][a-z0-9_]*(\\.[a-z0-9_]+)*$'`;
    const notification_text = await n(`SELECT count(*)::int AS n FROM notifications WHERE organization_id IN ${FAMILY} AND (title !~ ${key} OR body !~ ${key})`);
    const protected_rows =
      (await n(`SELECT count(*)::int AS n FROM activity_sites a WHERE ${PROTECTED_DOMAIN('a.domain', 'a.child_id')}`)) +
      (await n(`SELECT count(*)::int AS n FROM usage_app_days a WHERE ${PROTECTED_APP('a.app_id', 'a.child_id')}`)) +
      (await n(`SELECT count(*)::int AS n FROM blocked_attempts b WHERE b.kind = 'site' AND ${PROTECTED_DOMAIN('b.target', 'b.child_id')}`)) +
      (await n(`SELECT count(*)::int AS n FROM blocked_attempts b WHERE b.kind = 'app' AND ${PROTECTED_APP('b.target', 'b.child_id')}`));
    return { detail_rows, alert_keys, notification_text, protected_rows };
  });
  const result: PrivacyCheckResult = { violations: r.detail_rows + r.alert_keys + r.notification_text + r.protected_rows, ...r };
  metrics.gauge('privacy_check_violations', result.violations);
  // CCc-10: when it last succeeded (unix s); `ops.gauges` alarms on the age (Sev-1 past 8 days).
  metrics.gauge('privacy_check_last_success_timestamp', deps.now().getTime() / 1000);
  console.log(JSON.stringify({ msg: 'privacy.weekly_check', ...result }));
  return result;
}
