import type { LifecycleAckV1, LifecycleAckV1Response } from '@openkin/contracts';
import type { DeviceActor, Deps } from '../../context';
import { one, type Queryable } from '../../db/pool';
import { AppError } from '../../lib/errors';
import { audit } from '../audit/service';

/**
 * `POST /v1/device/lifecycle-ack` (OK-144a AC3, architecture §6.6; the OK-111 revocation table):
 * a device whose credential ended confirms it verified the signed state it was given (`ended`,
 * or `released` after a misuse suspension). From then on its credential gets no more lifecycle
 * delivery: every call, `family-rules` included, answers 401 `device_revoked`. A device whose
 * state is not the one it names (an active device, a `paused` one) is refused with 409 and
 * nothing changes. The route is served only through lifecycle delivery (7 days after the state
 * was issued) and is [VPC: rule delivery].
 */
export async function acknowledgeLifecycle(deps: Deps, q: Queryable, device: DeviceActor, body: LifecycleAckV1, requestId?: string): Promise<LifecycleAckV1Response> {
  const d = await one<{ lifecycle_state: string }>(
    q,
    `SELECT lifecycle_state FROM devices WHERE id = $1 AND organization_id = $2 AND lifecycle_acked_at IS NULL FOR UPDATE`,
    [device.deviceId, device.organizationId],
  );
  if (!d || d.lifecycle_state !== body.state) {
    throw new AppError(409, 'lifecycle_state_mismatch', 'This device has no such state to acknowledge.');
  }
  await q.query(`UPDATE devices SET lifecycle_acked_at = $2, credential_status = 'revoked', revoked_at = coalesce(revoked_at, $2) WHERE id = $1`, [
    device.deviceId,
    deps.now().toISOString(),
  ]);
  await audit(q, {
    organizationId: device.organizationId,
    actor: device,
    action: 'device.lifecycle_acked',
    targetType: 'device',
    targetId: device.deviceId,
    targetUserId: device.userId,
    requestId,
    metadata: { state: body.state, ...(body.revision !== undefined ? { revision: body.revision } : {}) },
  });
  return { acknowledged: true, state: body.state };
}
