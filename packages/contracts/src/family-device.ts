import { z } from 'zod';
import { WEEKDAYS, familyRulesSchema, type Weekday } from './family';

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
