/**
 * What a parent (and the child, FR-45) may see, by privacy tier (ADR-0006, OK-105a). Every
 * surface's DTO is a discriminated union on `tier`. The `category` variant — a teen's — has no
 * field that could carry an app, a site, a video title, a browser or a blocked target, at any
 * depth; a type-level test fails compilation if one is added. The server's `visibility` module
 * is the only place that builds these; clients render them and never decide.
 */

export type Tier = 'detail' | 'category';

/** The eight product categories (ADR-0011). */
export const PRODUCT_CATEGORIES = ['social', 'video', 'games', 'school', 'creativity', 'communication', 'browsing', 'other'] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export interface CategoryMinutes {
  category: ProductCategory;
  minutes: number;
}

export interface AppMinutes {
  app_id: string;
  name: string;
  category: ProductCategory;
  minutes: number;
}

export interface SiteVisits {
  domain: string;
  category: ProductCategory;
  /** Null where the browser could not tell time on the site (visits only). */
  minutes: number | null;
  visits: number;
}

export interface VideoView {
  title: string;
  category: ProductCategory;
  minutes: number;
}

export interface BlockedTarget {
  kind: 'site' | 'app';
  target: string;
  count: number;
}

// ───────── Today (one card per child) ─────────

export interface TodayCardDetailDTO {
  tier: 'detail';
  child_id: string;
  date: string;
  used_minutes: number;
  top_apps: AppMinutes[];
}
export interface TodayCardCategoryDTO {
  tier: 'category';
  child_id: string;
  date: string;
  used_minutes: number;
  categories: CategoryMinutes[];
}
export type TodayCardDTO = TodayCardDetailDTO | TodayCardCategoryDTO;

/** What a child's card on Today says whatever the tier (OK-120). No app, site or title here. */
export interface ChildCardCommon {
  display_name: string;
  color: string;
  /** Today's budget in the child's timezone: the weekday's minutes (null = no limit) plus today's bonus. */
  budget: { weekday: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'; minutes: number | null; bonus_minutes: number };
  /** budget + bonus − used across all the child's devices (one shared budget); null = no limit. */
  time_left: number | null;
  state: 'no_devices' | 'paused' | 'routine' | 'limit_reached' | 'normal';
  /** The routine in force (state `routine`), and when it ends. */
  routine: { name: string; until: string } | null;
  paused_until: string | null;
  /** One entry per active device: online if seen within 10 minutes, else when it was last seen. */
  devices_line: { device_id: string; name: string; os: string; online: boolean; last_seen_at: string | null }[];
  /**
   * Whole years, from the birth month and year (the day is never asked for). The server always
   * sends it; optional in the type so the change is additive for clients and their fixtures.
   */
  age?: number;
}
/**
 * A request waiting for an answer, on Today (OK-122, OK-121 follow-up). Under-13: `minutes` (more
 * time), and the child's `note` and `target` (unblock) as asked. Optional fields are left out.
 */
export interface OpenRequestDetailDTO {
  id: string;
  kind: string;
  created_at: string;
  /** The server leaves an absent field out; `null` is allowed in the type for clients' own models. */
  minutes?: number | null;
  note?: string | null;
  target?: string | null;
}
/**
 * A teen's request on Today: the kind and the minutes only. The note and the target could name an
 * app or a site, so this summary surface leaves them out; the Requests screen shows the request
 * as asked (PRD §5.9, `RequestDTO`).
 */
export interface OpenRequestCategoryDTO {
  id: string;
  kind: string;
  created_at: string;
  minutes?: number | null;
}
/** A child's card on Today: `top_apps` (≤ 3) for the detail tier, `categories` (≤ 3) for a teen. */
export type ChildCardDTO =
  | (TodayCardDetailDTO & ChildCardCommon & { open_requests: OpenRequestDetailDTO[] })
  | (TodayCardCategoryDTO & ChildCardCommon & { open_requests: OpenRequestCategoryDTO[] });

/** `GET /v1/family/today` (FR-31). */
export interface TodayDTO {
  /** The parent's local date. */
  date: string;
  family_name: string;
  children: ChildCardDTO[];
}

// ───────── A child's day ─────────

export interface ChildDayDetailDTO {
  tier: 'detail';
  child_id: string;
  date: string;
  total_minutes: number;
  categories: CategoryMinutes[];
  apps: AppMinutes[];
  sites: SiteVisits[];
  videos: VideoView[];
  blocked: BlockedTarget[];
}
export interface ChildDayCategoryDTO {
  tier: 'category';
  child_id: string;
  date: string;
  total_minutes: number;
  categories: CategoryMinutes[];
  /** Blocked attempts are a count only for a teen (FR-44). */
  blocked_count: number;
}
export type ChildDayDTO = ChildDayDetailDTO | ChildDayCategoryDTO;

// ───────── Activity ─────────

export type ActivityRange = 'today' | '7d';

export interface ActivityDetailDTO {
  tier: 'detail';
  child_id: string;
  range: ActivityRange;
  from: string;
  to: string;
  total_minutes: number;
  categories: CategoryMinutes[];
  apps: AppMinutes[];
  sites: SiteVisits[];
  videos: VideoView[];
  blocked: BlockedTarget[];
}
export interface ActivityCategoryDTO {
  tier: 'category';
  child_id: string;
  range: ActivityRange;
  from: string;
  to: string;
  total_minutes: number;
  categories: CategoryMinutes[];
  blocked_count: number;
}
export type ActivityDTO = ActivityDetailDTO | ActivityCategoryDTO;

// ───────── Alerts and in-app notifications (shaped at read, never from stored text) ─────────

export interface AlertDetailDTO {
  tier: 'detail';
  id: string;
  kind: string;
  child_id: string;
  created_at: string;
  rule_kind?: string;
  app?: string;
  domain?: string;
  browser?: string;
  minutes?: number;
  device_name?: string;
}
export interface AlertCategoryDTO {
  tier: 'category';
  id: string;
  kind: string;
  child_id: string;
  created_at: string;
  rule_kind?: string;
  /** A teen's limit alert names the category, never the app or a time (FR-37 v1.2). */
  category?: ProductCategory;
  device_name?: string;
}
export type AlertDTO = AlertDetailDTO | AlertCategoryDTO;

export interface NotificationDetailDTO {
  tier: 'detail';
  id: string;
  kind: string;
  child_id: string | null;
  created_at: string;
  read_at: string | null;
  /** A catalogue key the client renders with `vars` in the reader's language. */
  message_key: string;
  vars: { child_name?: string; app?: string; minutes?: number };
  link: string | null;
}
export interface NotificationCategoryDTO {
  tier: 'category';
  id: string;
  kind: string;
  child_id: string | null;
  created_at: string;
  read_at: string | null;
  message_key: string;
  vars: { child_name?: string; category?: ProductCategory };
  link: string | null;
}
export type NotificationShapedDTO = NotificationDetailDTO | NotificationCategoryDTO;

// ───────── Weekly summary and exports (surfaces arrive in E3/E7; typed now) ─────────

export interface SummaryDetailDTO {
  tier: 'detail';
  child_id: string;
  week: string;
  total_minutes: number;
  categories: CategoryMinutes[];
  apps: AppMinutes[];
}
export interface SummaryCategoryDTO {
  tier: 'category';
  child_id: string;
  week: string;
  total_minutes: number;
  categories: CategoryMinutes[];
}
export type SummaryDTO = SummaryDetailDTO | SummaryCategoryDTO;

export interface FamilyExportDetailDTO {
  tier: 'detail';
  child_id: string;
  activity: ActivityDetailDTO;
}
export interface FamilyExportCategoryDTO {
  tier: 'category';
  child_id: string;
  activity: ActivityCategoryDTO;
}
export type FamilyExportDTO = FamilyExportDetailDTO | FamilyExportCategoryDTO;
