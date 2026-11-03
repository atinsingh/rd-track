import type { Deps, UserActor } from '../../context';
import { one, withTx, type Queryable } from '../../db/pool';
import { alertsWriter } from '../alerts';
import { audit } from '../audit/service';
import { noticeHeldChange } from '../family/downgrade';
import { bumpRevision } from '../family/revision';
import { childForTier, tierAt } from '../visibility';

/**
 * Re-enrolment across families and after a removal (OK-110b; FR-18, FR-78, FR-4, RK-15,
 * ADR-0013; review S2-3), when a parent approves a link request for one of their children:
 *
 * - the computer's active device in **another** family is ended there (signed `ended`, then
 *   401 `device_revoked`) by `rd_computer_rebound`, which also queues that family's
 *   `family.device_reenrolled` job; this family gets its own alert. Each alert's data is
 *   `{device_name}` only, each family's own name for the computer: nothing of the other family;
 * - a computer a removed teen used in the last 90 days (`child_tombstones`) is bound, but a
 *   child it would make detail tier starts in the category tier, held by an open pending change
 *   (OK-142a) of their own birth year: told on their device and applied by OK-142b, 7 days after
 *   the device showed it.
 */
export async function reboundComputer(
  deps: Pick<Deps, 'now'>,
  q: Queryable,
  actor: UserActor,
  link: { id: string; device_name: string },
  childId: string,
  now: Date,
): Promise<void> {
  const r = (await one<{ ended: number; tombstoned: boolean }>(q, 'SELECT ended, tombstoned FROM rd_computer_rebound($1, $2)', [link.id, now.toISOString()]))!;
  if (r.ended > 0) {
    await alertsWriter.write(deps, q, {
      organizationId: actor.organizationId,
      childId,
      kind: 'device_reenrolled',
      data: { device_name: link.device_name },
      dedupeKey: `reenrolled:link:${link.id}`,
      at: now,
    });
  }
  if (r.tombstoned && tierAt(await childForTier(q, childId), now) === 'detail') {
    const birth = (await one<{ birth_year: number }>(q, 'SELECT birth_year FROM child_profiles WHERE user_id = $1', [childId]))!;
    const row = await one<{ id: string }>(
      q,
      `INSERT INTO pending_profile_changes (organization_id, child_id, changes, requested_by, requested_at, reason) VALUES ($1, $2, $3, $4, $5, 'tombstone')
       ON CONFLICT (child_id) WHERE applied_at IS NULL AND cancelled_at IS NULL DO NOTHING RETURNING id`,
      [actor.organizationId, childId, JSON.stringify({ birth_year: birth.birth_year }), actor.userId, now.toISOString()],
    );
    if (row) {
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
  }
}

/**
 * Job `family.device_reenrolled` (queued by `rd_computer_rebound` for the family whose computer
 * moved; runs in that family's scope): its alert, `{device_name}` with its own device's name,
 * and a revision bump so the device's held sync wakes and fetches its signed `ended`.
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
