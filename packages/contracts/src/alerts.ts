import { z } from 'zod';
import { REQUEST_KINDS } from './device-requests';
import { EXTENSION_BROWSERS } from './heartbeat';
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
  device_silent: { detail: empty, category: empty },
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
} as const satisfies Record<AlertKind, { detail: z.ZodType; category: z.ZodType }>;

/** The keys the category form of a stored row keeps (the read of a detail row after a teen switch). */
export const ALERT_CATEGORY_KEYS: Readonly<Record<AlertKind, readonly string[]>> = {
  request_outcome: ['request_id', 'request_kind', 'decision', 'by'],
  limit_reached: ['rule_kind', 'category'],
  device_silent: [],
  device_back: [],
  extension_off: [],
  unsupported_browser: [],
  admin_account: [],
  clock_changed: ['skew_s'],
  age_notice: ['notice', 'age'],
  device_reenrolled: ['device_name'],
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
