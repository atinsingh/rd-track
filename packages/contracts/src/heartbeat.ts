import { z } from 'zod';
import { usedElsewhere } from './device-mirrors';
import { deviceProtectionReport } from './removal-protection';

/**
 * `heartbeat.v1` (OK-156; architecture §5.3, §6.7; FR-29, FR-57, FR-82; RC14-3): what a family
 * device sends to `POST /v1/device/heartbeat` every 60 s, and at once on any state change.
 * A business (Track) device keeps its own `heartbeatRequest` (agent-api.ts) on the same route.
 *
 * Versioning as `usage.v1` (family-device.ts, counsel F6): strict within the minor this server
 * reads (`HEARTBEAT_V1_MINOR`, also in the signed `accepts`); a higher minor is 400
 * `unsupported_minor`. Shared fixture: `agent/crates/rd-agent-core/tests/fixtures/heartbeat.v1.json`.
 */

/**
 * The minor of `heartbeat.v1` this server reads. Minor 1 (Batch 2b gate, CCc-1): `capabilities`.
 */
export const HEARTBEAT_V1_MINOR = 1;

/**
 * What a client says it can show (CCc-1; counsel CCc-14: the server decides from declared
 * capabilities, not version tables). `downgrade_notice`: the client shows the signed
 * `notice: {kind: 'downgrade'}` to the teen. Only such a client's heartbeat at the notice's
 * revision delivers it (starts the 7 days, FR-4, E14); a client that applies the document
 * without showing it never does. Today's desktop agent declares none.
 */
export const DEVICE_CAPABILITIES = ['downgrade_notice'] as const;
export type DeviceCapability = (typeof DEVICE_CAPABILITIES)[number];

/** Browsers whose Openkin extension a computer reports (FR-55: Chrome and Edge). */
export const EXTENSION_BROWSERS = ['chrome', 'edge'] as const;
export type ExtensionBrowser = (typeof EXTENSION_BROWSERS)[number];
/** From the browser's installation state (profile Preferences, the force-install policy), not only liveness (arch §6.7). */
export const EXTENSION_INSTALL_STATES = ['installed_enabled', 'installed_disabled', 'missing'] as const;
export type ExtensionInstallState = (typeof EXTENSION_INSTALL_STATES)[number];
/** `alive`: a liveness ping in the last 60 s while that browser runs (a closed browser is not "off"). */
export const extensionStateV1 = z.strictObject({ state: z.enum(EXTENSION_INSTALL_STATES), alive: z.boolean() });
export type ExtensionStateV1 = z.infer<typeof extensionStateV1>;
export const extensionStatesV1 = z.strictObject({ chrome: extensionStateV1.optional(), edge: extensionStateV1.optional() });
export type ExtensionStatesV1 = z.infer<typeof extensionStatesV1>;

/** The child's OS account (FR-82): `null` on a platform without one (Android, iOS). */
export const OS_ACCOUNT_TYPES = ['standard', 'admin'] as const;
export type OsAccountType = (typeof OS_ACCOUNT_TYPES)[number];

/** `state_change`: the out-of-cycle heartbeat (FR-57); outside the 2-per-minute interval limit. */
export const HEARTBEAT_TRIGGERS = ['interval', 'state_change'] as const;

/** `MAJOR.MINOR.PATCH`, with an optional pre-release or build suffix. */
const CLIENT_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,40})?$/;

export const heartbeatV1 = z.strictObject({
  schema: z.literal('heartbeat.v1'),
  minor: z.int().min(0).default(0),
  /** The app's version; stored as the device's agent version. */
  client_version: z.string().regex(CLIENT_VERSION),
  trigger: z.enum(HEARTBEAT_TRIGGERS).default('interval'),
  /** The revision of the signed rules the device enforces now; null before the first document. */
  applied_policy_revision: z.int().min(0).nullable(),
  /** The device's revision floor (ADR-0008), kept in its service-owned store. */
  revision_floor: z.int().min(0).nullable(),
  /** Per browser; a browser not listed was not seen on this computer. */
  extension_state: extensionStatesV1,
  account_type: z.enum(OS_ACCOUNT_TYPES).nullable(),
  /** Sent on a clean shutdown or sleep (FR-57): silence that follows is expected. */
  going_offline: z.boolean().default(false),
  /** Family DNS resolver failures since the last heartbeat (`resolver_errors_total`, LQ-6). */
  resolver_errors: z.int().min(0).max(1_000_000).optional(),
  /** Removal protection as the device holds it (RC14-3, CC-2), unchanged from the Track shape. */
  protection: deviceProtectionReport.optional(),
  /**
   * The device clock minus the server's time, in seconds, as the agent measures it from
   * `server_time` (OK-115b); sent only when over 5 minutes. Stored as the device's clock skew,
   * clamped to ±365 days (D4, CR1b-3): a child's absurd clock is recorded, never refused.
   */
  clock_skew_s: z.number().finite().optional(),
  /** Minor 1 (CCc-1): what this client can show (`DEVICE_CAPABILITIES`); absent means none. */
  capabilities: z.array(z.enum(DEVICE_CAPABILITIES)).max(16).optional(),
});
export type HeartbeatV1 = z.infer<typeof heartbeatV1>;

/** The clock skew a device row stores, at most (D4): ±365 days, in seconds. */
export const CLOCK_SKEW_STORED_MAX_S = 365 * 86_400;

/** The 200 answer to a `heartbeat.v1` (clients ignore fields they don't know). */
export const heartbeatV1Response = z.object({
  /** The family's current revision: a device behind it fetches `family-rules` (a lost NOTIFY costs ≤ 60 s). */
  policy_revision: z.int().min(0),
  server_time: z.iso.datetime({ offset: true }),
  /** For this device's platform: an older client shows "Update Openkin" and keeps enforcing (§5.1 rule 3). */
  min_client_version: z.string(),
  category_map_version: z.int().min(0),
  /**
   * OK-1001: the current version of each signed site list (absent from an older server). A device
   * holding an older one fetches `GET /v1/device/lists/:name`; its rules' `signed_lists` may lag.
   */
  signed_lists: z.record(z.string(), z.int().min(0)).optional(),
  /** CCb-6 (OK-139): minutes the child used today on their other devices (absent from an older server). */
  used_elsewhere: usedElsewhere.optional(),
});
export type HeartbeatV1Response = z.infer<typeof heartbeatV1Response>;

/** Whether `version` is at least `min` (the numeric `MAJOR.MINOR.PATCH` only; a suffix is ignored). */
export function isMinClientVersionMet(version: string, min: string): boolean {
  const parts = (v: string) => v.split(/[-+]/, 1)[0]!.split('.').map((n) => Number(n) || 0);
  const a = parts(version);
  const b = parts(min);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}
