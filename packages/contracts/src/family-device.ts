import { z } from 'zod';
import { WEEKDAYS, familyRulesSchema, type Weekday } from './family';
import { PRODUCT_CATEGORIES } from './visibility';
import { normalized } from './family';
import { REGISTRABLE_DOMAIN, normalizeAppId, normalizeDomain } from './targets';

export { REGISTRABLE_DOMAIN };

/**
 * Device contracts of family mode (architecture §5.3–§5.4). Every device request and every
 * signed payload names its schema (`<name>.v<n>`); within a major version changes are additive
 * only, and clients ignore response fields they don't know.
 */

const iso = z.iso.datetime({ offset: true });
const localDate = z.iso.date();

export const SIGNED_PAYLOAD_TYPES = ['family-rules', 'category-map', 'signed-list', 'key-rotation', 'lifecycle'] as const;

/**
 * The signed payload of `GET /v1/device/family-rules` (OK-113, ADR-0008): everything the child's
 * device enforces and shows, offline included. Decoded from `payload_b64`; the device verifies
 * the Ed25519 signature over those exact bytes with its pinned key set before parsing.
 */
export const familyRulesPayloadV1 = z.strictObject({
  type: z.literal('family-rules'),
  schema: z.literal('family-rules.v1'),
  organization_id: z.uuid(),
  child_id: z.uuid(),
  device_id: z.uuid(),
  /** The family's policy revision; devices refuse one below their floor. */
  revision: z.int().min(0),
  issued_at: iso,
  /** issued_at + 8 days: past it the device is stale (ADR-0008, R2-6). */
  not_after: iso,
  server_time: iso,
  lifecycle: z.strictObject({ state: z.enum(['active', 'ending', 'ended', 'paused']), ends_at: iso.optional(), reason: z.string().max(40).optional() }),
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
});
export type FamilyRulesPayloadV1 = z.infer<typeof familyRulesPayloadV1>;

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

/** Never collected (FR-6, NFR-1): a body naming any of these is refused with `forbidden_field`. */
export const NEVER_COLLECTED_KEYS = ['url', 'content', 'message', 'keystrokes'] as const;

const category = z.enum(PRODUCT_CATEGORIES);
const minutes = z.int().min(0).max(1440);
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

export const usageDayV1 = z.strictObject({
  local_date: localDate,
  /** Screen time that day on this device, protected time excluded. */
  total_minutes: minutes,
  categories: z.array(z.strictObject({ category, minutes })).max(8).default([]),
  /** Detail tier only: dropped for a teen before any SQL. */
  apps: z.array(z.strictObject({ app_id: appId, name: z.string().min(1).max(200), category: category.optional(), minutes })).max(500).optional(),
  sites: z.array(z.strictObject({ domain, category: category.optional(), minutes: minutes.nullable().default(null), visits: z.int().min(0).max(100_000) })).max(1000).optional(),
  /** Detail tier, and only where titles are on for the child's jurisdiction (LQ-2). */
  videos: z.array(z.strictObject({ title: z.string().min(1).max(200), category: category.optional(), minutes, started_at: iso })).max(200).optional(),
  /** A teen's device sends no target: `{kind, count}`. */
  blocked: z.array(blockedAttempt).max(500).optional(),
  /** Limit events (alerts are OK-133); a teen's may not name an app or a domain. */
  limit_events: z
    .array(z.strictObject({ rule: z.string().max(40), rule_index: z.int().min(0).max(1000).optional(), revision: z.int().min(0), at: iso, app_id: appId.optional(), domain: domain.optional() }))
    .max(200)
    .optional(),
  /** FR-70: iOS DeviceActivity threshold events (totals-only clients). */
  threshold_events: z.array(z.strictObject({ event: z.string().max(40), at: iso })).max(50).optional(),
  ios_thresholds: z.array(z.strictObject({ event: z.string().max(40), at: iso })).max(50).optional(),
});
export type UsageDayV1 = z.infer<typeof usageDayV1>;

export const usageV1 = z.strictObject({
  schema: z.literal('usage.v1'),
  sent_at: iso,
  days: z
    .array(usageDayV1)
    .min(1)
    .max(9)
    .refine((days) => new Set(days.map((d) => d.local_date)).size === days.length, 'each local_date at most once'),
});
export type UsageV1 = z.infer<typeof usageV1>;

export interface UsageResponse {
  accepted_days: number;
  /** Days refused whole (out of the date window); the others were stored. */
  rejected_days: { local_date: string; code: 'date_window' }[];
  /** Rows stored, by kind (never what was dropped). */
  stored: { categories: number; apps: number; sites: number; videos: number; blocked: number };
  server_time: string;
}
