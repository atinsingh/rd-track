import { z } from 'zod';
import { WEEKDAYS, familyRulesSchema, type Weekday } from './family';

/**
 * The rules summary facts and the child's transparency document (OK-129; FR-2, FR-7, FR-30,
 * FR-82, FR-77; architecture §3.3 `facts`, §5.2, §5.5 `RuleFactsDTO`, §16.1).
 *
 * - `RuleFactsDTO` is structured: the server's `facts` module builds it once per child, and the
 *   parent's rules summary, the parent's preview and the child's device all carry the same
 *   facts (deep-equal). Each reader gets them rendered in their own language and register.
 * - Every enforcement line is true for the child's devices (REC-5): the websites group names
 *   where each category is enforced (`WEB_COVERAGE`) and the browsers that have the extension
 *   on every one of the child's computers; `admin_account` says some rules can be turned off.
 * - The protection line of each device comes from its **effective** state (the signed switch
 *   and the heartbeat's report; RC14-3), never from its platform and account type alone.
 *
 * Shared fixture: `agent/crates/rd-agent-core/tests/fixtures/transparency.v1.json`.
 */

/** One group per rule kind, in this order (OK-129 AC1). */
export const RULE_FACT_GROUPS = ['daily_budget', 'bedtime', 'school', 'apps', 'apps_always', 'websites', 'asking', 'protected'] as const;
export type RuleFactGroupName = (typeof RULE_FACT_GROUPS)[number];

/** Where each web category is enforced (ADR-0005, R1-13): the family resolver, or Openkin's signed list. */
export const WEB_FACT_CATEGORIES = ['adult', 'malware', 'phishing', 'gambling', 'social'] as const;
export type WebFactCategory = (typeof WEB_FACT_CATEGORIES)[number];
export const WEB_COVERAGE = { adult: 'resolver', malware: 'resolver', phishing: 'resolver', gambling: 'openkin_list', social: 'openkin_list' } as const satisfies Record<
  WebFactCategory,
  'resolver' | 'openkin_list'
>;
/** The categories enforced from Openkin's signed lists: blocked only once the list is in force (OK-1001). */
export const LIST_FACT_CATEGORIES = ['gambling', 'social'] as const satisfies readonly WebFactCategory[];
export type ListFactCategory = (typeof LIST_FACT_CATEGORIES)[number];
/**
 * The web categories in force on the child's computers. None yet: the extension neither sends
 * DNS to the family resolver nor applies a signed list before OK-208, so every category reads
 * "not blocked yet" everywhere (OK-1001). The facts never call a site blocked before it is.
 */
// ponytail: a constant until OK-208; then what every computer's extension reports enforcing.
export const CATEGORIES_IN_FORCE: ReadonlySet<WebFactCategory> = new Set();
/** The browsers the Openkin extension exists for (FR-55; Safari is FR-55c). */
export const WEB_COVERAGE_BROWSERS = ['chrome', 'edge'] as const;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const appId = z.string().min(1).max(220);
const host = z.string().min(1).max(300);
const routineFact = z.strictObject({ name: z.string().min(1).max(60), days: z.array(z.enum(WEEKDAYS)).min(1).max(7), start: hhmm, end: hhmm });
const minutes = z.int().min(0).max(1440);

export const ruleFactGroup = z.discriminatedUnion('group', [
  z.strictObject({ group: z.literal('daily_budget'), minutes: z.strictObject(Object.fromEntries(WEEKDAYS.map((d) => [d, minutes.nullable()])) as Record<Weekday, z.ZodNullable<z.ZodInt>>) }),
  z.strictObject({ group: z.literal('bedtime'), routines: z.array(routineFact).max(10) }),
  /** School, and the homework and custom routines with it (FR-23b): what may be used then. */
  z.strictObject({ group: z.literal('school'), routines: z.array(routineFact.extend({ allow_apps: z.array(appId).max(50) })).max(10) }),
  z.strictObject({ group: z.literal('apps'), blocked: z.array(appId).max(200), limits: z.array(z.strictObject({ app: appId, minutes })).max(100) }),
  z.strictObject({ group: z.literal('apps_always'), apps: z.array(appId).max(400) }),
  z.strictObject({
    group: z.literal('websites'),
    blocked_categories: z.array(z.enum(WEB_FACT_CATEGORIES)).max(WEB_FACT_CATEGORIES.length),
    coverage: z.strictObject({ adult: z.literal('resolver'), malware: z.literal('resolver'), phishing: z.literal('resolver'), gambling: z.literal('openkin_list'), social: z.literal('openkin_list').optional() }),
    /**
     * Minor 2 (OK-1001): categories the parent turned on that aren't in force on the child's
     * computers yet. Never in `blocked_categories`: the facts don't call a site blocked until it is.
     */
    pending_categories: z.array(z.enum(WEB_FACT_CATEGORIES)).max(WEB_FACT_CATEGORIES.length).optional(),
    /** The browsers where the extension is on, on every one of the child's computers. */
    browsers: z.array(z.enum(WEB_COVERAGE_BROWSERS)).max(2),
    safe_search: z.boolean(),
    blocked_domains: z.array(host).max(500),
    allowed_domains: z.array(host).max(1000),
  }),
  z.strictObject({ group: z.literal('asking'), allowed: z.boolean() }),
  /** FR-77: help lines and health sites, always open and private. */
  z.strictObject({ group: z.literal('protected'), always_open: z.literal(true) }),
]);
export type RuleFactGroup = z.infer<typeof ruleFactGroup>;

export const ruleFactsDTO = z.strictObject({
  groups: z.array(ruleFactGroup).max(RULE_FACT_GROUPS.length),
  /** One of the child's computers is an OS administrator account: "Some rules can be turned off on this computer" (FR-82). */
  admin_account: z.boolean(),
});
export type RuleFactsDTO = z.infer<typeof ruleFactsDTO>;

/** What a parent sees of the child's activity, per tier (PRD §5.9; FR-2, FR-5). */
export const PARENT_SEES = ['time_by_app', 'time_by_category', 'screen_time', 'rules', 'devices', 'requests', 'sites', 'youtube_titles', 'blocked_targets', 'blocked_count'] as const;
export type ParentSees = (typeof PARENT_SEES)[number];
/** Every fact a tier may list (`youtube_titles` only where the child's flag is on; `requests` only when asking is on). */
export const CHILD_PARENT_SEES: Record<'detail' | 'category', readonly ParentSees[]> = {
  detail: ['time_by_app', 'screen_time', 'rules', 'devices', 'requests', 'sites', 'youtube_titles', 'blocked_targets'],
  category: ['time_by_category', 'screen_time', 'rules', 'devices', 'requests', 'blocked_count'],
};
/** What no parent ever sees (FR-2); a teen's list starts with apps, sites and videos. */
export const NEVER_SEEN = ['apps_sites_videos', 'messages', 'screens', 'typing', 'pages', 'contacts'] as const;

/** The child's line about removal, by device (FR-7; the keys of `childProtectionLine`). */
export const PROTECTION_LINES = ['child.protection.computer', 'child.protection.android', 'child.protection.ios', 'child.protection.told'] as const;

export const deviceProtectionFact = z.strictObject({
  device_id: z.uuid(),
  name: z.string().min(1).max(200),
  os: z.enum(['windows', 'macos', 'linux', 'android', 'ios']),
  /** The signed switch and the device's own heartbeat report (CC-2). */
  effective: z.enum(['on', 'waiting', 'off', 'unsupported']),
  line: z.enum(PROTECTION_LINES),
  /** An OS admin account: the admin-escape line follows. */
  admin: z.boolean(),
  /** The line(s), in the reader's language. */
  lines: z.array(z.string().min(1).max(300)).min(1).max(2),
});
export type DeviceProtectionFact = z.infer<typeof deviceProtectionFact>;

/**
 * `GET /v1/device/transparency` (the child's home screen, in the child's language) and
 * `GET /v1/family/children/:id/transparency` (the parents' preview, in theirs): one builder.
 * `can_see`, `never_sees`, `summary` and `devices[].lines` are rendered for the reader; the rest
 * are facts. No activity of the child is in it.
 */
export const childTransparencyV1 = z.strictObject({
  child_id: z.uuid(),
  tier: z.enum(['detail', 'category']),
  teen: z.boolean(),
  /** The account holders, by name only (never an email). */
  adults: z.array(z.strictObject({ name: z.string().min(1).max(200) })).max(10),
  /** "What Ana and Marc Moreno can see". */
  title: z.string().min(1).max(300),
  parent_sees: z.array(z.enum(PARENT_SEES)).max(PARENT_SEES.length),
  never_seen: z.array(z.enum(NEVER_SEEN)).max(NEVER_SEEN.length),
  can_see: z.array(z.string().min(1).max(300)).max(20),
  never_sees: z.array(z.string().min(1).max(300)).max(20),
  facts: ruleFactsDTO,
  /** One line per rule, in the reader's language and register. */
  summary: z.array(z.string().min(1).max(500)).max(60),
  devices: z.array(deviceProtectionFact).max(20),
  rules: familyRulesSchema,
});
export type ChildTransparencyV1 = z.infer<typeof childTransparencyV1>;
/** The transparency document as the parent's preview and the web read it (replaces the strings-only DTO). */
export type ChildTransparencyDTO = ChildTransparencyV1;
