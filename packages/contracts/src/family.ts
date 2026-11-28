import { z } from 'zod';
import { uuid } from './events';
import { normalizeAppId, normalizeDomain } from './targets';
import type { RuleFactsDTO } from './transparency';
import { childLanguage, ianaTimezone, type ChildPrivacyDTO, type FamilyPreferencesDTO, type PendingChangeDTO, type TimezoneFromDTO } from './family-children';

/**
 * Family (docs/design/08-family-plan.md): transparent parental controls built on Track.
 *
 * A family is an organization with `kind = 'family'`. Parents are `org_admin`. Each child is a
 * user with `org_role = 'child'`: no sign-in, an address no email is ever sent to, and a
 * `child_profiles` row (birth month, region). Devices connect to a child, so usage, retention
 * and erasure work as they do for employees.
 *
 * Family rules are their own document: a family default plus per-child overrides. Each field
 * of a child's document replaces the default's; anything neither sets falls back to
 * `FAMILY_RULE_DEFAULTS`. Devices get the resolved rules signed, like a policy.
 */

export const ORG_KINDS = ['business', 'family'] as const;
export type OrgKind = (typeof ORG_KINDS)[number];

/** Children above this many per family are refused (the family plan's ceiling). */
export const MAX_CHILDREN = 5;

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24-hour');
/** Minutes of screen time a day; null = no daily limit that day. */
const budget = z.int().min(0).max(1440).nullable();
/** A string normalised by `fn`, or a validation issue (CR1-1, counsel F3: one normaliser). */
export function normalized(fn: (s: string) => string | null, message: string, max: number) {
  return z
    .string()
    .max(max)
    .transform((s, ctx) => {
      const v = fn(s);
      if (v === null) {
        ctx.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
      return v;
    });
}
/** An app as the platform names it: a macOS bundle id, a Windows .exe, an Android package (lower case). */
const appId = normalized(normalizeAppId, 'an app id such as com.example.app', 220);
/** A bare host (lower case, A-labels, no trailing dot); never a URL. */
const hostname = normalized(normalizeDomain, 'a domain such as example.com', 300);

export const ROUTINE_KINDS = ['bedtime', 'school', 'homework', 'custom'] as const;
/** OK-127 AC3: the refusal of a routine whose end equals its start (the screen says it in the reader's language). */
export const ROUTINE_SAME_TIMES = 'The routine needs an end time different from its start.';
export type RoutineKind = (typeof ROUTINE_KINDS)[number];

/**
 * A routine: on these days between `start` and `end` (crossing midnight when end ≤ start),
 * only `allow_apps` may be used (and calls, which no rule ever blocks).
 */
export const routineSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/),
    kind: z.enum(ROUTINE_KINDS),
    name: z.string().trim().min(1).max(60),
    days: z.array(z.enum(WEEKDAYS)).min(1).max(7),
    start: hhmm,
    end: hhmm,
    allow_apps: z.array(appId).max(50).default([]),
  })
  // OK-127 AC3: a routine of no length (or of a whole day) is a mistake, never a rule.
  .refine((r) => r.start !== r.end, { path: ['end'], message: ROUTINE_SAME_TIMES });
export type Routine = z.infer<typeof routineSchema>;

const dailyBudgetShape = Object.fromEntries(WEEKDAYS.map((d) => [d, budget])) as Record<Weekday, typeof budget>;
/** Sites a parent can list as blocked, and as always allowed (FR-26). */
export const MAX_DOMAINS = 500;
const webShape = {
  /** Adult sites (the family DNS resolver's category, ADR-0005). */
  block_adult: z.boolean(),
  /** Forces SafeSearch and YouTube Restricted Mode. */
  safe_search: z.boolean(),
  blocked_domains: z.array(hostname).max(MAX_DOMAINS),
  /** Always allowed, even when a category would block them (school sites). */
  allowed_domains: z.array(hostname).max(MAX_DOMAINS),
  // OK-128 (FR-26, ADR-0005 R1-13): each category on its own; `family-rules.v1` minor 1.
  /** Malware sites (the family resolver). */
  block_malware: z.boolean(),
  /** Phishing sites (the family resolver). */
  block_phishing: z.boolean(),
  /** Gambling sites (Openkin's signed `gambling` list: the resolver has no such category). */
  block_gambling: z.boolean(),
  /** Social media sites (Openkin's signed `social` list, minor 2, OK-1001). Off unless a parent turns it on. */
  block_social: z.boolean(),
};
/**
 * The categories added in minor 1 read as "blocked" in a document written before them. Social
 * (minor 2) reads as "not blocked": an old document must not start blocking a child's apps.
 */
const WEB_CATEGORY_DEFAULTS = {
  block_malware: z.boolean().default(true),
  block_phishing: z.boolean().default(true),
  block_gambling: z.boolean().default(true),
  block_social: z.boolean().default(false),
};
/** The web categories a parent toggles, and where each is enforced (the rules facts name the source). */
export const WEB_CATEGORIES = [
  { key: 'block_adult', source: 'resolver' },
  { key: 'block_malware', source: 'resolver' },
  { key: 'block_phishing', source: 'resolver' },
  { key: 'block_gambling', source: 'openkin_list' },
  { key: 'block_social', source: 'openkin_list' },
] as const;
export type WebCategoryKey = (typeof WEB_CATEGORIES)[number]['key'];

export const familyRulesSchema = z.strictObject({
  /** Screen time a day across all devices. */
  daily_budget: z.strictObject(dailyBudgetShape),
  routines: z.array(routineSchema).max(10),
  /** Never allowed. */
  blocked_apps: z.array(appId).max(200),
  /** Allowed even in a routine or past the budget (FR-25; OK-112). */
  always_allowed_apps: z.array(appId).max(200),
  /** Minutes a day per app, within the daily budget. */
  app_limits: z.array(z.strictObject({ app: appId, minutes: z.int().min(0).max(1440) })).max(100),
  web: z.strictObject({ ...webShape, ...WEB_CATEGORY_DEFAULTS }),
  /** Everything but calls is paused until then. */
  pause_until: z.iso.datetime({ offset: true }).nullable(),
  /** The child may ask for more time from their device. */
  allow_requests: z.boolean(),
});
export type FamilyRules = z.infer<typeof familyRulesSchema>;

/**
 * A stored document: any subset of the fields. `daily_budget` and `web` are resolved one
 * sub-field at a time (OK-112), so a document may set only some weekdays or web settings.
 */
export const partialFamilyRulesSchema = familyRulesSchema.extend({
  daily_budget: z.strictObject(dailyBudgetShape).partial(),
  web: z.strictObject(webShape).partial(),
}).partial();
export type PartialFamilyRules = z.infer<typeof partialFamilyRulesSchema>;
export const FAMILY_RULE_FIELDS = Object.keys(familyRulesSchema.shape) as (keyof FamilyRules)[];

/** What applies when neither the family nor the child sets a field: generous, safe web. */
export const FAMILY_RULE_DEFAULTS: FamilyRules = {
  daily_budget: { mon: 120, tue: 120, wed: 120, thu: 120, fri: 180, sat: 240, sun: 240 },
  routines: [{ id: 'bedtime', kind: 'bedtime', name: 'Bedtime', days: [...WEEKDAYS], start: '21:00', end: '07:00', allow_apps: [] }],
  blocked_apps: [],
  always_allowed_apps: [],
  app_limits: [],
  web: { block_adult: true, safe_search: true, blocked_domains: [], allowed_domains: [], block_malware: true, block_phishing: true, block_gambling: true, block_social: false },
  pause_until: null,
  allow_requests: true,
};

export type RuleSource = 'child' | 'family' | 'default';

/** The fields resolved one sub-field at a time, and their sub-fields. */
const NESTED = { daily_budget: WEEKDAYS as readonly string[], web: Object.keys(webShape) } as const;
type NestedField = keyof typeof NESTED;
/** `daily_budget.<weekday>`, `web.<setting>`, or a top-level field that is replaced whole. */
export type RuleSourceKey = Exclude<keyof FamilyRules, NestedField> | `daily_budget.${Weekday}` | `web.${keyof typeof webShape}`;
export const RULE_SOURCE_KEYS: RuleSourceKey[] = FAMILY_RULE_FIELDS.flatMap((f) =>
  f in NESTED ? NESTED[f as NestedField].map((k) => `${f}.${k}` as RuleSourceKey) : [f as RuleSourceKey],
);

/** An approved request (OK-123): unioned into the resolved rules, never written into a document. */
export interface RuleGrantInput {
  kind: 'domain' | 'app';
  target: string;
}

export interface ResolvedFamilyRules {
  rules: FamilyRules;
  /** Where each field (or sub-field of `daily_budget` and `web`) came from. */
  sources: Record<RuleSourceKey, RuleSource>;
}

/**
 * The child's document wins over the family's, which wins over the defaults — field by field,
 * and for `daily_budget` and `web` sub-field by sub-field. Active grants are then unioned into
 * `web.allowed_domains` (domains) and `always_allowed_apps` (apps).
 */
export function resolveFamilyRules(family: PartialFamilyRules | null, child: PartialFamilyRules | null, grants: readonly RuleGrantInput[] = []): ResolvedFamilyRules {
  const rules = { ...FAMILY_RULE_DEFAULTS, daily_budget: { ...FAMILY_RULE_DEFAULTS.daily_budget }, web: { ...FAMILY_RULE_DEFAULTS.web } } as unknown as Record<string, unknown>;
  const sources = {} as Record<RuleSourceKey, RuleSource>;
  for (const f of FAMILY_RULE_FIELDS) {
    if (f in NESTED) {
      const out = rules[f] as Record<string, unknown>;
      for (const k of NESTED[f as NestedField]) {
        const c = (child?.[f] as Record<string, unknown> | undefined)?.[k];
        const m = (family?.[f] as Record<string, unknown> | undefined)?.[k];
        const key = `${f}.${k}` as RuleSourceKey;
        if (c !== undefined) [out[k], sources[key]] = [c, 'child'];
        else if (m !== undefined) [out[k], sources[key]] = [m, 'family'];
        else sources[key] = 'default';
      }
    } else if (child && child[f] !== undefined) [rules[f], sources[f as RuleSourceKey]] = [child[f], 'child'];
    else if (family && family[f] !== undefined) [rules[f], sources[f as RuleSourceKey]] = [family[f], 'family'];
    else sources[f as RuleSourceKey] = 'default';
  }
  // A copy: the stored documents (and their arrays) are never changed by a grant.
  const r = JSON.parse(JSON.stringify(rules)) as FamilyRules;
  for (const g of grants) {
    const list = g.kind === 'domain' ? r.web.allowed_domains : r.always_allowed_apps;
    if (!list.includes(g.target)) list.push(g.target);
  }
  return { rules: r, sources };
}

/** An app that is both blocked and always allowed (422 `rule_conflict`), or null. */
export function ruleConflict(rules: Pick<FamilyRules, 'blocked_apps' | 'always_allowed_apps'>): string | null {
  return rules.blocked_apps.find((a) => rules.always_allowed_apps.includes(a)) ?? null;
}

// ───────────────────────── ages ─────────────────────────

/** Where the child lives, for the age at which they count as a teen (Québec: 14). */
export const FAMILY_REGIONS = ['CA', 'CA-QC', 'US', 'GB', 'EU', 'OTHER'] as const;
export type FamilyRegion = (typeof FAMILY_REGIONS)[number];

export function teenAge(region: FamilyRegion): number {
  return region === 'CA-QC' ? 14 : 13;
}

/**
 * Where a child lives, as an ISO 3166-1 country or 3166-2 subdivision code (`CA`, `CA-QC`),
 * plus `EU` and `ZZ` (the defaults) as fallbacks. The server's `jurisdiction_rules` table holds
 * the teen age and flags per code, with a fallback chain (`CA-QC → CA`, `FR → EU → ZZ`).
 */
export const JURISDICTION_CODE = /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/;

/** The legacy `region` field (API v1) as a jurisdiction: `OTHER` means the defaults, `ZZ`. */
export function regionToJurisdiction(region: FamilyRegion): string {
  return region === 'OTHER' ? 'ZZ' : region;
}

/** A jurisdiction as the legacy `region` field: the codes it had, else `OTHER`. */
export function jurisdictionToRegion(code: string): FamilyRegion {
  return (FAMILY_REGIONS as readonly string[]).includes(code) && code !== 'OTHER' ? (code as FamilyRegion) : 'OTHER';
}

/** The calendar day (YYYY-MM-DD) that `at` falls on in `tz`: where the tier boundary is compared. */
export function localDateOf(at: Date, tz: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}`;
}

/** Whole years from the first of the birth month (the day is never asked for). */
export function ageOn(birthYear: number, birthMonth: number, on: Date): number {
  const y = on.getUTCFullYear() - birthYear;
  return on.getUTCMonth() + 1 >= birthMonth ? y : y - 1;
}

/** Children only: a profile is refused, and ends, at 18. */
export const ADULT_AGE = 18;

/** The first day of the month the child turns 18 (UTC), as YYYY-MM-DD. */
export function adultOn(birthYear: number, birthMonth: number): string {
  return `${birthYear + ADULT_AGE}-${String(birthMonth).padStart(2, '0')}-01`;
}

// ───────────────────────── wire ─────────────────────────

const birthYear = z.int().min(1900).max(2100);
const birthMonth = z.int().min(1).max(12);
export const CHILD_COLORS = ['amber', 'teal', 'rose', 'sky', 'lime', 'violet'] as const;

/** Where the child lives (OK-140 AC2): an ISO 3166-1 or 3166-2 code, `CA`, `CA-QC`, `FR`. */
const jurisdictionCode = z.string().regex(JURISDICTION_CODE, 'an ISO 3166 code such as CA or CA-QC');

/**
 * `POST /v1/family/children` (FR-13, OK-140). Where the child lives is `jurisdiction` (an ISO
 * code); the API v1 `region` is still accepted, and one of the two is required. `language`
 * defaults to the parent's and `timezone` to the family's. There is no birth day field: a
 * `birth_day` is refused like any unknown key.
 */
export const childCreate = z
  .strictObject({
    display_name: z.string().trim().min(1).max(60),
    birth_year: birthYear,
    birth_month: birthMonth,
    region: z.enum(FAMILY_REGIONS).optional(),
    jurisdiction: jurisdictionCode.optional(),
    language: childLanguage.optional(),
    timezone: ianaTimezone.optional(),
    color: z.enum(CHILD_COLORS).default('amber'),
  })
  .refine((c) => c.region !== undefined || c.jurisdiction !== undefined, { message: 'jurisdiction is required', path: ['jurisdiction'] });
/**
 * Every field optional, and none defaulted (a PATCH never resets the colour). A `timezone` edit
 * waits for the next local midnight of the old zone (CCb-7); the other fields apply at once.
 */
export const childUpdate = z
  .strictObject({
    display_name: z.string().trim().min(1).max(60),
    birth_year: birthYear,
    birth_month: birthMonth,
    region: z.enum(FAMILY_REGIONS),
    jurisdiction: jurisdictionCode,
    language: childLanguage,
    timezone: ianaTimezone,
    color: z.enum(CHILD_COLORS),
  })
  .partial();

/** Replaces a family's or a child's rule document (null fields are not allowed: omit them). */
export const familyRulesPut = z.strictObject({
  rules: partialFamilyRulesSchema,
  /** The document's version the editor started from; a stale one is refused (409, OK-112). */
  version: z.int().min(0),
});

export const familySignupFields = z.strictObject({
  kind: z.enum(ORG_KINDS).default('business'),
});

export interface ChildDTO {
  id: string;
  display_name: string;
  birth_year: number;
  birth_month: number;
  region: FamilyRegion;
  /** ISO 3166-1/-2 code (OK-104); `region` is kept for API v1 clients. */
  jurisdiction: string;
  color: (typeof CHILD_COLORS)[number];
  age: number;
  /** In the category (teen) tier today, from `category_tier_from` in the child's timezone. */
  teen: boolean;
  /** YYYY-MM-DD: the first day of the teen month, the one tier boundary (ADR-0006). */
  category_tier_from: string;
  /** YYYY-MM-DD: the profile ends then. */
  adult_on: string;
  devices: number;
  created_at: string;
  /** The child's language (FR-13): a locale, the parent's when none was chosen (OK-140). */
  language: string;
  /** The child's IANA time zone now: their budget day is 00:00–24:00 in it (FR-13). */
  timezone: string;
  /** A time zone edit waiting for the next local midnight of the old zone (CCb-7); null when none. */
  timezone_from: TimezoneFromDTO | null;
  /** Privacy by default (NFR-18 (e), OK-140 AC5). */
  privacy: ChildPrivacyDTO;
  /** A downgrading edit waiting to apply (OK-142a): the field names only; absent or null when none. */
  pending_change?: PendingChangeDTO | null;
}

/** The kinds of device a parent can connect (OK-145, FR-17), in the board's order of the screen. */
export const CONNECT_PLATFORMS = ['computer', 'android', 'ios', 'chromebook'] as const;
export type ConnectPlatform = (typeof CONNECT_PLATFORMS)[number];
/** From `config_flags` `platform_availability`: "Coming soon" and "Coming later" are labels, not a release. */
export const PLATFORM_STATES = ['available', 'coming_soon', 'coming_later'] as const;
export type PlatformState = (typeof PLATFORM_STATES)[number];
export type PlatformAvailability = Record<ConnectPlatform, PlatformState>;

/** `GET /v1/family` (OK-108 AC4): the family header. Parents by name only. */
export interface FamilyHeaderDTO {
  name: string;
  parents: { name: string }[];
  children: { id: string; display_name: string }[];
  /** `none` until a parent starts consent; devices connect only when `verified` (FR-79). */
  consent: { status: 'none' | 'pending' | 'verified' | 'rejected' | 'revoked'; methods: string[] };
  /** The reading parent's notification preferences (NFR-18 (e), OK-140 AC5): web push off, email for requests and alerts only. */
  preferences: FamilyPreferencesDTO;
  /** Which kinds of device can connect now (OK-145 AC1): `config_flags`, so no deploy changes it. */
  platforms: PlatformAvailability;
}

/** A help line or health site that stays open and private for the family's children (FR-77). */
export interface ProtectedResourceDTO {
  /** In the reader's language. */
  name: string;
  kind: 'crisis' | 'health' | 'sexual_health' | 'lgbtq_youth';
  domain: string | null;
  app_id: string | null;
  phone: string | null;
}

export interface FamilyRulesDTO {
  /** null for the family's own document. */
  child_id: string | null;
  /** What this document sets (the editor's state). */
  document: PartialFamilyRules;
  /** The result for the child (for the family document: what a child with no overrides gets). */
  resolved: FamilyRules;
  sources: Record<RuleSourceKey, RuleSource>;
  /** This document's version (optimistic concurrency, OK-112); 0 before it is first saved. */
  version: number;
  /** Active grants from answered requests, listed apart from the document (child only). */
  grants: RuleGrantDTO[];
  /** The family's policy revision (what devices hold). */
  revision: number;
  /** A child's document only (OK-129): the rule facts, the same the child's device shows (FR-30). */
  facts?: RuleFactsDTO;
  /** Those facts as lines, in the parent's language ("Your children see these rules on their devices"). */
  summary?: string[];
  updated_at: string | null;
  /** The first name of the parent who saved this document last; null before the first save (OK-114 AC4). */
  updated_by_name: string | null;
}

export interface RuleGrantDTO {
  id: string;
  kind: 'domain' | 'app';
  target: string;
  request_id: string | null;
  created_at: string;
}

export interface ChildTodayDTO {
  child_id: string;
  /** The child's local date, YYYY-MM-DD. */
  date: string;
  /** Screen time so far today, in minutes, across their devices. */
  used_minutes: number;
  /** Today's budget; null = no limit today. */
  budget_minutes: number | null;
  /** Most used apps today. */
  apps: { name: string; minutes: number }[];
  /** The routine in force now, if any. */
  routine_now: { name: string; until: string } | null;
  paused_until: string | null;
  devices: { id: string; name: string; os: string; last_seen_at: string | null; online: boolean }[];
}

// What the child's own app shows ("what my parent can see") is `ChildTransparencyDTO` in transparency.ts (OK-129).

/** `GET /v1/device/family-rules`: signed like the device policy (same key, same envelope). */
export interface FamilyRulesResponse {
  payload_b64: string;
  signature_b64: string;
  key_id: string;
}

export const childIdParam = z.object({ id: uuid });
