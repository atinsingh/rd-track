import { z } from 'zod';
import { WEEKDAYS, familyRulesSchema, type Weekday } from './family';
import { PRODUCT_CATEGORIES } from './visibility';
import { normalized } from './family';
import { REGISTRABLE_DOMAIN, normalizeAppId, normalizeDomain } from './targets';

export { REGISTRABLE_DOMAIN };

/**
 * Device contracts of family mode (architecture §5.3–§5.4).
 *
 * Versioning (counsel F6, one rule for every schema): `schema` is `<name>.v<major>` and an
 * integer `minor` field says which additive revision of that major a document follows. Within
 * a major, a minor only adds optional fields (CI checks the exported JSON Schemas, OK-118).
 * - Server → device (`family-rules.v1`): the agent ignores fields it does not know. A new
 *   safety-relevant field also adds its name to a `requires` list (from the first such field),
 *   so an older agent reports `unsupported` in its heartbeat instead of silently ignoring it.
 *   The agent also accepts the legacy suffix form `family-rules.v1.<minor>`.
 * - Device → server (`usage.v1`): the server is strict (an unknown key is `forbidden_field`, a
 *   privacy rule), relative to the fields of the minor it reads. A client never sends a minor
 *   above the server's (`family-rules.v1` `accepts["usage.v1"]`); one that does gets 400
 *   `unsupported_minor` and downgrades.
 *
 * Time (counsel F7): "the child's day" — `local_date`, budget days, routines and
 * `bonus.local_date` — is the calendar date in the child's **profile** timezone
 * (`child.timezone` in the signed document), never the device's OS zone; the server judges it
 * on its own clock (`server_time`), and the agent keeps trusted time from `server_time` plus
 * monotonic elapsed time (OK-115b).
 */

const iso = z.iso.datetime({ offset: true });

/**
 * Device request signatures (OK-111 AC2, NFR-7; architecture §5.1 auth mode `device`): every
 * `/v1/device/*` call of a device enrolled with a key carries
 * `x-ok-sig: t=<unix seconds>,s=<base64 Ed25519 signature>` over `deviceSignatureBase`. The
 * server accepts `t` within ±300 s of its clock. The agent's signer is OK-157 / OK-115b.
 */
export const DEVICE_SIGNATURE_HEADER = 'x-ok-sig';
export const DEVICE_SIGNATURE_MAX_SKEW_S = 300;
/** The exact bytes signed: domain tag, method, path with query, hex SHA-256 of the raw body (of '' when none), time. */
export function deviceSignatureBase(method: string, pathWithQuery: string, bodySha256Hex: string, t: number): string {
  return `openkin-device-sig-v1\n${method.toUpperCase()}\n${pathWithQuery}\n${bodySha256Hex}\n${t}`;
}
export function deviceSignatureHeader(t: number, signatureB64: string): string {
  return `t=${t},s=${signatureB64}`;
}
/** `t=…,s=…`, or null when malformed. */
export function parseDeviceSignatureHeader(h: string | undefined): { t: number; s: string } | null {
  const m = /^t=(\d{1,12}),s=([A-Za-z0-9+/]{86}==)$/.exec(h ?? '');
  return m ? { t: Number(m[1]), s: m[2]! } : null;
}

/** The signing keys a device pins at enrolment (OK-111 AC1, REC-4): the current key and the next. */
export interface SigningKeyEntry {
  key_id: string;
  /** Raw Ed25519 public key, base64 (32 bytes). */
  public_key: string;
  status: 'current' | 'next';
}

/**
 * The minor version of `family-rules.v1` this server signs (F6). Minor 1 (OK-128): the web
 * categories `block_malware`, `block_phishing` and `block_gambling` (an older agent reads
 * `block_adult` as all four minor-1 categories, which only ever blocks more). Minor 2 (OK-1001):
 * `block_social`, off by default; an agent older than minor 2 ignores it and doesn't block social
 * media, so the rule facts say where it holds (the `websites` coverage) and list a category whose
 * Openkin list isn't in force as `pending_categories`, never as blocked.
 */
export const FAMILY_RULES_V1_MINOR = 2;
const localDate = z.iso.date();

/** Device lifecycle states in the signed document (arch §6.6; `released` since v1.2.1). */
export const LIFECYCLE_STATES = ['active', 'ending', 'ended', 'paused', 'released'] as const;
export type LifecycleState = (typeof LIFECYCLE_STATES)[number];

export const SIGNED_PAYLOAD_TYPES = ['family-rules', 'category-map', 'signed-list', 'key-rotation', 'lifecycle'] as const;

/**
 * The signed payload of `GET /v1/device/family-rules` (OK-113, ADR-0008): everything the child's
 * device enforces and shows, offline included. Decoded from `payload_b64`; the device verifies
 * the Ed25519 signature over those exact bytes with its pinned key set before parsing.
 */
/**
 * The notices the signed rules carry, about a profile change, by id only: never the fields'
 * values (FR-4, E14). `downgrade` (OK-142b): a change is held; `version` is the revision that
 * first carried it, which the device's heartbeat (`applied_policy_revision`) delivers and its
 * acknowledgement names. `downgrade_cancelled` (OK-142a): a parent withdrew it.
 * `downgrade_applied` (OK-142b, S2-23): it applied at `applied_at` ("Your settings changed on …").
 */
export const RULES_NOTICE_KINDS = ['downgrade', 'downgrade_cancelled', 'downgrade_applied'] as const;
// One object with optional fields (additive within v1: the minor 0 shape stays valid), the
// pairing of kind and field checked by a refinement.
/**
 * The catalogue key of each notice (OK-143): the device words it in the child's language. The
 * applied one takes the date: "Your settings changed on <date>. Your parents can now see more
 * detail." (`applied_at`). Additive: an older document has none and the device words the kind.
 */
export const RULES_NOTICE_KEYS = {
  downgrade: 'notice.downgrade',
  downgrade_cancelled: 'notice.downgrade_cancelled',
  downgrade_applied: 'notice.downgrade_applied',
} as const satisfies Record<(typeof RULES_NOTICE_KINDS)[number], string>;

/**
 * CCc-2: the key of the `downgrade` notice when the hold is a removed teen's computer bound again
 * (a `tombstone` hold), not a parent's edit: "This computer was recently used for an older child,
 * so your settings stay more private for now. 7 days after you see this, your parents will see
 * what they usually see at your age." The signed shape is unchanged (a key, as before).
 */
export const RULES_NOTICE_TOMBSTONE_KEY = 'notice.downgrade_tombstone';

export const rulesNotice = z
  .strictObject({
    kind: z.enum(RULES_NOTICE_KINDS),
    change_id: z.uuid(),
    version: z.int().min(1).optional(),
    applied_at: iso.optional(),
    message_key: z.string().regex(/^notice\.[a-z_]{1,40}$/).optional(),
  })
  .refine((n) => n.message_key === undefined || n.message_key === RULES_NOTICE_KEYS[n.kind] || (n.kind === 'downgrade' && n.message_key === RULES_NOTICE_TOMBSTONE_KEY), {
    path: ['message_key'],
    message: 'the key of its kind',
  })
  .refine((n) => (n.kind === 'downgrade') === (n.version !== undefined), { path: ['version'], message: 'a downgrade notice, and only it, carries its version' })
  .refine((n) => (n.kind === 'downgrade_applied') === (n.applied_at !== undefined), { path: ['applied_at'], message: 'an applied notice, and only it, carries applied_at' });
export type RulesNotice = z.infer<typeof rulesNotice>;

/** What a device may acknowledge (`child_acknowledgements`, keep-list OK-161). */
export const ACKNOWLEDGEMENT_KINDS = ['downgrade'] as const;
/** `POST /v1/device/acknowledgements` (OK-142b): the child read the notice of that version. */
export const acknowledgementV1 = z.strictObject({ kind: z.enum(ACKNOWLEDGEMENT_KINDS), version: z.int().min(1) });
export type AcknowledgementV1 = z.infer<typeof acknowledgementV1>;
/** Its answer: when it was first recorded (a repeat changes nothing). */
export const acknowledgementV1Response = z.strictObject({ kind: z.enum(ACKNOWLEDGEMENT_KINDS), version: z.int().min(1), acknowledged_at: iso });
export type AcknowledgementV1Response = z.infer<typeof acknowledgementV1Response>;

/**
 * `POST /v1/device/leaving` (Batch 2b gate, CCc-3, CR2c-1; FR-7, FR-78): a family device, signed
 * with its own device key, says its computer is leaving for another family's link request (the
 * agent sends it before `login --force`). Only this proof ends the device when that request's
 * enrolment completes; without it the move is held in the device's family, which stays protected
 * until one of its parents allows the removal (FR-87) or removes the child.
 */
export const deviceLeavingV1 = z.strictObject({ link_request_id: z.uuid() });
export type DeviceLeavingV1 = z.infer<typeof deviceLeavingV1>;
export const deviceLeavingV1Response = z.strictObject({ status: z.literal('recorded') });
export type DeviceLeavingV1Response = z.infer<typeof deviceLeavingV1Response>;

export const familyRulesPayloadV1 = z.strictObject({
  type: z.literal('family-rules'),
  schema: z.literal('family-rules.v1'),
  /** Additive minor version (F6); an agent ignores fields it doesn't know within v1. */
  minor: z.int().min(0),
  /** The highest minor of each device→server schema this server reads (F6). */
  accepts: z.record(z.string(), z.int().min(0)),
  organization_id: z.uuid(),
  child_id: z.uuid(),
  device_id: z.uuid(),
  /** The family's policy revision; devices refuse one below their floor. */
  revision: z.int().min(0),
  issued_at: iso,
  /** issued_at + 8 days: past it the device is stale (ADR-0008, R2-6). */
  not_after: iso,
  server_time: iso,
  /** `released`: a misuse suspension only, issued before the credential is suspended (ADR-0016 rev 1). */
  lifecycle: z.strictObject({ state: z.enum(LIFECYCLE_STATES), ends_at: iso.optional(), reason: z.string().max(40).optional() }),
  /** The resolved rules, with active grants unioned. */
  rules: familyRulesSchema,
  /** Never blocked, counted or reported (FR-77). */
  protected_domains: z.array(z.string().max(253)),
  protected_apps: z.array(z.string().max(200)),
  category_map_version: z.int().min(0),
  /** Signed list versions the device should hold (E2: `gambling`). */
  signed_lists: z.record(z.string(), z.int().min(0)),
  /** The family DNS resolver, from a built-in list (ADR-0005). */
  resolver: z.strictObject({ endpoint_id: z.string().max(40) }),
  child: z.strictObject({
    tier: z.enum(['detail', 'category']),
    language: z.string().max(10),
    timezone: z.string().max(64),
    /** The account holders by name only (FR-1): never an email. */
    adults: z.array(z.strictObject({ name: z.string().max(120) })),
  }),
  /** The facts the child's app shows; budget facts only until OK-129. */
  facts: z.strictObject({ budget: z.strictObject({ daily_minutes: z.strictObject(Object.fromEntries(WEEKDAYS.map((d) => [d, z.int().min(0).max(1440).nullable()])) as Record<Weekday, z.ZodNullable<z.ZodInt>>) }) }),
  /** Today's bonus minutes in the child's timezone (OK-123 writes bonuses). */
  bonus: z.strictObject({ local_date: localDate, minutes: z.int().min(0) }),
  // ── Removal protection (OK-163a, ADR-0016, arch §16.1): additive and optional within v1. ──
  /** The parent's per-device switch; forced `'off'` while consent is revoked or rejected (RC14-1). */
  removal_protection: z.enum(['on', 'off']).optional(),
  /** Only on this device's document, while a parent approval is open: ≤ `issued_at` + 10 min. */
  removal_allowed_until: iso.optional(),
  /** The approval's own time (CR1v-5): the device bounds the window by it, and ignores an approval later than the document. */
  removal_allowed_issued_at: iso.optional(),
  /** Which `removal_secret` the device's parent codes use. */
  removal_secret_version: z.int().min(0).optional(),
  /** The first day of the month of the child's 18th birthday: protection lifts on this date, offline too. */
  protection_until: localDate.optional(),
  // ── Downgrade protection (OK-142a, FR-4): additive and optional within v1. ──
  /** A notice the child's device shows: a parent withdrew a change that would have made their settings less private. */
  notice: rulesNotice.optional(),
});
export type FamilyRulesPayloadV1 = z.infer<typeof familyRulesPayloadV1>;


/** The states a lifecycle-only document carries (arch §6.6, §16.1). */
export const LIFECYCLE_ONLY_STATES = ['ended', 'released', 'paused'] as const;

/**
 * The **lifecycle-only** variant of `family-rules.v1` (v1.2 review CR2v-3, CR2v-6): what a device
 * that is `ended`, `released` or `paused` fetches from `GET /v1/device/family-rules` (for 7 days
 * after its credential ended). Same signer and payload type; the lifecycle, the removal
 * protection and `protection_until`, and nothing else: no rules, lists, budgets, names or ids
 * beyond the device's. A `paused` device keeps enforcing its last rules; an `ended` or
 * `released` one stops. Needs no active child or child profile on the server.
 */
export const familyRulesLifecycleV1 = z.strictObject({
  type: z.literal('family-rules'),
  schema: z.literal('family-rules.v1'),
  minor: z.int().min(0),
  device_id: z.uuid(),
  revision: z.int().min(0),
  issued_at: iso,
  not_after: iso,
  server_time: iso,
  lifecycle: z.strictObject({ state: z.enum(LIFECYCLE_ONLY_STATES), reason: z.string().max(40).optional() }),
  removal_protection: z.enum(['on', 'off']),
  removal_secret_version: z.int().min(0).optional(),
  protection_until: localDate.optional(),
});
export type FamilyRulesLifecycleV1 = z.infer<typeof familyRulesLifecycleV1>;

/** What `GET /v1/device/family-rules` signs: the full rules, or the lifecycle-only variant. */
export const familyRulesDocumentV1 = z.union([familyRulesPayloadV1, familyRulesLifecycleV1]);
export type FamilyRulesDocumentV1 = z.infer<typeof familyRulesDocumentV1>;

/** `GET /v1/device/sync`: the long-poll answer (200), or 304 with no body when nothing changed. */
export interface DeviceSyncResponse {
  policy_revision: number;
  /** True when this child's inbox (answers, alerts) has something new. */
  inbox: boolean;
}

export const deviceSyncQuery = z.object({
  revision: z.coerce.number().int().min(0),
  inbox: z.string().max(100).optional(),
});

// ───────────────────────── usage.v1 (OK-116a, architecture §5.4) ─────────────────────────

/**
 * Cost bounds (CR2-8, counsel F5). Per day the caps keep the largest legal day under the
 * route's 1 MiB body limit; across a request at most `items` rows. A request over either is
 * 413 `payload_too_large`: the client sends one day per request.
 */
export const USAGE_LIMITS = { days: 9, apps: 300, sites: 500, videos: 100, blocked: 300, items: 5000, body_bytes: 1024 * 1024 } as const;

/** Never collected (FR-6, NFR-1): a body naming any of these is refused with `forbidden_field`. */
export const NEVER_COLLECTED_KEYS = ['url', 'content', 'message', 'keystrokes'] as const;

const category = z.enum(PRODUCT_CATEGORIES);
/**
 * Minutes in a day, clamped to 1,440 (a 25-hour fall-back day is still at most a whole day; F5).
 * A transform, not a preprocess: the exported JSON Schema then says what a sender may write (any
 * whole number ≥ 0), not the clamped value (CR1b-8, found by the Ajv check).
 */
const minutes = z
  .int()
  .min(0)
  .transform((v) => Math.min(v, 1440));

/** Characters a title never keeps: C0/C1 controls and bidi overrides/isolates (counsel F5). */
const TITLE_STRIP = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
/** A video title: NFC, stripped of control and bidi characters, cut to 200 Unicode code points. */
export function cleanTitle(s: string): string {
  return [...s.normalize('NFC').replace(TITLE_STRIP, '').trim()].slice(0, 200).join('');
}
const title = z.string().max(4000).transform(cleanTitle).pipe(z.string().min(1));
/** A registrable domain, normalised (targets.ts): never a URL, path, query, fragment or port. */
const domain = normalized(normalizeDomain, 'a registrable domain', 300);
const appId = normalized(normalizeAppId, 'an app id', 220);
/** A blocked attempt: a site's target is a domain, an app's an app id; a teen's device sends none. */
const blockedAttempt = z
  .strictObject({ kind: z.enum(['site', 'app']), target: z.string().min(1).max(300).optional(), count: z.int().min(0).max(100_000) })
  .transform((b, ctx) => {
    if (b.target === undefined) return b;
    const target = b.kind === 'site' ? normalizeDomain(b.target) : normalizeAppId(b.target);
    if (target === null) {
      ctx.addIssue({ code: 'custom', path: ['target'], message: b.kind === 'site' ? 'a registrable domain' : 'an app id' });
      return z.NEVER;
    }
    return { ...b, target };
  });

/** One item of each per-day list, validated on its own so one bad item drops alone (F5). */
export const USAGE_ITEM_SCHEMAS = {
  categories: z.strictObject({ category, minutes }),
  apps: z.strictObject({ app_id: appId, name: z.string().min(1).max(200), category: category.optional(), minutes }),
  sites: z.strictObject({ domain, category: category.optional(), minutes: minutes.nullable().default(null), visits: z.int().min(0).max(100_000) }),
  /** Detail tier, and only where titles are on for the child's jurisdiction (LQ-2). */
  videos: z.strictObject({ title, category: category.optional(), minutes, started_at: iso }),
  /** A teen's device sends no target: `{kind, count}`. */
  blocked: blockedAttempt,
  /** Limit events (alerts are OK-133); a teen's may not name an app or a domain. */
  limit_events: z.strictObject({ rule: z.string().max(40), rule_index: z.int().min(0).max(1000).optional(), revision: z.int().min(0), at: iso, app_id: appId.optional(), domain: domain.optional() }),
  /** FR-70: iOS DeviceActivity threshold events (totals-only clients). */
  threshold_events: z.strictObject({ event: z.string().max(40), at: iso }),
  ios_thresholds: z.strictObject({ event: z.string().max(40), at: iso }),
} as const;
export type UsageItemList = keyof typeof USAGE_ITEM_SCHEMAS;
const I = USAGE_ITEM_SCHEMAS;

export const usageDayV1 = z.strictObject({
  local_date: localDate,
  /** Screen time that day on this device, protected time excluded. */
  total_minutes: minutes,
  categories: z.array(I.categories).max(8).default([]),
  /** Detail tier only: dropped for a teen before any SQL. */
  apps: z.array(I.apps).max(USAGE_LIMITS.apps).optional(),
  sites: z.array(I.sites).max(USAGE_LIMITS.sites).optional(),
  videos: z.array(I.videos).max(USAGE_LIMITS.videos).optional(),
  blocked: z.array(I.blocked).max(USAGE_LIMITS.blocked).optional(),
  limit_events: z.array(I.limit_events).max(200).optional(),
  threshold_events: z.array(I.threshold_events).max(50).optional(),
  ios_thresholds: z.array(I.ios_thresholds).max(50).optional(),
});
export type UsageDayV1 = z.infer<typeof usageDayV1>;

/** The minor version of `usage.v1` this server reads (F6): a client never sends a higher one. */
export const USAGE_V1_MINOR = 0;

export const usageV1 = z.strictObject({
  schema: z.literal('usage.v1'),
  /** Additive minor version (default 0); higher than `USAGE_V1_MINOR` → 400 `unsupported_minor`. */
  minor: z.int().min(0).default(0),
  /**
   * Per-device monotonic sequence number, persisted by the client and raised for every upload
   * (counsel F4). A day already stored from an equal or higher `seq` is not overwritten
   * (`rejected_days[].code = 'stale_snapshot'`; the client drops it).
   */
  seq: z.int().min(1).max(Number.MAX_SAFE_INTEGER),
  sent_at: iso,
  days: z
    .array(usageDayV1)
    .min(1)
    .max(USAGE_LIMITS.days)
    .refine((days) => new Set(days.map((d) => d.local_date)).size === days.length, 'each local_date at most once'),
});
export type UsageV1 = z.infer<typeof usageV1>;

/**
 * How a client handles each answer of `POST /v1/device/usage` (counsel F5). Every native
 * client implements exactly this; nothing else is retried.
 *
 * - `retry`: 5xx, 429 `rate_limited` and 503: retry the same batch with exponential backoff and jitter.
 * - `hold`: 403 `consent_required`: keep the batch, retry after the next heartbeat.
 * - `split`: 413 `payload_too_large`: send one day per request; a single day still refused → drop it.
 * - `drop`: 400 `forbidden_field`, `validation_failed`, `date_window`, `unsupported_minor`
 *   (downgrade the minor, then resend once): drop the batch, log paths only, count it in the heartbeat.
 * - 200: drop every `rejected_days` entry (`date_window`, `stale_snapshot`) and every
 *   `rejected_items` entry (`invalid_item`, `future_start`); the rest is stored.
 */
export const USAGE_ERROR_CLASSES = {
  retry: ['5xx', 'rate_limited', 'service_unavailable'],
  hold: ['consent_required'],
  split: ['payload_too_large'],
  drop: ['forbidden_field', 'validation_failed', 'date_window', 'unsupported_minor'],
} as const;

export interface UsageResponse {
  accepted_days: number;
  /** Days not stored: out of the date window, or older than (or equal to) what is stored (`seq`). */
  rejected_days: { local_date: string; code: 'date_window' | 'stale_snapshot' }[];
  /** Items dropped one by one (paths only, never values); the rest of their day was stored. */
  rejected_items: { path: string; code: 'invalid_item' | 'future_start' }[];
  /** Rows stored, by kind (never what was dropped). */
  stored: { categories: number; apps: number; sites: number; videos: number; blocked: number };
  server_time: string;
}
