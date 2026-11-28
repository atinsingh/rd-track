import { z } from 'zod';
import { normalizeDomain } from './targets';

/**
 * `device-request.v1` (OK-122; architecture §5.3, §6.4; FR-34, FR-35): what a child's device
 * sends to `POST /v1/device/requests` to ask for more time or to unblock a site. The server
 * knows the child and the device from the credential; the body never names them.
 *
 * Versioning as `usage.v1` (counsel F6): strict within the minor this server reads; a higher
 * minor is 400 `unsupported_minor`. The kinds `unblock_app` and `rule_change` (FR-35b, E2) and
 * `removal` (FR-87, OK-163b) join the union later, additively. Shared fixture:
 * `agent/crates/rd-agent-core/tests/fixtures/device-request.v1.json`.
 */

/**
 * The minor of `device-request.v1` this server reads. Minor 1 (Batch 2 review fixes, D2 and D3):
 * the optional `client_request_id` and `local_date`, so the device's offline queue can replay.
 */
export const DEVICE_REQUEST_V1_MINOR = 1;
/**
 * The fields `device-request.v1` added after minor 0, with the minor that added them (code counsel
 * Batch 2, CCb-3). Strict per minor (architecture §5.1 rule 2): a body carrying one declares at
 * least that minor, or it is 400 `validation_failed` at `minor`. The agent mirrors it
 * (`DEVICE_REQUEST_V1_FIELD_MINORS` in `rd-agent-core/src/api.rs`).
 */
export const DEVICE_REQUEST_V1_FIELD_MINORS = { client_request_id: 1, local_date: 1 } as const;

/**
 * Per schema tag, every field added after minor 0 and its minor (CCb-3). Every `cases` fixture's
 * schema is listed (an empty map: nothing added yet); the contract gate checks each case against it.
 */
export const CONTRACT_FIELD_MINORS: Record<string, Readonly<Record<string, number>>> = {
  'device-request.v1': DEVICE_REQUEST_V1_FIELD_MINORS,
  'heartbeat.v1': {},
  'usage.v1': {},
  'request-answer.v1': {},
  // OK-144a: no field added after minor 0.
  'lifecycle-ack.v1': {},
  // OK-1001, OK-208: no field added after minor 0.
  'signed-list.v1': {},
};

/** The lowest minor whose shape has every field of `body` (by `CONTRACT_FIELD_MINORS[schema]`). */
export function requiredMinor(schema: string, body: Record<string, unknown>): number {
  return Math.max(0, ...Object.entries(CONTRACT_FIELD_MINORS[schema] ?? {}).filter(([k]) => body[k] !== undefined).map(([, m]) => m));
}

/** How long a `client_request_id` de-duplicates: the offline queue's own lifetime (FR-56). */
export const CLIENT_REQUEST_ID_DAYS = 7;

/** Every kind a request can have (FR-34): this server takes `more_time`, `unblock_site` and `removal` (OK-163b) so far. */
export const REQUEST_KINDS = ['more_time', 'unblock_site', 'unblock_app', 'rule_change', 'removal'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
/**
 * `open` → `approved` | `not_now` | `expired`; `talking` ("Talk about it", FR-36) stays open
 * until answered or expired. Answers are OK-123.
 */
export const REQUEST_STATUSES = ['open', 'talking', 'approved', 'not_now', 'expired'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const MORE_TIME_MINUTES = [15, 30, 60] as const;
/** The note's length in characters (Unicode code points, so an emoji is one). */
export const REQUEST_NOTE_MAX = 140;
/** Requests per child per local day, every kind counted (FR-34; a removal request too). */
export const REQUESTS_PER_CHILD_DAY = 10;
/** A request lasts at least this long, even when sent just before local midnight (FR-36). */
export const REQUEST_MIN_LIFETIME_MS = 30 * 60_000;

/** An optional note to the parent: at most 140 characters, on one line. */
export const requestNote = z
  .string()
  .max(REQUEST_NOTE_MAX * 4)
  .refine((s) => [...s].length <= REQUEST_NOTE_MAX, `at most ${REQUEST_NOTE_MAX} characters`)
  .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'no control characters');

const common = {
  schema: z.literal('device-request.v1'),
  minor: z.int().min(0).default(0),
  note: requestNote.optional(),
  /**
   * D2 (CR1b-6): a UUID the device makes once per ask and keeps on every retry. A repeat from the
   * same device within 7 days answers the original 201 (same request id) and stores nothing.
   */
  client_request_id: z.uuid().optional(),
  /**
   * D3 (CR1b-6): the child's local date when they asked. A `more_time` from a local day before the
   * child's today is 422 `request_stale` (an approval would credit the wrong day). Absent: today.
   */
  local_date: z.iso.date().optional(),
};

export const moreTimeRequestV1 = z.strictObject({
  ...common,
  kind: z.literal('more_time'),
  minutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
});

/**
 * The site's host as the block page saw it: a registrable domain only (any case, a trailing
 * dot); the server stores its canonical form. A URL, path or query is never collected (the
 * server answers `forbidden_field`), and a protected resource is 422 (FR-77).
 */
export const unblockSiteRequestV1 = z.strictObject({
  ...common,
  kind: z.literal('unblock_site'),
  target: z.string().min(1).max(253).refine((t) => normalizeDomain(t) !== null, 'a registrable domain'),
});

/**
 * "Ask a parent" to remove Openkin (OK-163b; FR-87, FR-28, FR-34; architecture §16.1): an optional
 * note only. Accepted when asking is off and beside another open request; one open per device; it
 * counts toward the 10 a day but is never refused by the cap (CCb-5); it lasts 24 hours.
 */
export const removalRequestV1 = z.strictObject({ ...common, kind: z.literal('removal') });

/** A `removal` request lasts this long (CCb-5): not the child's midnight, so a late ask isn't gone in 30 minutes. */
export const REMOVAL_REQUEST_LIFETIME_MS = 24 * 3_600_000;

export const deviceRequestV1 = z.discriminatedUnion('kind', [moreTimeRequestV1, unblockSiteRequestV1, removalRequestV1]).superRefine((b, ctx) => {
  // CCb-3: strict per minor; a minor-1 field with minor 0 (or none) is not the minor-0 shape.
  const need = requiredMinor('device-request.v1', b);
  if (b.minor < need) ctx.addIssue({ code: 'custom', path: ['minor'], message: `client_request_id and local_date need minor ${need} or higher` });
});
export type DeviceRequestV1 = z.infer<typeof deviceRequestV1>;

/** The 201 answer (clients ignore fields they don't know). */
export const deviceRequestCreated = z.object({
  id: z.uuid(),
  kind: z.enum(REQUEST_KINDS),
  status: z.literal('open'),
  minutes: z.int().optional(),
  target: z.string().optional(),
  created_at: z.iso.datetime({ offset: true }),
  /** The child's next local midnight, or 30 minutes after `created_at` if that is later (FR-36). */
  expires_at: z.iso.datetime({ offset: true }),
});
export type DeviceRequestCreated = z.infer<typeof deviceRequestCreated>;

/** The offset of `timeZone` from UTC at `at`, in ms (local − UTC). */
function offsetMs(at: Date, timeZone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant of the next local midnight after `at` in `timeZone`. */
export function nextLocalMidnight(at: Date, timeZone: string): Date {
  const local = new Date(at.getTime() + offsetMs(at, timeZone));
  const midnightLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1);
  // The offset at midnight may differ from the offset now (a daylight-saving change today).
  let guess = midnightLocal - offsetMs(at, timeZone);
  guess = midnightLocal - offsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

/** When a request sent at `createdAt` expires (FR-36): local midnight, or 30 minutes later if that is later. */
export function requestExpiresAt(createdAt: Date, timeZone: string): Date {
  return new Date(Math.max(nextLocalMidnight(createdAt, timeZone).getTime(), createdAt.getTime() + REQUEST_MIN_LIFETIME_MS));
}
