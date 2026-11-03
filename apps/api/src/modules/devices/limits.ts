import { randomUUID } from 'node:crypto';
import type { Deps, DeviceActor } from '../../context';
import { one, withTx, type Queryable } from '../../db/pool';
import { dbNow } from '../family/clock';
import { AppError } from '../../lib/errors';
import { metrics } from '../../lib/metrics';

/**
 * Per-credential limits of the family device routes (architecture §5.3; OK-156 AC6, carried
 * from OK-113 AC6 / CR1-17): one token bucket per device and limit **in Postgres**, so every
 * API task shares it (no per-process state). A bucket holds `perMinute` tokens and refills at
 * `perMinute` per minute; a call takes one, or is refused with 429 `rate_limited`. The row
 * lock of the bucket serialises concurrent calls across tasks.
 *
 * `takeDeviceToken` runs in the caller's transaction: if the call fails afterwards, the token is
 * given back with the rollback (the heartbeat). `spendDeviceToken` commits the take on its own
 * first, so a call refused later still costs its token (asks, reads, usage: CR2b-5).
 */
export type DeviceBucket = 'heartbeat' | 'heartbeat_state_change' | 'usage' | 'requests' | 'request_reads';

export function rateLimited(route: string): AppError {
  metrics.inc('device_rate_limited_total', { route });
  return new AppError(429, 'rate_limited', 'Too many requests from this device. Try again in a minute.');
}

export async function takeDeviceToken(q: Queryable, device: DeviceActor, bucket: DeviceBucket, perMinute: number, now: Date): Promise<void> {
  await q.query(
    `INSERT INTO device_rate_buckets (organization_id, device_id, bucket, tokens, updated_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (device_id, bucket) DO NOTHING`,
    [device.organizationId, device.deviceId, bucket, perMinute, now.toISOString()],
  );
  const b = (await one<{ tokens: number; updated_at: string }>(
    q,
    'SELECT tokens, updated_at FROM device_rate_buckets WHERE device_id = $1 AND bucket = $2 FOR UPDATE',
    [device.deviceId, bucket],
  ))!;
  const elapsedMs = Math.max(0, now.getTime() - Date.parse(b.updated_at));
  const tokens = Math.min(perMinute, b.tokens + (elapsedMs / 60_000) * perMinute);
  if (tokens < 1) throw rateLimited(bucket);
  await q.query('UPDATE device_rate_buckets SET tokens = $3, updated_at = $4 WHERE device_id = $1 AND bucket = $2', [
    device.deviceId,
    bucket,
    tokens - 1,
    new Date(Math.max(now.getTime(), Date.parse(b.updated_at))).toISOString(),
  ]);
}

/** Takes a token in its own committed transaction, before the call's work (CR2b-5). */
export async function spendDeviceToken(deps: Pick<Deps, 'pool' | 'dbNow'>, device: DeviceActor, bucket: DeviceBucket, perMinute: number): Promise<void> {
  await withTx(deps.pool, async (q) => takeDeviceToken(q, device, bucket, perMinute, await dbNow(deps, q)));
}

/**
 * A lease held by one call at a time per device (the one concurrent `sync`), in Postgres. An
 * expired lease (an API task that died mid-hold) is taken over. Returns a release function,
 * or throws 429 `rate_limited` while another call holds it.
 */
export async function acquireDeviceLease(q: Queryable, device: DeviceActor, name: 'sync', now: Date, ttlMs: number): Promise<() => Promise<void>> {
  const holder = randomUUID();
  const r = await q.query(
    `INSERT INTO device_leases (organization_id, device_id, name, holder, held_until) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (device_id, name) DO UPDATE SET holder = EXCLUDED.holder, held_until = EXCLUDED.held_until
     WHERE device_leases.held_until <= $6
     RETURNING holder`,
    [device.organizationId, device.deviceId, name, holder, new Date(now.getTime() + ttlMs).toISOString(), now.toISOString()],
  );
  if (!r.rowCount) throw rateLimited(name);
  return async () => {
    await q.query('DELETE FROM device_leases WHERE device_id = $1 AND name = $2 AND holder = $3', [device.deviceId, name, holder]);
  };
}
