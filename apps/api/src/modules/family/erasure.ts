import type { Deps, UserActor } from '../../context';
import { many, one, type Queryable } from '../../db/pool';
import { KEEP_LIST, LEGACY_TABLES } from '../../db/family-table-lint';
import { erasePerson } from '../lifecycle/person';

/**
 * The family erasure branch (OK-144a; FR-14, NFR-3, ADR-0013; recheck RC-7): what `eraseChild`
 * deletes for a removed child, in one transaction, and what it must not.
 *
 * Every table with a `child_id` (or `child_user_id`) column is either here, on the keep-list
 * (OK-161: legal records that outlive the child, pseudonymous, deleted at account + 3 years), or
 * an exempt global table. Every table with a `device_id` column is here, on the keep-list, or a
 * pre-E1 Track table (whose rows the Track person erasure handles). CI fails otherwise
 * (`unregisteredErasureTables`, OK-144a AC5): a new child table can't be forgotten.
 */

/** Family tables with a child column → the column. Most also cascade from `child_profiles`; the delete is explicit anyway. */
export const CHILD_ERASURE_TABLES: Readonly<Record<string, 'child_id' | 'child_user_id'>> = {
  screen_time_days: 'child_id',
  usage_category_days: 'child_id',
  usage_app_days: 'child_id',
  activity_sites: 'child_id',
  video_views: 'child_id',
  blocked_attempts: 'child_id',
  daily_bonuses: 'child_id',
  rule_grants: 'child_id',
  time_requests: 'child_id',
  family_alerts: 'child_id',
  rules_limit_history: 'child_id',
  view_log: 'child_id',
  pending_profile_changes: 'child_id',
  family_rules: 'child_user_id',
};

/**
 * Family tables keyed by a device of the child: removed for the child's devices. The `devices`
 * rows themselves stay (renamed "Erased device", revoked) so that each can still fetch its
 * signed `ended` for 7 days (arch §6.6). After those 7 days retention scrubs them (CR2c-4,
 * `DEVICE_SCRUB_DAYS`): no fingerprint HMAC, no device public key, no leaving proof. The rows
 * themselves stay until `devices` can be deleted without its Track cascade (OK-404).
 */
export const DEVICE_ERASURE_TABLES: readonly string[] = ['policy_receipts', 'device_removal_events', 'device_removal_approvals', 'device_rate_buckets', 'device_leases', 'device_read_minutes'];

/** Tables with a child column that erasure leaves, and why (beyond the keep-list). */
export const ERASURE_EXEMPT: Readonly<Record<string, string>> = {
  // RC-11: who at Openkin read a family's data; global, rd_platform/rd_system only, 2 years.
  data_access_log: 'operator access record (NFR-26, RC-11): kept 2 years, ids only',
  // ADR-0019: Track's monitoring agreements. Business devices only (the gate never runs for a family
  // device); append-only and kept with the organization, like audit_logs.
  consent_records: 'Track monitoring agreement records: business devices only, kept with the organization',
};

/** Every table the registry misses, one message each (the CI check, OK-144a AC5). */
export async function unregisteredErasureTables(q: Queryable): Promise<string[]> {
  const rows = await many<{ table_name: string; column_name: string }>(
    q,
    `SELECT c.table_name, c.column_name FROM information_schema.columns c
     JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.column_name IN ('child_id', 'child_user_id', 'device_id')
     ORDER BY 1, 2`,
  );
  const keep = new Set(KEEP_LIST);
  const problems: string[] = [];
  for (const r of rows) {
    const t = r.table_name;
    if (keep.has(t) || t in ERASURE_EXEMPT) continue;
    if (r.column_name === 'device_id') {
      if (!DEVICE_ERASURE_TABLES.includes(t) && !(t in CHILD_ERASURE_TABLES) && !(t in LEGACY_TABLES)) {
        problems.push(`${t}: a table with device_id is in neither the erasure list nor the keep-list`);
      }
    } else if (CHILD_ERASURE_TABLES[t] !== r.column_name) {
      problems.push(`${t}: a table with ${r.column_name} is in neither the erasure list nor the keep-list`);
    }
  }
  return problems;
}

/**
 * Erases a removed child (OK-144a AC1), inside the caller's transaction and family scope, after
 * the caller wrote `child.removed` and ended the devices (`endAccess` → `endFamilyDevices`):
 *
 * 1. the `erasure_ledger` row (ids only, with a certificate id; replayed after any restore) and,
 *    for a teen, a `child_tombstones` row per computer fingerprint (OK-110b reads it for 90 days),
 *    through the one definer function that may write those global tables;
 * 2. the child's rows in every registered table, the device rows, the parents' notifications
 *    that point at the child, at a deleted request or at a deleted alert;
 * 3. the Track person erasure (sessions, sign-in material, name and address replaced);
 * 4. the child profile.
 *
 * Keep-list rows have no foreign key to the child or the devices, so nothing cascades into them.
 * Returns the certificate id; issuing and emailing the certificate is OK-319.
 */
export async function eraseChild(deps: Deps, q: Queryable, actor: UserActor, childId: string, teen: boolean): Promise<{ certificateId: string }> {
  const ledger = await one<{ certificate_id: string }>(q, `SELECT rd_record_child_erasure($1, $2, $3) AS certificate_id`, [childId, teen, deps.now().toISOString()]);
  const devices = (await many<{ id: string }>(q, `SELECT id FROM devices WHERE organization_id = $1 AND user_id = $2`, [actor.organizationId, childId])).map((d) => d.id);
  const requests = (await many<{ id: string }>(q, `SELECT id FROM time_requests WHERE organization_id = $1 AND child_id = $2`, [actor.organizationId, childId])).map((r) => r.id);
  // OK-134: the bell's notices about the child's alerts, too.
  const alerts = (await many<{ id: string }>(q, `SELECT id FROM family_alerts WHERE organization_id = $1 AND child_id = $2`, [actor.organizationId, childId])).map((r) => r.id);
  await q.query(
    `DELETE FROM notifications WHERE organization_id = $1 AND (ref_id = ANY($2::uuid[]) OR link = '/family/children/' || $3)`,
    [actor.organizationId, [childId, ...devices, ...requests, ...alerts], childId],
  );
  for (const t of DEVICE_ERASURE_TABLES) await q.query(`DELETE FROM ${t} WHERE organization_id = $1 AND device_id = ANY($2::uuid[])`, [actor.organizationId, devices]);
  for (const [t, col] of Object.entries(CHILD_ERASURE_TABLES)) await q.query(`DELETE FROM ${t} WHERE organization_id = $1 AND ${col} = $2`, [actor.organizationId, childId]);
  const req = await one<{ id: string }>(
    q,
    `INSERT INTO erasure_requests (organization_id, user_id, reason, status, decided_by, decided_at) VALUES ($1, $2, $3, 'approved', $4, $5) RETURNING id`,
    [actor.organizationId, childId, 'Child removed from the family', actor.userId, deps.now().toISOString()],
  );
  // The confirmation email it returns is for the child's reserved address: never sent.
  await erasePerson(deps, q, req!.id);
  // Unlike an employee's hours, a child's sessions are nobody's record: they go too.
  await q.query('DELETE FROM work_sessions WHERE user_id = $1', [childId]);
  await q.query('DELETE FROM child_profiles WHERE organization_id = $1 AND user_id = $2', [actor.organizationId, childId]);
  return { certificateId: ledger!.certificate_id };
}
