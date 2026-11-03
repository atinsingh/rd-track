import { z } from 'zod';
import { REQUEST_KINDS } from './device-requests';
import { EXTENSION_BROWSERS } from './heartbeat';
import { STORED_REMOVAL_ATTEMPT_KINDS } from './removal-protection';
import { PRODUCT_CATEGORIES } from './visibility';

/**
 * Family alerts (OK-133; FR-37, FR-38, FR-5, FR-81, FR-82; ADR-0006; architecture §4.3
 * `family_alerts`, §5.2, §5.5).
 *
 * - The alerts module writes **structured** `data`, validated against the schema of its kind
 *   **and the child's tier at write** (`ALERT_DATA`); the category-tier schemas never hold an
 *   app, a domain, a browser or minutes (a database CHECK is the backstop). A teen's app limit
 *   is resolved from the rule of its revision to `{rule_kind, category}` before it is stored.
 * - Every read is built by `visibility.shapeAlert` with the tier **now** (never `tier_at_write`):
 *   a detail alert stored before a teen switch reads in category form after it. The category
 *   form of a stored row keeps only `ALERT_CATEGORY_KEYS[kind]`.
 * - `GET /v1/family/alerts?child=&before=` returns an `AlertList` (20 a page, newest first, the
 *   last 90 days); the child's device reads the same items (`GET /v1/device/alerts`, OK-139).
 * - Never a note, a target, free text or a name in `data`: names are read at read time
 *   (`device_name`, `by_name`) from their rows.
 *
 * Shared fixture: `agent/crates/rd-agent-core/tests/fixtures/alert-list.v1.json`.
 */

/** The kinds R1 clients produce (FR-37). More join additively (E2: `rules_stale`, `removal_attempt`, …). */
export const ALERT_KINDS = [
  'request_outcome',
  'limit_reached',
  'device_silent',
  'device_back',
  'extension_off',
  'unsupported_browser',
  'admin_account',
  'clock_changed',
  'age_notice',
  'device_reenrolled',
  // OK-163b: FR-38 case (d), a blocked or reported attempt to remove Openkin (or an admin's removal).
  'removal_attempt',
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

/** The limits a device reports reaching (`usage.v1` `limit_events[].rule`). */
export const LIMIT_RULE_KINDS = ['app_limit', 'daily_budget'] as const;
export type LimitRuleKind = (typeof LIMIT_RULE_KINDS)[number];

/** How a request ended (CCb-4): a parent's decision, or nobody answered ("Not answered"). */
export const REQUEST_OUTCOMES = ['approve', 'not_now', 'expired'] as const;
export type RequestOutcome = (typeof REQUEST_OUTCOMES)[number];

/** Why an alert closed: the device checked in again ("Back online at 2:05 pm"), or the extension is back. */
export const ALERT_CLOSED_REASONS = ['device_back', 'extension_back'] as const;
export type AlertClosedReason = (typeof ALERT_CLOSED_REASONS)[number];

/**
 * What came before a silence (OK-163b AC3; code counsel v1.2 CC-8): a parent allowed the removal,
 * or was shown a parent code, and the device stopped checking in without `removal-started`. The
 * alert is then informational ("<device> stopped checking in after you allowed its removal").
 */
export const SILENCE_AFTER = ['removal_approval', 'removal_code'] as const;
export type SilenceAfter = (typeof SILENCE_AFTER)[number];

/** A removal attempt alert counts at most this many attempts (then it stays at the cap). */
export const REMOVAL_ATTEMPT_COUNT_MAX = 10_000;

/** What a missing extension looked like: reported by the heartbeat, or the uninstall page. */
export const EXTENSION_OFF_STATES = ['missing', 'installed_disabled', 'uninstalled'] as const;

const category = z.enum(PRODUCT_CATEGORIES);
const uuid = z.uuid();
/** An app id as the rules hold it (lowercase, `targets.ts`). */
const appId = z.string().regex(/^[a-z0-9](?:[a-z0-9._+ -]{0,198}[a-z0-9._+-])?$/);
const minutes = z.int().min(0).max(1440);
const empty = z.strictObject({});

const requestOutcomeBase = { request_id: uuid, request_kind: z.enum(REQUEST_KINDS), decision: z.enum(REQUEST_OUTCOMES), by: uuid.optional() };
const notice = { notice: z.string().regex(/^[a-z_]{1,40}$/), age: z.int().min(0).max(30).optional() };
const clock = { skew_s: z.int().optional() };
const reenrolled = { device_name: z.string().min(1).max(200) };
const instantAt = z.iso.datetime({ offset: true });
/** Every attempt within 24 h of the first is counted on the open alert (FR-38 (d)); `last_at` is the latest one's time. */
const attemptCount = { count: z.int().min(1).max(REMOVAL_ATTEMPT_COUNT_MAX), last_at: instantAt, admin_removal: z.literal(true).optional() };
const silence = z.strictObject({ after: z.enum(SILENCE_AFTER).optional() });

/**
 * The stored `data` of each kind, per tier. `by` is the answering parent's user id (read as
 * `by_name`); `request_id` the request it is about (the Requests screen shows it as asked).
 */
export const ALERT_DATA = {
  request_outcome: {
    /** Minutes only for an approved `more_time` (+15, +30, +60). Never the note or the target (CCb-4). */
    detail: z.strictObject({ ...requestOutcomeBase, minutes: minutes.optional() }),
    category: z.strictObject(requestOutcomeBase),
  },
  limit_reached: {
    /** The category is kept beside the app so the read can show the category form after a teen switch. */
    detail: z.union([
      z.strictObject({ rule_kind: z.literal('app_limit'), app: appId, minutes: minutes.optional(), category: category.optional() }),
      z.strictObject({ rule_kind: z.literal('daily_budget'), minutes: minutes.optional() }),
    ]),
    /** "Sam reached a Games limit": the category only, never the app or a time (FR-37). */
    category: z.union([z.strictObject({ rule_kind: z.literal('app_limit'), category }), z.strictObject({ rule_kind: z.literal('daily_budget') })]),
  },
  /** `after`: the silence followed an approval or a shown code (OK-163b AC3, CC-8): informational. */
  device_silent: { detail: silence, category: silence },
  device_back: { detail: empty, category: empty },
  extension_off: {
    detail: z.strictObject({ browser: z.enum(EXTENSION_BROWSERS).optional(), state: z.enum(EXTENSION_OFF_STATES).optional() }),
    /** FR-81 (R1-25): a teen's alert names no browser. */
    category: empty,
  },
  unsupported_browser: {
    detail: z.strictObject({ browser: appId }),
    /** "an unsupported browser". */
    category: empty,
  },
  admin_account: { detail: empty, category: empty },
  clock_changed: { detail: z.strictObject(clock), category: z.strictObject(clock) },
  age_notice: { detail: z.strictObject(notice), category: z.strictObject(notice) },
  /** Never another family's fields (architecture §5.5). */
  device_reenrolled: { detail: z.strictObject(reenrolled), category: z.strictObject(reenrolled) },
  /**
   * OK-163b (FR-38 (d), FR-7): "Leo tried to turn off Openkin on his tablet" ("2 attempts"); an
   * OS administrator's removal (`admin_removal`) reads "Openkin was removed by an administrator of
   * <device>". The detail form names the kind; a teen's names no app or setting (FR-38): the
   * count, the time and whether an administrator removed it.
   */
  removal_attempt: {
    detail: z
      .strictObject({ attempt: z.enum(STORED_REMOVAL_ATTEMPT_KINDS), ...attemptCount })
      .refine((d) => (d.attempt === 'admin_uninstall') === (d.admin_removal === true), { path: ['admin_removal'], message: 'an admin removal, and only it, says so' }),
    category: z.strictObject(attemptCount),
  },
} as const satisfies Record<AlertKind, { detail: z.ZodType; category: z.ZodType }>;

/** The keys the category form of a stored row keeps (the read of a detail row after a teen switch). */
export const ALERT_CATEGORY_KEYS: Readonly<Record<AlertKind, readonly string[]>> = {
  request_outcome: ['request_id', 'request_kind', 'decision', 'by'],
  limit_reached: ['rule_kind', 'category'],
  device_silent: ['after'],
  device_back: [],
  extension_off: [],
  unsupported_browser: [],
  admin_account: [],
  clock_changed: ['skew_s'],
  age_notice: ['notice', 'age'],
  device_reenrolled: ['device_name'],
  removal_attempt: ['count', 'last_at', 'admin_removal'],
};

const instant = z.iso.datetime({ offset: true });

/** What every alert carries, whatever the tier. Optional fields are absent, never null. */
const alertBase = {
  id: uuid,
  kind: z.enum(ALERT_KINDS),
  child_id: uuid,
  device_id: uuid.optional(),
  /** The device's name now (read from its row), for "Leo's tablet stopped checking in". */
  device_name: z.string().optional(),
  created_at: instant,
  closed_at: instant.optional(),
  closed_reason: z.enum(ALERT_CLOSED_REASONS).optional(),
  rule_kind: z.enum(LIMIT_RULE_KINDS).optional(),
  category: category.optional(),
  request_id: uuid.optional(),
  request_kind: z.enum(REQUEST_KINDS).optional(),
  decision: z.enum(REQUEST_OUTCOMES).optional(),
  /** The answering parent's display name ("Ana gave Maya +15 min"). */
  by_name: z.string().optional(),
  skew_s: z.int().optional(),
  notice: z.string().optional(),
  age: z.int().optional(),
  /** OK-163b: the attempts counted on a removal alert within 24 h ("2 attempts"), and the latest one's time. */
  count: z.int().min(1).optional(),
  last_at: instant.optional(),
  /** An OS administrator removed Openkin ("Openkin was removed by an administrator of <device>"). */
  admin_removal: z.literal(true).optional(),
  /** A silence after an approval or a shown parent code (AC3, CC-8): `informational` is then true. */
  after: z.enum(SILENCE_AFTER).optional(),
  informational: z.literal(true).optional(),
};

/** A teen's alert: strict, so an app, a domain, a browser, minutes or a state can't be in it. */
export const alertCategoryDTO = z.strictObject({ tier: z.literal('category'), ...alertBase });
export type AlertCategoryDTO = z.infer<typeof alertCategoryDTO>;

/** An under-13's alert: the app, the minutes, the browser, as stored (protected ones left out). */
export const alertDetailDTO = z.strictObject({
  tier: z.literal('detail'),
  ...alertBase,
  app: z.string().optional(),
  domain: z.string().optional(),
  browser: z.string().optional(),
  minutes: z.int().optional(),
  state: z.enum(EXTENSION_OFF_STATES).optional(),
  /** OK-163b: the kind of the first attempt (never on a teen's alert). */
  attempt: z.enum(STORED_REMOVAL_ATTEMPT_KINDS).optional(),
});
export type AlertDetailDTO = z.infer<typeof alertDetailDTO>;

export const alertDTO = z.discriminatedUnion('tier', [alertDetailDTO, alertCategoryDTO]);
export type AlertDTO = z.infer<typeof alertDTO>;

/** At most this many alerts a page (OK-135 AC4: "Show earlier"). */
export const ALERTS_PAGE = 20;

/** Newest first; `next_before` (the last item's id) when there are more. */
export const alertList = z.object({ items: z.array(alertDTO), next_before: uuid.optional() });
export type AlertList = z.infer<typeof alertList>;

/** `GET /v1/family/alerts?child=&before=`: one child's alerts, and the page before an alert. */
export const familyAlertsQuery = z.strictObject({ child: uuid.optional(), before: uuid.optional() });
export type FamilyAlertsQuery = z.infer<typeof familyAlertsQuery>;

// ───────── the words of each alert and notice (code counsel CCc-5) ─────────

/**
 * Every key the bell, the alerts list and the device word for an alert, by kind (CCc-5): the
 * plain `notify.alert.<kind>`, or its variants. The web catalogue is tested against this list,
 * so a new kind or variant fails CI in the lane that adds it instead of reading "Something about
 * Maya needs your attention". `alertMessageKey` is the one rule from an alert to its key.
 */
export const ALERT_MESSAGE_KEYS = {
  request_outcome: ['notify.alert.request_outcome.approve', 'notify.alert.request_outcome.not_now', 'notify.alert.request_outcome.expired'],
  limit_reached: ['notify.alert.limit_reached.app_limit', 'notify.alert.limit_reached.daily_budget'],
  device_silent: ['notify.alert.device_silent', 'notify.alert.device_silent.after_removal_approval', 'notify.alert.device_silent.after_removal_code'],
  device_back: ['notify.alert.device_back'],
  extension_off: ['notify.alert.extension_off'],
  unsupported_browser: ['notify.alert.unsupported_browser'],
  admin_account: ['notify.alert.admin_account'],
  clock_changed: ['notify.alert.clock_changed'],
  age_notice: ['notify.alert.age_notice'],
  /**
   * CCc-4: the family whose device left (its alert is about its own device: `device_id` set) and
   * the family it joined (about the link it approved: no device of its own in the alert).
   */
  device_reenrolled: ['notify.alert.device_reenrolled.left', 'notify.alert.device_reenrolled.joined'],
  removal_attempt: ['notify.alert.removal_attempt', 'notify.alert.removal_attempt.admin_uninstall'],
} as const satisfies Record<AlertKind, readonly string[]>;
export type AlertMessageKey = (typeof ALERT_MESSAGE_KEYS)[AlertKind][number];

/** Every listed alert key, in kind order. */
export const allAlertMessageKeys = (): readonly AlertMessageKey[] => ALERT_KINDS.flatMap((k): readonly AlertMessageKey[] => ALERT_MESSAGE_KEYS[k]);

/**
 * The key of an alert, from a stored row (`{kind, device_id, ...data}`) or its DTO (the same
 * fields, flat): a limit by its rule, an outcome by its decision; an administrator's removal
 * apart from a blocked attempt; a silence after an approval or a shown code (CC-8); a
 * re-enrolment by side (CCc-4).
 */
export function alertMessageKey(a: { kind: string; device_id?: string | null } & Record<string, unknown>): string {
  if (a.kind === 'limit_reached' && typeof a.rule_kind === 'string') return `notify.alert.limit_reached.${a.rule_kind}`;
  if (a.kind === 'request_outcome' && typeof a.decision === 'string') return `notify.alert.request_outcome.${a.decision}`;
  if (a.kind === 'removal_attempt' && a.admin_removal === true) return 'notify.alert.removal_attempt.admin_uninstall';
  if (a.kind === 'device_silent' && typeof a.after === 'string') return `notify.alert.device_silent.after_${a.after}`;
  if (a.kind === 'device_reenrolled') return a.device_id ? 'notify.alert.device_reenrolled.left' : 'notify.alert.device_reenrolled.joined';
  return `notify.alert.${a.kind}`;
}

/** The bell key of each request kind (`notify.request.<kind>`), worded by the web (CCc-5). */
export const REQUEST_MESSAGE_KEYS: readonly string[] = REQUEST_KINDS.map((k) => `notify.request.${k}`);
