import { deviceLeavingV1, type DeviceLeavingV1Response } from '@openkin/contracts';
import type { Deps, DeviceActor, UserActor } from '../../context';
import { many, one, withTx, type Queryable } from '../../db/pool';
import { errors } from '../../lib/errors';
import { parse } from '../../lib/validate';
import { alertsWriter } from '../alerts';
import { audit } from '../audit/service';
import { notify } from '../engine/notify';
import { noticeHeldChange } from '../family/downgrade';
import { bumpRevision } from '../family/revision';
import { childForTier, tierAt } from '../visibility';

/**
 * Re-enrolment across families and after a removal (OK-110b; FR-18, FR-78, FR-4, RK-15,
 * ADR-0013; review S2-3), as amended at the Batch 2b gate (CCc-3, CR2c-1, CR2c-6; FR-7: protection
 * lifts only on what a child can't forge). Another family's approval never ends a family's device:
 *
 * - **At B's approval** only the removed-teen tombstone is read (`rd_computer_tombstoned`): a
 *   computer a removed teen used in the last 90 days is bound, but a child it would make detail
 *   tier starts in the category tier, held by a `tombstone` pending change (OK-142a, CCc-2).
 * - **At B's enrolment** (`rd_computer_moved`): A's device on the same computer ends (signed
 *   `ended`, reason `reenrolled`, then 401) only when it said itself, signed with its key, that it
 *   is leaving for this request (`POST /v1/device/leaving`). Otherwise A's device stays active
 *   and protected and the move is **held** in A: A's parents are told (`family.device_move_held`,
 *   no child data, nothing of B), and it ends there when one of them allows its removal (FR-87,
 *   step-up) or removes the child. B is told only of a computer that left by its own proof
 *   (`{device_name}`, B's own name for it): B never learns whether a machine id is enrolled
 *   elsewhere.
 */
export async function holdIfTombstoned(q: Queryable, actor: UserActor, link: { id: string }, childId: string, now: Date): Promise<void> {
  const r = (await one<{ t: boolean }>(q, 'SELECT rd_computer_tombstoned($1, $2) AS t', [link.id, now.toISOString()]))!;
  if (!r.t || tierAt(await childForTier(q, childId), now) !== 'detail') return;
  const birth = (await one<{ birth_year: number }>(q, 'SELECT birth_year FROM child_profiles WHERE user_id = $1', [childId]))!;
  const row = await one<{ id: string }>(
    q,
    `INSERT INTO pending_profile_changes (organization_id, child_id, changes, requested_by, requested_at, reason) VALUES ($1, $2, $3, $4, $5, 'tombstone')
     ON CONFLICT (child_id) WHERE applied_at IS NULL AND cancelled_at IS NULL DO NOTHING RETURNING id`,
    [actor.organizationId, childId, JSON.stringify({ birth_year: birth.birth_year }), actor.userId, now.toISOString()],
  );
  if (!row) return;
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'profile.downgrade_requested',
    targetType: 'user',
    targetId: childId,
    targetUserId: childId,
    metadata: { fields: ['birth_year'], change_id: row.id, reason: 'tombstone' },
  });
  await noticeHeldChange(q, actor.organizationId, row.id);
}

/** At B's enrolment from link request `linkId` (CCc-3): the computer's device in another family ends only on its own proof. */
export async function moveComputer(
  deps: Pick<Deps, 'now'>,
  q: Queryable,
  b: { organizationId: string; childId: string; deviceId: string; linkId: string; deviceName: string },
  now: Date,
): Promise<{ ended: number; held: number }> {
  const r = (await one<{ ended: number; held: number }>(q, 'SELECT ended, held FROM rd_computer_moved($1, $2)', [b.linkId, now.toISOString()]))!;
  if (r.ended > 0) {
    await alertsWriter.write(deps, q, {
      organizationId: b.organizationId,
      childId: b.childId,
      // B's own device id: the alert reads from B's side ("connected", not "left").
      deviceId: b.deviceId,
      kind: 'device_reenrolled',
      data: { device_name: b.deviceName },
      dedupeKey: `reenrolled:link:${b.linkId}`,
      at: now,
    });
  }
  return r;
}

/**
 * `POST /v1/device/leaving` (CCc-3): this family device, signed with its key, says its computer
 * is leaving for another family's link request on this same computer (same fingerprint). Kept on
 * the device row for an hour; nothing ends until that request's enrolment completes. 404 for a
 * request that isn't this computer's, or is this family's own.
 */
export async function recordLeaving(deps: Pick<Deps, 'now'>, q: Queryable, device: DeviceActor, body: unknown): Promise<DeviceLeavingV1Response> {
  const { link_request_id } = parse(deviceLeavingV1, body);
  const link = await one<{ install_fingerprint_hmac: string | null; organization_id: string | null; status: string }>(
    q,
    'SELECT install_fingerprint_hmac, organization_id, status FROM rd_link_request($1)',
    [link_request_id],
  );
  const mine = await one<{ h: string | null }>(q, 'SELECT install_fingerprint_hmac AS h FROM devices WHERE id = $1', [device.deviceId]);
  if (!link || !mine?.h || link.install_fingerprint_hmac !== mine.h || link.organization_id === device.organizationId || link.status === 'denied') {
    throw errors.notFound('Connection request');
  }
  const now = deps.now();
  await q.query('UPDATE devices SET leaving_link_request_id = $2, leaving_at = $3 WHERE id = $1', [device.deviceId, link_request_id, now.toISOString()]);
  await audit(q, {
    organizationId: device.organizationId,
    actor: { kind: 'device', deviceId: device.deviceId, userId: device.userId, organizationId: device.organizationId },
    action: 'device.leaving',
    targetType: 'device',
    targetId: device.deviceId,
    targetUserId: device.userId,
  });
  return { status: 'recorded' };
}

/**
 * Job `family.device_reenrolled` (queued by `rd_computer_moved` for the family whose computer
 * left by its own proof; runs in that family's scope): its alert, `{device_name}` with its own
 * device's name, and a revision bump so the device's held sync wakes and fetches its signed `ended`.
 */
export async function deviceReenrolledJob(deps: Pick<Deps, 'pool' | 'now'>, orgId: string, deviceId: string): Promise<void> {
  await withTx(deps.pool, async (q) => {
    const d = await one<{ name: string; user_id: string }>(q, `SELECT name, user_id FROM devices WHERE organization_id = $1 AND id = $2`, [orgId, deviceId]);
    if (!d || !(await one(q, 'SELECT 1 FROM child_profiles WHERE user_id = $1', [d.user_id]))) return;
    await alertsWriter.write(deps, q, {
      organizationId: orgId,
      childId: d.user_id,
      deviceId,
      kind: 'device_reenrolled',
      data: { device_name: d.name },
      dedupeKey: `reenrolled:device:${deviceId}`,
      at: deps.now(),
    });
    await bumpRevision(q, orgId, 'lifecycle');
  });
}

/**
 * Job `family.device_move_held` (queued by `rd_computer_moved` for the family whose computer was
 * connected elsewhere without its proof; runs in that family's scope): every parent gets a
 * security notice and its email (`device_move_held`: no child name, no device name, nothing of the
 * other family), and the audit row `device.move_held {device_id}`. The device stays active.
 */
export async function deviceMoveHeldJob(deps: Pick<Deps, 'pool' | 'now'>, orgId: string, deviceId: string): Promise<void> {
  await withTx(deps.pool, async (q) => {
    const d = await one<{ user_id: string }>(q, `SELECT user_id FROM devices WHERE organization_id = $1 AND id = $2 AND move_held_at IS NOT NULL AND credential_status = 'active'`, [orgId, deviceId]);
    if (!d) return;
    const parents = await many<{ id: string }>(q, `SELECT id FROM users WHERE organization_id = $1 AND org_role IN ('org_admin', 'super_admin') AND status = 'active'`, [orgId]);
    await notify(q, orgId, parents.map((p) => p.id), {
      kind: 'device.move_held',
      category: 'security',
      title: 'device.move_held',
      body: 'device.move_held',
      emailTemplate: 'device_move_held',
      ref: { type: 'device', id: deviceId },
    });
    await audit(q, { organizationId: orgId, actor: { kind: 'system' }, action: 'device.move_held', targetType: 'device', targetId: deviceId, targetUserId: d.user_id, metadata: { device_id: deviceId } });
  });
}
