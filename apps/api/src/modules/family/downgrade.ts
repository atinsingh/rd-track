import { RULES_NOTICE_KEYS, RULES_NOTICE_TOMBSTONE_KEY, acknowledgementV1, type AcknowledgementV1Response, type PendingChangeField, type RulesNotice } from '@openkin/contracts';
import type { Deps, DeviceActor } from '../../context';
import { many, one, withTx, type Queryable } from '../../db/pool';
import { errors } from '../../lib/errors';
import { parse } from '../../lib/validate';
import { forEachOrganization } from '../../jobs/system-jobs';
import { audit } from '../audit/service';
import { bumpRevision } from './revision';

/**
 * Downgrade protection after the hold (OK-142b; FR-4, NFR-9, E14, ADR-0006, ADR-0008; OK-142a
 * holds the change in `pending_profile_changes`).
 *
 * 1. **Notice.** A held change moves the family revision and records it (`notice_revision`); the
 *    teen's signed rules carry `notice: {kind: 'downgrade', version: notice_revision, change_id}`.
 * 2. **Delivery** means the notice was **shown** (Batch 2b gate, CCc-1; PRD Q-18 as amended):
 *    the first heartbeat at or past `notice_revision` from one of the teen's devices that
 *    declares `capabilities: ['downgrade_notice']`, or the teen's acknowledgement, sets
 *    `delivered_at`, once, and `effective_at = delivered_at + 7 days` (OK-143). A device that only
 *    applied the document (today's desktop agent) delivers nothing: the change stays pending.
 *    Never delivered, never applied.
 * 3. **Acknowledgement.** `POST /v1/device/acknowledgements {kind: 'downgrade', version}` records
 *    a `child_acknowledgements` row (keep-list, OK-161) and `acknowledged_at`, once. It delivers
 *    an undelivered notice (the teen read it on screen); it never shortens the 7 days.
 * 4. **Apply.** The `profile.apply_pending` system job applies each effective change once, in its
 *    family's scope: the profile's tier fields (the boundary trigger allows the later boundary for
 *    that change only, 101), the revision, `profile.downgrade_applied` (field names only), and the
 *    signed `notice: {kind: 'downgrade_applied', change_id, applied_at}` (S2-23).
 */

/** The delay between delivery and the change (FR-4, E14). */
export const DOWNGRADE_DELAY_MS = 7 * 86_400_000;
/** A notice about a closed change is signed this long (a signed document's life, 8 days). */
const CLOSED_NOTICE_MS = 8 * 86_400_000;

/** Records the revision that carries a held change to the teen's devices (OK-142b AC1). */
export async function noticeHeldChange(q: Queryable, orgId: string, changeId: string): Promise<number> {
  const revision = await bumpRevision(q, orgId, 'child');
  await q.query('UPDATE pending_profile_changes SET notice_revision = $2 WHERE id = $1', [changeId, revision]);
  return revision;
}

/**
 * The notice the child's next signed rules carry: the open change (with its version), or the
 * latest change withdrawn or applied within a signed document's life.
 */
export async function rulesNoticeFor(q: Queryable, childId: string, now: Date): Promise<RulesNotice | null> {
  const last = await one<{ id: string; notice_revision: number | null; cancelled_at: Date | null; applied_at: Date | null; reason: 'parent_edit' | 'tombstone' }>(
    q,
    `SELECT id, notice_revision, cancelled_at, applied_at, reason FROM pending_profile_changes WHERE child_id = $1
     ORDER BY coalesce(applied_at, cancelled_at, requested_at) DESC, requested_at DESC, id DESC LIMIT 1`,
    [childId],
  );
  if (!last) return null;
  // OK-143: each notice names its catalogue key; the applied one's date is `applied_at`.
  if (!last.cancelled_at && !last.applied_at) {
    // CCc-2: a tombstone hold is not a parent's edit, and its words say so.
    const key = last.reason === 'tombstone' ? RULES_NOTICE_TOMBSTONE_KEY : RULES_NOTICE_KEYS.downgrade;
    return last.notice_revision ? { kind: 'downgrade', version: last.notice_revision, change_id: last.id, message_key: key } : null;
  }
  // CCc-2: `downgrade_cancelled` says a parent withdrew a change that would have made the settings
  // less private; a tombstone hold superseded by an applied edit is no such thing.
  if (last.cancelled_at && last.reason === 'tombstone') return null;
  const closed = new Date((last.applied_at ?? last.cancelled_at)!);
  if (now.getTime() - closed.getTime() > CLOSED_NOTICE_MS) return null;
  return last.applied_at
    ? { kind: 'downgrade_applied', change_id: last.id, applied_at: closed.toISOString(), message_key: RULES_NOTICE_KEYS.downgrade_applied }
    : { kind: 'downgrade_cancelled', change_id: last.id, message_key: RULES_NOTICE_KEYS.downgrade_cancelled };
}

/**
 * The open notice of the device's child is shown (AC2, CCc-1), once: a heartbeat at `revision`
 * from a device with the `downgrade_notice` capability (the caller checks it), or an
 * acknowledgement (`revision` = the notice's own).
 */
export async function deliverDowngradeNotice(q: Queryable, device: DeviceActor, appliedRevision: number, now: Date): Promise<void> {
  await q.query(
    `UPDATE pending_profile_changes SET delivered_at = $3, effective_at = $4
     WHERE organization_id = $1 AND child_id = $2 AND applied_at IS NULL AND cancelled_at IS NULL AND delivered_at IS NULL
       AND notice_revision IS NOT NULL AND notice_revision <= $5`,
    [device.organizationId, device.userId, now.toISOString(), new Date(now.getTime() + DOWNGRADE_DELAY_MS).toISOString(), appliedRevision],
  );
}

/** `POST /v1/device/acknowledgements` (AC1): the credential's child read the open notice of `version`. 404 for any other. */
export async function acknowledgeNotice(deps: Pick<Deps, 'now'>, q: Queryable, device: DeviceActor, body: unknown): Promise<AcknowledgementV1Response> {
  const { kind, version } = parse(acknowledgementV1, body);
  const now = deps.now();
  const open = await one<{ id: string; acknowledged_at: Date | null }>(
    q,
    `SELECT id, acknowledged_at FROM pending_profile_changes
     WHERE organization_id = $1 AND child_id = $2 AND applied_at IS NULL AND cancelled_at IS NULL AND notice_revision = $3 FOR UPDATE`,
    [device.organizationId, device.userId, version],
  );
  if (!open) throw errors.notFound('Notice');
  if (open.acknowledged_at) return { kind, version, acknowledged_at: new Date(open.acknowledged_at).toISOString() };
  await q.query(
    `INSERT INTO child_acknowledgements (organization_id, child_id, device_id, kind, version, acknowledged_at) VALUES ($1, $2, $3, $4, $5, $6)`,
    [device.organizationId, device.userId, device.deviceId, kind, String(version), now.toISOString()],
  );
  await q.query('UPDATE pending_profile_changes SET acknowledged_at = $2 WHERE id = $1', [open.id, now.toISOString()]);
  // CCc-1: read on screen means shown. A notice no capable device delivered is delivered now.
  await deliverDowngradeNotice(q, device, version, now);
  return { kind, version, acknowledged_at: now.toISOString() };
}

/**
 * System job `profile.apply_pending` (every 5 minutes): applies each effective change of each
 * family once (the row is locked and stamped `applied_at` first; a second run finds nothing).
 * Returns the number of changes applied.
 */
export async function runApplyPending(deps: Pick<Deps, 'pool' | 'now'>): Promise<number> {
  const now = deps.now().toISOString();
  const due = `SELECT organization_id FROM pending_profile_changes WHERE applied_at IS NULL AND cancelled_at IS NULL AND effective_at <= $1::timestamptz`;
  let applied = 0;
  await forEachOrganization(deps.pool, 'profile.apply_pending', `SELECT DISTINCT organization_id FROM (${due}) d`, [now], (orgId) =>
    withTx(deps.pool, async (tx) => {
      const changes = await many<{ id: string; child_id: string; changes: Partial<Record<PendingChangeField, number | string>>; acknowledged_at: Date | null }>(
        tx,
        `SELECT id, child_id, changes, acknowledged_at FROM pending_profile_changes
         WHERE organization_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL AND effective_at <= $2 FOR UPDATE SKIP LOCKED`,
        [orgId, now],
      );
      for (const c of changes) {
        await tx.query('UPDATE pending_profile_changes SET applied_at = $2 WHERE id = $1', [c.id, now]);
        // The one override of the monotonic boundary (101): this change, this transaction.
        await tx.query(`SELECT set_config('rd.downgrade_apply', $1, true)`, [c.id]);
        await tx.query(
          `UPDATE child_profiles SET birth_year = coalesce(($2::jsonb->>'birth_year')::int, birth_year),
             birth_month = coalesce(($2::jsonb->>'birth_month')::int, birth_month),
             jurisdiction = coalesce($2::jsonb->>'jurisdiction', jurisdiction)
           WHERE organization_id = $3 AND user_id = $1`,
          [c.child_id, JSON.stringify(c.changes), orgId],
        );
        await tx.query(`SELECT set_config('rd.downgrade_apply', '', true)`);
        await audit(tx, {
          organizationId: orgId,
          actor: { kind: 'system' },
          action: 'profile.downgrade_applied',
          targetType: 'user',
          targetId: c.child_id,
          targetUserId: c.child_id,
          // Field names only (NFR-9), and whether the teen said they had read it (OK-143).
          metadata: { change_id: c.id, fields: Object.keys(c.changes).sort(), acknowledged: c.acknowledged_at !== null },
        });
        applied++;
      }
      if (changes.length) await bumpRevision(tx, orgId, 'child');
    }),
  );
  return applied;
}
