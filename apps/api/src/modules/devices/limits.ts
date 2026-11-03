import { randomUUID } from 'node:crypto';
import { DEVICE_READ_LIMITS } from '@openkin/contracts';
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

/**
 * Takes one token in **one** statement (OK-153, code counsel Batch 2 CCb-12): a new bucket starts
 * full less this call; an existing one refills by the time since it was last taken from (never
 * above `perMinute`) and gives one if it then holds at least one. The upsert's row lock
 * serialises concurrent takes; no row back means empty: 429.
 */
export async function takeDeviceToken(q: Queryable, device: DeviceActor, bucket: DeviceBucket, perMinute: number, now: Date): Promise<void> {
  const refilled = `least($4::float8, b.tokens + greatest(0, extract(epoch FROM ($5::timestamptz - b.updated_at)) / 60) * $4::float8)`;
  const taken = await one<{ tokens: number }>(
    q,
    `INSERT INTO device_rate_buckets AS b (organization_id, device_id, bucket, tokens, updated_at) VALUES ($1, $2, $3, $4::float8 - 1, $5)
     ON CONFLICT (device_id, bucket) DO UPDATE SET tokens = ${refilled} - 1, updated_at = greatest($5::timestamptz, b.updated_at)
     WHERE ${refilled} >= 1
     RETURNING tokens`,
    [device.organizationId, device.deviceId, bucket, perMinute, now.toISOString()],
  );
  if (!taken) throw rateLimited(bucket);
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

/**
 * A read of a device mirror (OK-139; architecture §5.3; S2-14): one token of the shared
 * `request_reads` bucket (30 a minute per credential, then 429), and the read is counted in its
 * minute (`device_read_minutes`). The read that makes the 11th of a minute, after 4 minutes of
 * more than 10 each, has read more than 10 a minute for 5 consecutive minutes: the definer
 * writes one `data_access_log` row (`device_read_rate`) for that window, never two whose windows
 * overlap. In one committed transaction before the read's own work, so a read refused later still
 * costs its token and counts (CR2b-5). Ids and counts only.
 */
export async function spendDeviceRead(deps: Pick<Deps, 'pool' | 'dbNow' | 'config'>, device: DeviceActor): Promise<void> {
  const { sustained_per_minute: perMinute, sustained_minutes: minutes } = DEVICE_READ_LIMITS;
  await withTx(deps.pool, async (q) => {
    const now = await dbNow(deps, q);
    await takeDeviceToken(q, device, 'request_reads', deps.config.deviceRateLimits.requestReadsPerMinute, now);
    const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
    const r = (await one<{ reads: number }>(
      q,
      `INSERT INTO device_read_minutes (organization_id, device_id, minute, reads) VALUES ($1, $2, $3, 1)
       ON CONFLICT (device_id, minute) DO UPDATE SET reads = device_read_minutes.reads + 1 RETURNING reads`,
      [device.organizationId, device.deviceId, minute.toISOString()],
    ))!;
    // Only the last few minutes are ever read; retention removes what a quiet device leaves.
    if (r.reads === 1) await q.query('DELETE FROM device_read_minutes WHERE device_id = $1 AND minute < $2', [device.deviceId, new Date(minute.getTime() - 2 * minutes * 60_000).toISOString()]);
    if (r.reads !== perMinute + 1) return;
    const start = new Date(minute.getTime() - (minutes - 1) * 60_000);
    const before = (await one<{ n: number }>(
      q,
      `SELECT count(*)::int AS n FROM device_read_minutes WHERE device_id = $1 AND minute >= $2 AND minute < $3 AND reads > $4`,
      [device.deviceId, start.toISOString(), minute.toISOString(), perMinute],
    ))!.n;
    if (before === minutes - 1) await q.query('SELECT rd_log_device_read_rate($1, $2)', [device.deviceId, start.toISOString()]);
  });
}
