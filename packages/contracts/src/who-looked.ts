import { z } from 'zod';

/**
 * "Who looked" (OK-132; FR-47, NFR-9; architecture §4.3 `view_log`, §5.2, §5.3, §6.5).
 *
 * - A parent's view of a child's day (OK-129), activity (OK-136) or alerts (OK-133) writes one
 *   `view_log` row per viewer, child and surface per `VIEW_BUCKET_MS` (the first view opens the
 *   window), and an audit row. Location joins with R2.
 * - `GET /v1/family/children/:id/views` (the parents; child settings, OK-158) and
 *   `GET /v1/device/views` (the child's device) return the same `WhoLookedList`, newest first,
 *   the last 90 days: the views, and the changes made to the child's profile (field names
 *   only, never their values). Being watched is never secret.
 *
 * Shared fixture: `agent/crates/rd-agent-core/tests/fixtures/who-looked.v1.json`.
 */

export const VIEW_SURFACES = ['day', 'activity', 'alerts', 'location'] as const;
export type ViewSurface = (typeof VIEW_SURFACES)[number];

/** One row per viewer, child and surface per 10 minutes (FR-47). */
export const VIEW_BUCKET_MS = 10 * 60_000;
/** The list's horizon: `view_log` is kept 90 days (OK-148). */
export const VIEWS_DAYS = 90;

const instant = z.iso.datetime({ offset: true });

export const whoLookedView = z.strictObject({
  kind: z.literal('view'),
  /** The parent's display name ("Ana looked at your day at 16:07"). */
  viewer_name: z.string().min(1).max(200),
  surface: z.enum(VIEW_SURFACES),
  at: instant,
});

/** A profile change (`family.child_updated`, `profile.downgrade_applied`): which fields, never the values. */
export const whoLookedChange = z.strictObject({
  kind: z.literal('change'),
  field_names: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(20),
  at: instant,
});

export const whoLookedItem = z.discriminatedUnion('kind', [whoLookedView, whoLookedChange]);
export type WhoLookedItem = z.infer<typeof whoLookedItem>;

export const whoLookedList = z.object({ child_id: z.uuid(), items: z.array(whoLookedItem) });
export type WhoLookedList = z.infer<typeof whoLookedList>;
