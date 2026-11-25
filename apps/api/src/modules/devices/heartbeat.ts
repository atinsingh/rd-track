import { CLOCK_SKEW_STORED_MAX_S, HEARTBEAT_V1_MINOR, heartbeatV1, isMinClientVersionMet, type ExtensionStatesV1, type HeartbeatV1, type HeartbeatV1Response } from '@openkin/contracts';
import type { Config } from '../../config';
import type { Deps, DeviceActor } from '../../context';
import { one, type Queryable } from '../../db/pool';
import { AppError } from '../../lib/errors';
import { metrics } from '../../lib/metrics';
import { parse } from '../../lib/validate';
import { alertsWriter } from '../alerts';
import { dbNow } from '../family/clock';
import { deliverDowngradeNotice } from '../family/downgrade';
import { childForTier, usedElsewhereOf } from '../visibility';
import { currentListVersions } from '../lists';
import { takeDeviceToken } from './limits';

/**
 * `heartbeat.v1` from a family device (OK-156; architecture §5.3, §6.7; FR-29, FR-57, FR-82,
 * RC14-3). The device row records what the device reports — when it was last seen (server
 * time), the rules it applied and its floor, its OS account type, its extension state per
 * browser, whether it is going offline, and its removal protection — and the receipt of the
 * applied revision. Nothing it reports is child activity; no body is ever logged.
 */

/** The body: `heartbeat.v1`, strict within the minor this server reads (400 otherwise). */
export function parseHeartbeatV1(input: unknown): HeartbeatV1 {
  const minor = (input as { minor?: unknown } | null)?.minor;
  if (typeof minor === 'number' && Number.isInteger(minor) && minor > HEARTBEAT_V1_MINOR) {
    throw new AppError(400, 'unsupported_minor', `This server reads heartbeat.v1 up to minor ${HEARTBEAT_V1_MINOR}.`, { max_minor: HEARTBEAT_V1_MINOR });
  }
  return parse(heartbeatV1, input);
}

/** The extension state as stored and compared: `{state, alive}` per browser seen, in a fixed order. */
function canonical(s: ExtensionStatesV1): ExtensionStatesV1 {
  const out: ExtensionStatesV1 = {};
  for (const b of ['chrome', 'edge'] as const) {
    const e = s[b];
    if (e) out[b] = { state: e.state, alive: e.alive };
  }
  return out;
}
// jsonb doesn't keep key order, so both sides are rebuilt in one order before comparing.
const same = (a: ExtensionStatesV1 | null, b: ExtensionStatesV1) => a !== null && JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** What a heartbeat stores that makes the next one a state change when it differs (D4). */
interface Stored {
  extension_state: ExtensionStatesV1 | null;
  applied_policy_revision: number | null;
  protection_state: string | null;
  protection_reason: string | null;
  account_type: string | null;
}

/** Whether this heartbeat reports a state other than the stored one (D4). Protection left out is no change (CC-2). */
function stateChanged(before: Stored, input: HeartbeatV1, extension: ExtensionStatesV1): boolean {
  return (
    before.applied_policy_revision !== input.applied_policy_revision ||
    before.account_type !== input.account_type ||
    !same(before.extension_state, extension) ||
    (input.protection !== undefined && (before.protection_state !== input.protection.state || (before.protection_reason ?? null) !== (input.protection.reason ?? null)))
  );
}

/**
 * OK-153 (code counsel Batch 2 CCb-12): an unchanged heartbeat rewrites the device's row at most
 * this often. Online is a heartbeat within 10 minutes (OK-145 AC3) and silence 30 (FR-38 (a)), so
 * `last_seen_at` up to 5 minutes old changes neither; a state change is written at once.
 */
export const LAST_SEEN_WRITE_MS = 5 * 60_000;

/** The desktop platforms whose `on` needs `FAMILY_PROTECTION_MIN_VERSIONS` (CCb-1). */
const DESKTOP = new Set(['windows', 'macos', 'linux']);

/**
 * The protection report as stored (code counsel Batch 2, CCb-1): an `on` from a desktop agent
 * below its platform's `FAMILY_PROTECTION_MIN_VERSIONS` — or with none configured yet — becomes
 * `unsupported` (`agent_version`). Nothing below that version holds protection on a computer,
 * so the parent's effective state must not read "Protected".
 */
export function storedProtection(os: string, clientVersion: string, reported: HeartbeatV1['protection'], mins: Config['familyProtectionMinVersions']): HeartbeatV1['protection'] {
  if (reported?.state !== 'on' || !DESKTOP.has(os)) return reported;
  const min = mins[os as 'windows' | 'macos' | 'linux'];
  return min !== undefined && isMinClientVersionMet(clientVersion, min) ? reported : { state: 'unsupported', reason: 'agent_version' };
}

export async function familyHeartbeat(deps: Deps, q: Queryable, device: DeviceActor, heartbeat: HeartbeatV1): Promise<HeartbeatV1Response> {
  // Server time: the database clock (CC-1), the same clock that stamps the rules save.
  const now = await dbNow(deps, q);
  const before = (await one<Stored & { os: string; last_seen_at: Date | null; agent_version: string; revision_floor: number | null; going_offline_at: Date | null; clock_skew_s: number | null }>(
    q,
    `SELECT os, extension_state, applied_policy_revision, protection_state, protection_reason, account_type,
            last_seen_at, agent_version, revision_floor, going_offline_at, clock_skew_s
     FROM devices WHERE id = $1 FOR UPDATE`,
    [device.deviceId],
  ))!;
  // CCb-1: the report as stored, also what the D4 state-change comparison sees.
  const input: HeartbeatV1 = { ...heartbeat, protection: storedProtection(before.os, heartbeat.client_version, heartbeat.protection, deps.config.familyProtectionMinVersions) };
  const extension = canonical(input.extension_state);
  // AC3/AC6: 2 interval heartbeats per minute per credential, in the shared bucket; a state
  // change is reported at once (FR-57), within its own, larger bucket. D4 (CR2b-5): the server
  // decides what a state change is (the applied revision, protection, extension state or account
  // type differs from the last stored heartbeat), whatever `trigger` says.
  const limits = deps.config.deviceRateLimits;
  const changed = stateChanged(before, input, extension);
  if (changed) await takeDeviceToken(q, device, 'heartbeat_state_change', limits.stateChangeHeartbeatsPerMinute, now);
  else await takeDeviceToken(q, device, 'heartbeat', limits.heartbeatPerMinute, now);
  const skewS = Math.max(-CLOCK_SKEW_STORED_MAX_S, Math.min(CLOCK_SKEW_STORED_MAX_S, input.clock_skew_s ?? 0));
  // CCb-11 (OK-151): the fleet's clock skew distribution (the size only; 0 when none reported).
  metrics.observe('clock_skew_seconds', Math.abs(skewS));
  // CCb-12: the row is rewritten when anything it holds would change, or every 5 minutes.
  const storedSkew = input.clock_skew_s === undefined ? null : Math.round(skewS);
  const rewrite =
    changed ||
    input.going_offline ||
    before.going_offline_at !== null ||
    before.agent_version !== input.client_version ||
    (before.revision_floor ?? null) !== (input.revision_floor ?? null) ||
    (before.clock_skew_s ?? null) !== storedSkew ||
    !before.last_seen_at ||
    now.getTime() - new Date(before.last_seen_at).getTime() >= LAST_SEEN_WRITE_MS;
  if (rewrite) await q.query(
    `UPDATE devices SET last_seen_at = $2, agent_version = $3, applied_policy_revision = $4, revision_floor = $5,
       account_type = $6, extension_state = $7, going_offline_at = CASE WHEN $8::boolean THEN $2::timestamptz END,
       protection_state = CASE WHEN $9::text IS NULL THEN protection_state ELSE $9::text END,
       protection_reason = CASE WHEN $9::text IS NULL THEN protection_reason ELSE $10::text END,
       clock_offset_ms = $11::int, clock_skew_detected = ($11::int <> 0), clock_skew_s = $12::int
     WHERE id = $1`,
    [
      device.deviceId,
      now.toISOString(),
      input.client_version,
      input.applied_policy_revision,
      input.revision_floor,
      input.account_type,
      JSON.stringify(extension),
      input.going_offline,
      // Removal protection as the device holds it (RC14-3, CC-2), capped by CCb-1.
      input.protection?.state ?? null,
      input.protection?.reason ?? null,
      // The agent reports a skew only when it is over 5 minutes (OK-115b): absent means none.
      Math.max(-2_147_483_647, Math.min(2_147_483_647, Math.round(skewS * 1000))),
      // D4: any finite skew is accepted and stored clamped to ±365 days.
      input.clock_skew_s === undefined ? null : Math.round(skewS),
    ],
  );

  if (input.applied_policy_revision !== null) {
    await q.query(
      `INSERT INTO policy_receipts (device_id, organization_id, revision, applied_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [device.deviceId, device.organizationId, input.applied_policy_revision, now.toISOString()],
    );
    await observePropagation(q, device.organizationId, input.applied_policy_revision, now);
    // OK-142b AC2 as amended by CCc-1: the first heartbeat at the notice's revision from a
    // device that says it shows the notice delivers it. Applying the document is not showing it.
    if (input.capabilities?.includes('downgrade_notice')) await deliverDowngradeNotice(q, device, input.applied_policy_revision, now);
  }
  if (input.resolver_errors) metrics.inc('resolver_errors_total', { endpoint: 'family-default' }, input.resolver_errors);

  // OK-133 AC5: a heartbeat closes the device's open silence ("Back online at <time>").
  await alertsWriter.deviceSeen(q, { organizationId: device.organizationId, childId: device.userId, deviceId: device.deviceId, at: now });
  // AC5: the alerts writer decides what a change means (OK-133: case (b) `extension_off`).
  if (!same(before.extension_state, extension)) {
    await alertsWriter.extensionStateChanged(deps, q, {
      organizationId: device.organizationId,
      childId: device.userId,
      deviceId: device.deviceId,
      before: before.extension_state,
      after: extension,
      at: now,
    });
  }

  const org = (await one<{ policy_revision: number; category_map_version: number }>(
    q,
    `SELECT policy_revision, (SELECT coalesce(max(version), 0)::int FROM category_map) AS category_map_version FROM organizations WHERE id = $1`,
    [device.organizationId],
  ))!;
  const child = (await one(q, 'SELECT 1 FROM child_profiles WHERE user_id = $1', [device.userId])) ? await childForTier(q, device.userId) : null;
  return {
    policy_revision: org.policy_revision,
    server_time: now.toISOString(),
    min_client_version: deps.config.familyMinClientVersions[before.os] ?? '0.0.0',
    category_map_version: org.category_map_version,
    // OK-1001 (review): the current list versions, so a new version reaches a device whose rules
    // didn't change; one behind fetches the list (OK-208).
    signed_lists: await currentListVersions(q),
    // CCb-6 (OK-139): today's minutes on the child's other devices (a child's device only).
    ...(child ? { used_elsewhere: await usedElsewhereOf(q, child, device.deviceId, now) } : {}),
  };
}

/**
 * AC2: the first heartbeat of any of the family's devices that has applied the last rules
 * save (or a later revision) observes `rules_propagation_seconds` once for that save. One
 * conditional UPDATE, so two devices (or two API tasks) can't both observe it.
 */
async function observePropagation(q: Queryable, organizationId: string, applied: number, now: Date): Promise<void> {
  const r = await one<{ saved_at: string }>(
    q,
    `UPDATE policy_revision_saves SET observed_at = $3 WHERE organization_id = $1 AND observed_at IS NULL AND revision <= $2 RETURNING saved_at`,
    [organizationId, applied, now.toISOString()],
  );
  if (r) metrics.observe('rules_propagation_seconds', Math.max(0, (now.getTime() - Date.parse(r.saved_at)) / 1000));
}
