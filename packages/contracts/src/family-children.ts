import { z } from 'zod';
import { LOCALES } from './locale';

/**
 * Adding, editing and removing a child (OK-140, OK-144a; FR-13, FR-14, NFR-18 (e)), and the
 * privacy defaults a new family and a new child start from. Kept apart from `family.ts` so the
 * add-a-child wire shapes and their defaults are reviewed in one place; `childCreate` and
 * `childUpdate` (family.ts) take their new fields from here.
 */

/** A child's language (FR-13): one of the app's locales; the parent's when not given. */
export const childLanguage = z.enum(LOCALES);

/**
 * An IANA time zone the runtime knows (`America/Toronto`, `Europe/Paris`, `UTC`). The budget day
 * is 00:00–24:00 in the child's zone (FR-13, R1-15), so an unknown zone is refused (400), never
 * stored. Only the name is checked here; the API checks again at write time.
 */
export const ianaTimezone = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/, 'an IANA time zone such as America/Toronto')
  .refine((tz) => isKnownTimezone(tz), 'an IANA time zone such as America/Toronto');

export function isKnownTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** What `DELETE /v1/family/children/:id` takes (OK-144a AC1, AC7): the child's name, typed by the parent. */
export const childRemove = z.strictObject({
  confirm_name: z.string().min(1).max(60),
});

/**
 * A pending time zone (CCb-7): an edit takes effect at the next local midnight of the old zone,
 * so a day is never cut short or doubled. Bonuses, usage and requests keep the `local_date` they
 * were stored with. Null when no change is waiting.
 */
export interface TimezoneFromDTO {
  tz: string;
  /** ISO 8601 (UTC): the next midnight in the zone the child had when the edit was made. */
  effective_at: string;
}

// ───────────── privacy by default (NFR-18 (e), Law 25 s.9.1; OK-140 AC5) ─────────────

/**
 * The family emails a parent can turn on or off. Everything else a parent is emailed is a
 * security or legal notice (sign-in, consent, removal protection, deletion certificate), which is
 * not a preference. A new parent gets email only for requests and for "needs attention" (tamper
 * and device alerts); the rest is off until they turn it on.
 */
export const FAMILY_EMAIL_PREFERENCES = ['new_request', 'needs_attention', 'weekly_summary'] as const;
export type FamilyEmailPreference = (typeof FAMILY_EMAIL_PREFERENCES)[number];
export const FAMILY_EMAIL_PREFERENCE_DEFAULTS: Readonly<Record<FamilyEmailPreference, boolean>> = {
  new_request: true,
  needs_attention: true,
  weekly_summary: false,
};

/**
 * A parent's notification preferences (NFR-18 (e)): web push off, email as above. There is no
 * setting for "who looked" (FR-47): it is always on, so no field, column or flag can turn it off.
 */
export const familyPreferencesSchema = z.strictObject({
  web_push: z.boolean(),
  email: z.strictObject(Object.fromEntries(FAMILY_EMAIL_PREFERENCES.map((k) => [k, z.boolean()])) as Record<FamilyEmailPreference, z.ZodBoolean>),
});
export type FamilyPreferencesDTO = z.infer<typeof familyPreferencesSchema>;

export const FAMILY_PREFERENCE_DEFAULTS: FamilyPreferencesDTO = { web_push: false, email: { ...FAMILY_EMAIL_PREFERENCE_DEFAULTS } };

/** A new child's privacy settings: location sharing off; YouTube titles only where the jurisdiction's flag is on. */
export interface ChildPrivacyDTO {
  location_sharing: boolean;
  youtube_titles: boolean;
}
export const CHILD_LOCATION_SHARING_DEFAULT = false;

/** A key that would let someone turn "who looked" off: never allowed in a family or child shape (OK-140 AC5). */
export const WHO_LOOKED_SETTING = /who_?looked|view_?log|views?_(enabled|off|visible|hidden)|hide_views/i;

// ───────── Downgrade protection (OK-142a, FR-4, E14) ─────────

/** The fields that move a child's teen boundary: an edit of one that would make a teen detail tier waits. */
export const PENDING_CHANGE_FIELDS = ['birth_year', 'birth_month', 'jurisdiction'] as const;
export type PendingChangeField = (typeof PENDING_CHANGE_FIELDS)[number];

/** The catalogue key of "This change makes Sam's settings less private. Sam will be told, and it takes effect 7 days after Sam's device shows it." */
export const DOWNGRADE_PENDING_KEY = 'family.downgrade.pending';

/**
 * What the parents read about a held downgrade (OK-143, PRD E14): until a device of the child shows
 * the notice, "Waiting for Sam's device to show this change." (`{name}`); then "This change takes
 * effect on <date>, whether or not Sam says they've read it." (`{name}`, `{date}`).
 */
export const DOWNGRADE_STATUS_KEYS = { waiting: 'family.downgrade.waiting_for_device', scheduled: 'family.downgrade.takes_effect' } as const;

/**
 * Why a change is held (Batch 2b gate, CCc-2): `parent_edit`, a parent's edit (OK-142a), which a
 * parent may withdraw; `tombstone`, a removed teen's computer bound again within 90 days
 * (OK-110b), which guards against the parent and can't be withdrawn (409 `hold_not_cancellable`).
 */
export const PENDING_CHANGE_REASONS = ['parent_edit', 'tombstone'] as const;
export type PendingChangeReason = (typeof PENDING_CHANGE_REASONS)[number];

/**
 * CCc-2: the parents' sentence for a tombstone hold, instead of `DOWNGRADE_PENDING_KEY` ("This
 * computer was recently used for an older child, so Una's settings stay more private for now.
 * They change 7 days after Una's device shows this. This can't be cancelled.", `{name}`).
 */
export const DOWNGRADE_TOMBSTONE_KEY = 'family.downgrade.tombstone';

/** A change waiting to apply: which fields, never their values. `effective_at` is null until a device shows the notice (OK-142b). */
export interface PendingChangeDTO {
  id: string;
  fields: PendingChangeField[];
  requested_at: string;
  effective_at: string | null;
  /** OK-143: the status sentence's key (`DOWNGRADE_STATUS_KEYS`), worded by the web. */
  message_key?: (typeof DOWNGRADE_STATUS_KEYS)[keyof typeof DOWNGRADE_STATUS_KEYS];
  /** CCc-2: why it is held (optional in the type for older fixtures; the server always sends it). */
  reason?: PendingChangeReason;
}

/** `PATCH /v1/family/children/:id` → 202 when the edit would make a teen detail tier: nothing in the tier changed. */
export interface ChildPendingResponse<Child = unknown> {
  pending_change: PendingChangeDTO;
  message_key: typeof DOWNGRADE_PENDING_KEY;
  /** The sentence, in the parent's language. */
  message: string;
  /** The child as it is now (any other field of the edit applied). */
  child: Child;
}
