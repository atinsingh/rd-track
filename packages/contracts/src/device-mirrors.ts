import { z } from 'zod';

/**
 * Child parity (OK-139; FR-45, FR-2, NFR-26; ADR-0006): "I see what they see" by construction.
 * The child's device reads every surface its parents read about it, from the parents' builder
 * and with the parents' DTO, for the credential's own child only (no child id is addressable).
 * Viewer metadata is the only difference: a device read logs no view (`view_log` is the
 * parents'), and `transparency` is in the reader's language.
 *
 * Each mirror's contract is in `FAMILY_WIRE_CONTRACTS` and has a shared fixture the agent's
 * serde types read (`agent/crates/rd-agent-core/tests/fixtures/contracts.json`).
 */
export const DEVICE_MIRRORS = [
  { surface: 'activity', device: 'GET /v1/device/activity', parent: 'GET /v1/family/children/:id/activity', contract: 'activity.v1', fixture: 'activity.v1.json' },
  { surface: 'day', device: 'GET /v1/device/day', parent: 'GET /v1/family/children/:id/day', contract: 'child-day.v1', fixture: 'child-day.v1.json' },
  { surface: 'alerts', device: 'GET /v1/device/alerts', parent: 'GET /v1/family/alerts?child=:id', contract: 'alert-list.v1', fixture: 'alert-list.v1.json' },
  { surface: 'requests', device: 'GET /v1/device/requests', parent: 'GET /v1/family/requests?child=:id', contract: 'device-request-list.v1', fixture: 'device-request-list.v1.json' },
  { surface: 'views', device: 'GET /v1/device/views', parent: 'GET /v1/family/children/:id/views', contract: 'who-looked.v1', fixture: 'who-looked.v1.json' },
  { surface: 'transparency', device: 'GET /v1/device/transparency', parent: 'GET /v1/family/children/:id/transparency', contract: 'transparency.v1', fixture: 'transparency.v1.json' },
] as const;
export type DeviceMirrorSurface = (typeof DEVICE_MIRRORS)[number]['surface'];

/** `GET /v1/device/alerts?before=`: the parents' list for the credential's child; a cursor only. */
export const deviceAlertsQuery = z.strictObject({ before: z.uuid().optional() });

/**
 * Device reads (architecture §5.3; S2-14): every mirror shares one budget of 30 a minute per
 * credential (then 429 `rate_limited`); more than 10 a minute for 5 consecutive minutes writes
 * one `data_access_log` row (`reason: 'device_read_rate'`) for that 5-minute window.
 */
export const DEVICE_READ_LIMITS = { per_minute: 30, sustained_per_minute: 10, sustained_minutes: 5 } as const;
export const DEVICE_READ_RATE_REASON = 'device_read_rate';

/**
 * CCb-6 (decided here, not in OK-204): screen time the child used today on their **other**
 * devices, folded as Today folds it (one row per computer, reinstalls folded), on the heartbeat
 * answer. `local_date` is the child's local today, `as_of` the newest upload it counts. Until a
 * client reads it, the tray and CLI say "left on this computer".
 */
export const usedElsewhere = z.strictObject({
  local_date: z.iso.date(),
  minutes: z.int().min(0).max(1440 * 20),
  as_of: z.iso.datetime({ offset: true }).nullable(),
});
export type UsedElsewhere = z.infer<typeof usedElsewhere>;
