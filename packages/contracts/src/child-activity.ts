import { z } from 'zod';
import { WEEKDAYS } from './family';
import { PRODUCT_CATEGORIES } from './visibility';

/**
 * A child's day (OK-130, FR-32) and activity (OK-136, FR-43, FR-44) as the parents read them,
 * unions on `tier` (ADR-0006). The `category` variant — a teen's — has no key that could carry
 * an app, a site, a title, a browser or a blocked target, at any depth (the OK-105a type-level
 * test, and `.strict()` here). The server's `visibility` module is the only builder.
 */

const category = z.enum(PRODUCT_CATEGORIES);
const minutes = z.int().min(0);
const instant = z.iso.datetime({ offset: true });

/** One of the child's devices: online if seen within 10 minutes, else when last seen. */
export const childDeviceLine = z.strictObject({
  device_id: z.uuid(),
  name: z.string().min(1).max(200),
  os: z.string().min(1).max(20),
  online: z.boolean(),
  last_seen_at: instant.nullable(),
});
export type ChildDeviceLine = z.infer<typeof childDeviceLine>;

/** That day's budget in the child's timezone: the weekday's minutes (null = no limit) and that day's bonus. */
export const dayBudget = z.strictObject({ weekday: z.enum(WEEKDAYS), minutes: z.int().min(0).max(1440).nullable(), bonus_minutes: minutes });

export const categoryMinutes = z.strictObject({ category, minutes });

/** How a rule applies to an app ("Limit 1 h 30 a day", "Always allowed", "Blocked"); null for none. */
export const appRuleNote = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('limit'), minutes: z.int().min(0).max(1440) }),
  z.strictObject({ kind: z.literal('always_allowed') }),
  z.strictObject({ kind: z.literal('blocked') }),
]);
export type AppRuleNote = z.infer<typeof appRuleNote>;

const dayBase = {
  child_id: z.uuid(),
  /** The child's local date the day is. */
  date: z.iso.date(),
  /** Screen time that day across the child's devices, in minutes. */
  screen_time: minutes,
  budget: dayBudget,
  categories: z.array(categoryMinutes).max(8),
  devices: z.array(childDeviceLine).max(20),
};

export const childDayDetailDTO = z.strictObject({
  tier: z.literal('detail'),
  ...dayBase,
  /** Apps used that day, most used first, each with its rule note (FR-32). */
  apps: z.array(z.strictObject({ app_id: z.string().min(1).max(220), name: z.string().min(1).max(200), category, minutes, rule_note: appRuleNote.nullable() })).max(300),
});

/** A teen's rules on their day: which categories have an app limit, and how many apps are blocked or always allowed. */
export const teenDayRules = z.strictObject({
  limits: z.array(z.strictObject({ rule_kind: z.literal('app_limit'), category })).max(8),
  blocked_count: minutes,
  always_allowed_count: minutes,
});

export const childDayCategoryDTO = z.strictObject({
  tier: z.literal('category'),
  ...dayBase,
  rules: teenDayRules,
});

export const childDayDTO = z.discriminatedUnion('tier', [childDayDetailDTO, childDayCategoryDTO]);
export type ChildDayDetailDTO = z.infer<typeof childDayDetailDTO>;
export type ChildDayCategoryDTO = z.infer<typeof childDayCategoryDTO>;
export type ChildDayDTO = z.infer<typeof childDayDTO>;

/** Days a parent can go back (FR-8: usage is kept 30 days). */
export const CHILD_DAY_PAST_DAYS = 30;

/** `GET /v1/family/children/:id/day?date=`: no date is the child's local today. */
export const childDayQuery = z.strictObject({ date: z.iso.date().optional() });
