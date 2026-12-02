import {
  CONNECT_PLATFORMS,
  PLATFORM_STATES,
  type ConnectPlatform,
  type PlatformAvailability,
  type PlatformState,
  ADULT_AGE,
  FAMILY_RULES_V1_MINOR,
  USAGE_V1_MINOR,
  HEARTBEAT_V1_MINOR,
  FAMILY_RULE_DEFAULTS,
  FAMILY_RULE_FIELDS,
  MAX_CHILDREN,
  WEEKDAYS,
  adultOn,
  ageOn,
  matchLocale,
  partialFamilyRulesSchema,
  resolveFamilyRules,
  ruleConflict,
  jurisdictionToRegion,
  localDateOf,
  regionToJurisdiction,
  type ChildDTO,
  type ChildCardDTO,
  type TodayDTO,
  type ChildTransparencyDTO,
  type FamilyHeaderDTO,
  type FamilyRules,
  type FamilyRulesDTO,
  type FamilyRulesResponse,
  type PartialFamilyRules,
  type ProtectedResourceDTO,
  type RuleGrantDTO,
  type Routine,
  type FamilyRulesPayloadV1,
  type FamilyRulesLifecycleV1,
  type Weekday,
  type childCreate,
  type childUpdate,
  FAMILY_PREFERENCE_DEFAULTS,
  CHILD_DAY_PAST_DAYS,
  childDayQuery,
  activityQuery,
  type ActivityDTO,
  DOWNGRADE_PENDING_KEY,
  DOWNGRADE_STATUS_KEYS,
  DOWNGRADE_TOMBSTONE_KEY,
  type PendingChangeReason,
  PENDING_CHANGE_FIELDS,
  type ChildPendingResponse,
  type PendingChangeDTO,
  type PendingChangeField,
  type RulesNotice,
  type ChildDayDTO,
  type ChildDeviceLine,
} from '@rd/contracts';
import type { z } from 'zod';
import type { DeviceActor, Deps, UserActor } from '../../context';
import { many, one, withTx, type Queryable } from '../../db/pool';
import { dbNow, signingNow } from './clock';
import { bumpRevision } from './revision';
import { childEmail } from '../../email/sender';
import { SERVER_DEFAULT_LOCALE, lang, localesOf, type Lang } from '../../i18n';
import { signEd25519 } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { recordLimitHistory } from '../alerts';
import { audit } from '../audit/service';
import { assertNotBlocked, protectedFor } from '../protected';
import { consentMethods, consentStatus } from '../family-consent';
import { childForTier, pendingDowngradeSql, shapeActivity, shapeDay, shapeOpenRequest, shapeTodayCards, tierAt, tierChildOf, type OpenRequestRow } from '../visibility';
import { recordView } from '../who-looked';
import { eraseChild } from './erasure';
import { endAccess } from '../org/service';
import { jurisdictionRules } from './jurisdiction';
import { assertTimezone, nextLocalMidnight } from './timezone';
import { parentSummary, transparencyOf, youtubeTitlesOf } from '../facts';
import { noticeHeldChange, rulesNoticeFor } from './downgrade';
import { currentListVersions } from '../lists';
import { assertStepUp } from './removal';
import { notify } from '../engine/notify';

/**
 * Family (docs/design/08-family-plan.md, phase 1). A family is an organization of kind
 * 'family'; its org_admins are the parents; each child is a user with org_role 'child' (no
 * sign-in, never emailed) plus a child_profiles row. Rules: one family document and one per
 * child, resolved field by field (resolveFamilyRules), delivered signed to the child's devices.
 */

/** Heartbeats come every minute; a device seen within this window counts as online (OK-120 AC5). */
export const ONLINE_WINDOW_MS = 10 * 60_000;

/** 403 `not_family` (CR2-15: with its catalogue key; the web renders the key in the reader's language). */
const notFamily = () => new AppError(403, 'not_family', 'This is only for families.', { message_key: 'error.not_family' });

/** The actor must be an admin (a parent) of a family organization. */
export async function assertFamily(q: Queryable, actor: UserActor): Promise<void> {
  const o = await one<{ kind: string }>(q, 'SELECT kind FROM organizations WHERE id = $1', [actor.organizationId]);
  if (o?.kind !== 'family') throw notFamily();
  if (actor.orgRole !== 'org_admin' && actor.orgRole !== 'super_admin') throw errors.forbidden();
}

interface ChildRow {
  id: string;
  display_name: string;
  birth_year: number;
  birth_month: number;
  jurisdiction: string;
  category_tier_from: string;
  color: ChildDTO['color'];
  timezone: string;
  created_at: string;
  devices: number;
  locale: string | null;
  location_sharing: boolean;
  youtube_titles: boolean;
  timezone_pending: string | null;
  timezone_effective_at: string | null;
  pending_change: { id: string; fields: PendingChangeField[]; requested_at: string; effective_at: string | null; reason: PendingChangeReason } | null;
}

/** Children in the order they were added to the family (OK-114 AC1, CR1b-9): tabs, cards, lists. */
export const CHILD_ORDER = 'c.created_at, c.user_id';
const CHILD_SELECT = `
  SELECT u.id, u.display_name, u.timezone, u.locale, c.location_sharing, c.youtube_titles, c.timezone_pending, c.timezone_effective_at, c.birth_year, c.birth_month, c.jurisdiction, c.category_tier_from::text AS category_tier_from, c.color, c.created_at,
         (SELECT count(*)::int FROM devices d WHERE d.user_id = u.id AND d.credential_status = 'active') AS devices,
         (SELECT json_build_object('id', p.id, 'fields', (SELECT json_agg(k ORDER BY k) FROM jsonb_object_keys(p.changes) k), 'requested_at', p.requested_at, 'effective_at', p.effective_at, 'reason', p.reason)
            FROM pending_profile_changes p WHERE p.child_id = u.id AND p.applied_at IS NULL AND p.cancelled_at IS NULL) AS pending_change
  FROM users u JOIN child_profiles c ON c.user_id = u.id
  WHERE u.organization_id = $1 AND u.org_role = 'child' AND u.status = 'active'`;

function toDTO(r: ChildRow, now: Date): ChildDTO {
  const age = ageOn(r.birth_year, r.birth_month, now);
  return {
    id: r.id,
    display_name: r.display_name,
    birth_year: r.birth_year,
    birth_month: r.birth_month,
    region: jurisdictionToRegion(r.jurisdiction),
    jurisdiction: r.jurisdiction,
    color: r.color,
    age,
    // The one tier boundary (OK-104): the stored date, compared in the child's own timezone.
    teen: localDateOf(now, r.timezone || 'UTC') >= r.category_tier_from,
    category_tier_from: r.category_tier_from,
    adult_on: adultOn(r.birth_year, r.birth_month),
    devices: r.devices,
    created_at: new Date(r.created_at).toISOString(),
    language: r.locale ?? SERVER_DEFAULT_LOCALE,
    timezone: r.timezone || 'UTC',
    timezone_from: r.timezone_pending && r.timezone_effective_at ? { tz: r.timezone_pending, effective_at: new Date(r.timezone_effective_at).toISOString() } : null,
    privacy: { location_sharing: r.location_sharing, youtube_titles: r.youtube_titles },
    pending_change: r.pending_change ? pendingDTO(r.pending_change) : null,
  };
}

const iso = (v: string | null) => (v === null ? null : new Date(v).toISOString());
function pendingDTO(p: { id: string; fields: PendingChangeField[]; requested_at: string; effective_at: string | null; reason: PendingChangeReason }): PendingChangeDTO {
  return {
    id: p.id,
    fields: [...p.fields].sort((a, b) => PENDING_CHANGE_FIELDS.indexOf(a) - PENDING_CHANGE_FIELDS.indexOf(b)),
    requested_at: iso(p.requested_at)!,
    effective_at: iso(p.effective_at),
    // OK-143 (E14): never shown on a device yet → it waits (and never applies until it is).
    message_key: p.effective_at === null ? DOWNGRADE_STATUS_KEYS.waiting : DOWNGRADE_STATUS_KEYS.scheduled,
    // CCc-2: a tombstone hold is not the parent's edit and can't be withdrawn.
    reason: p.reason,
  };
}

async function childRow(q: Queryable, orgId: string, id: string): Promise<ChildRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw errors.notFound('Child');
  const r = await one<ChildRow>(q, `${CHILD_SELECT} AND u.id = $2`, [orgId, id]);
  if (!r) throw errors.notFound('Child');
  return r;
}

export async function listChildren(deps: Deps, q: Queryable, actor: UserActor): Promise<ChildDTO[]> {
  await assertFamily(q, actor);
  const rows = await many<ChildRow>(q, `${CHILD_SELECT} ORDER BY ${CHILD_ORDER}`, [actor.organizationId]);
  return rows.map((r) => toDTO(r, deps.now()));
}

export async function getChild(deps: Deps, q: Queryable, actor: UserActor, id: string): Promise<ChildDTO> {
  await assertFamily(q, actor);
  return toDTO(await childRow(q, actor.organizationId, id), deps.now());
}

function assertMinor(birthYear: number, birthMonth: number, now: Date) {
  if (ageOn(birthYear, birthMonth, now) >= ADULT_AGE) throw new AppError(422, 'adult', 'Clearkin is for children under 18.');
  if (ageOn(birthYear, birthMonth, now) < 0) throw errors.validation('That birth month is in the future.');
}

/**
 * `POST /v1/family/children` (OK-140, FR-13): where the child lives as an ISO code (stored as the
 * listed code its rules start from: `CA-ON` → `CA`, an unlisted country → `ZZ`), the language
 * (the parent's by default) and the time zone (the family's, i.e. the adding parent's, by
 * default), and the private defaults (NFR-18 (e)): no tracking, location sharing off, YouTube
 * titles only where the jurisdiction's flag is on.
 */
export async function createChild(deps: Deps, q: Queryable, actor: UserActor, input: z.infer<typeof childCreate>, requestId?: string): Promise<ChildDTO> {
  await assertFamily(q, actor);
  assertMinor(input.birth_year, input.birth_month, deps.now());
  const n = await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM users WHERE organization_id = $1 AND org_role = 'child' AND status = 'active'`, [
    actor.organizationId,
  ]);
  if (n!.n >= MAX_CHILDREN) throw new AppError(409, 'family_full', `A family can have up to ${MAX_CHILDREN} children.`);
  const parent = await one<{ timezone: string; locale: string | null; org_locale: string | null }>(
    q,
    'SELECT u.timezone, u.locale, o.locale AS org_locale FROM users u JOIN organizations o ON o.id = u.organization_id WHERE u.id = $1',
    [actor.userId],
  );
  const rules = await jurisdictionRules(q, input.jurisdiction ?? regionToJurisdiction(input.region!));
  const timezone = input.timezone ?? (parent?.timezone || 'UTC');
  assertTimezone(timezone);
  const language = input.language ?? parent?.locale ?? parent?.org_locale ?? SERVER_DEFAULT_LOCALE;
  // The address is set from the id once it exists: a reserved domain that is never delivered to.
  const u = await one<{ id: string }>(
    q,
    `INSERT INTO users (organization_id, email, display_name, org_role, tracking_enabled, timezone, locale)
     VALUES ($1, 'pending-' || gen_random_uuid() || '@family.invalid', $2, 'child', false, $3, $4) RETURNING id`,
    [actor.organizationId, input.display_name, timezone, language],
  );
  await q.query('UPDATE users SET email = $2 WHERE id = $1', [u!.id, childEmail(u!.id)]);
  await q.query(
    `INSERT INTO child_profiles (user_id, organization_id, birth_year, birth_month, jurisdiction, color, created_at, location_sharing, youtube_titles)
     VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8)`,
    [u!.id, actor.organizationId, input.birth_year, input.birth_month, rules.code, input.color, deps.now().toISOString(), rules.youtube_titles],
  );
  // The child's id only: never the name or the birth month (OK-140 AC1).
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'child.created',
    targetType: 'user',
    targetId: u!.id,
    targetUserId: u!.id,
    requestId,
    metadata: { jurisdiction: rules.code },
  });
  await bumpRevision(q, actor.organizationId, 'child');
  return getChild(deps, q, actor, u!.id);
}

/**
 * `PATCH /v1/family/children/:id` (OK-142a, FR-4, E14). An edit of the birth year, birth month or
 * jurisdiction that would make a teen detail tier is **not applied**: it is held as the child's
 * one open `pending_profile_changes` row (a new one replaces it), the profile and its tier
 * boundary stay, and the parent is told what happens next (202). Every other field of the edit,
 * and any edit that keeps a teen a teen or of an under-13, applies at once (200), audited as
 * `child.edited` with field names only.
 */
export async function updateChild(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  id: string,
  patch: z.infer<typeof childUpdate>,
  requestId?: string,
  acceptLanguage?: string,
): Promise<ChildDTO | ChildPendingResponse<ChildDTO>> {
  await assertFamily(q, actor);
  const cur = await childRow(q, actor.organizationId, id);
  const now = deps.now();
  const year = patch.birth_year ?? cur.birth_year;
  const month = patch.birth_month ?? cur.birth_month;
  assertMinor(year, month, now);
  const where = patch.jurisdiction ?? (patch.region ? regionToJurisdiction(patch.region) : null);
  const jurisdiction = where ? (await jurisdictionRules(q, where)).code : cur.jurisdiction;
  const next = { birth_year: year, birth_month: month, jurisdiction };
  const moved = PENDING_CHANGE_FIELDS.filter((f) => next[f] !== cur[f]);
  // A teen now whom the new values would put back below the teen age: the tier fields wait.
  const teenNow = tierAt(await childForTier(q, id), now) === 'category';
  let downgrade = false;
  if (teenNow && moved.length) {
    const from = await one<{ d: string }>(q, `SELECT make_date($1::int + jurisdiction_teen_age($3), $2::int, 1)::text AS d`, [year, month, jurisdiction]);
    downgrade = localDateOf(now, cur.timezone || 'UTC') < from!.d;
  }
  if (patch.display_name !== undefined) {
    await q.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, patch.display_name]);
  }
  if (patch.language !== undefined) {
    await q.query('UPDATE users SET locale = $2 WHERE id = $1', [id, patch.language]);
  }
  const tierFields = downgrade ? { birth_year: cur.birth_year, birth_month: cur.birth_month, jurisdiction: cur.jurisdiction } : next;
  await q.query('UPDATE child_profiles SET birth_year = $2, birth_month = $3, jurisdiction = $4, color = $5 WHERE user_id = $1', [
    id,
    tierFields.birth_year,
    tierFields.birth_month,
    tierFields.jurisdiction,
    patch.color ?? cur.color,
  ]);
  if (patch.timezone !== undefined) {
    assertTimezone(patch.timezone);
    // CCb-7: the new zone waits for the next midnight of the zone the child has now; back to
    // the current zone cancels a pending change.
    const current = cur.timezone || 'UTC';
    if (patch.timezone === current) await q.query('UPDATE child_profiles SET timezone_pending = NULL, timezone_effective_at = NULL WHERE user_id = $1', [id]);
    else if (patch.timezone !== cur.timezone_pending) {
      await q.query('UPDATE child_profiles SET timezone_pending = $2, timezone_effective_at = $3 WHERE user_id = $1', [id, patch.timezone, nextLocalMidnight(now, current).toISOString()]);
    }
  }
  // Field names only, never their values (NFR-9): the edit's own keys, less those held.
  const held = new Set(downgrade ? ['birth_year', 'birth_month', 'jurisdiction', 'region'] : []);
  const fields = Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined && !held.has(k)).sort();
  if (fields.length) {
    await audit(q, { organizationId: actor.organizationId, actor, action: 'child.edited', targetType: 'user', targetId: id, targetUserId: id, requestId, metadata: { fields } });
    // The payload carries the tier, timezone and language: the child's devices re-fetch (F1).
    await bumpRevision(q, actor.organizationId, 'child');
  }
  if (!downgrade) {
    // An applied edit of a tier field supersedes an open downgrade (it would apply stale values later).
    if (patch.birth_year !== undefined || patch.birth_month !== undefined || patch.jurisdiction !== undefined || patch.region !== undefined) {
      const withdrawn = await one<{ id: string }>(
        q,
        `UPDATE pending_profile_changes SET cancelled_at = $3, cancelled_by = $4
         WHERE organization_id = $1 AND child_id = $2 AND applied_at IS NULL AND cancelled_at IS NULL RETURNING id`,
        [actor.organizationId, id, now.toISOString(), actor.userId],
      );
      if (withdrawn) {
        await audit(q, {
          organizationId: actor.organizationId,
          actor,
          action: 'profile.downgrade_cancelled',
          targetType: 'user',
          targetId: id,
          targetUserId: id,
          requestId,
          metadata: { change_id: withdrawn.id, superseded: true },
        });
      }
    }
    return getChild(deps, q, actor, id);
  }

  const changes = Object.fromEntries(moved.map((f) => [f, next[f]]));
  // One open change per child: a new downgrading edit replaces the earlier one and starts over.
  // CCc-2: replacing a tombstone hold keeps its reason (still not the parent's to withdraw).
  const row = await one<{ id: string; requested_at: string; reason: PendingChangeReason }>(
    q,
    `INSERT INTO pending_profile_changes (organization_id, child_id, changes, requested_by, requested_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (child_id) WHERE applied_at IS NULL AND cancelled_at IS NULL
     DO UPDATE SET changes = EXCLUDED.changes, requested_by = EXCLUDED.requested_by, requested_at = EXCLUDED.requested_at
     -- Its delivery starts over: the trigger pending_profile_changes_restart (121, CR2c-5) clears
     -- delivered_at, effective_at, acknowledged_at and notice_revision (rd_app can't write the first two).
     RETURNING id, requested_at, reason`,
    [actor.organizationId, id, JSON.stringify(changes), actor.userId, now.toISOString()],
  );
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'profile.downgrade_requested',
    targetType: 'user',
    targetId: id,
    targetUserId: id,
    requestId,
    metadata: { fields: [...moved], change_id: row!.id },
  });
  // OK-142b: the revision that carries the notice to the teen's devices (delivery reads it).
  await noticeHeldChange(q, actor.organizationId, row!.id);
  const l = await readerLang(q, actor.userId, acceptLanguage);
  const child = await getChild(deps, q, actor, id);
  return {
    pending_change: pendingDTO({ id: row!.id, fields: [...moved], requested_at: row!.requested_at, effective_at: null, reason: row!.reason }),
    message_key: DOWNGRADE_PENDING_KEY,
    message: l.t(row!.reason === 'tombstone' ? DOWNGRADE_TOMBSTONE_KEY : DOWNGRADE_PENDING_KEY, { name: child.display_name }),
    child,
  };
}

/**
 * `DELETE /v1/family/children/:id/pending-change` (OK-142a AC3): a parent withdraws the open
 * downgrade before it applies. Audited as `profile.downgrade_cancelled`; the revision moves, so the
 * child's devices fetch rules that carry `notice: {kind: 'downgrade_cancelled'}`. 404 when there
 * is none (or the child is another family's). CCc-2: a `tombstone` hold guards against the parent
 * and is 409 `hold_not_cancellable`, nothing changed.
 */
export async function cancelPendingChange(deps: Deps, q: Queryable, actor: UserActor, id: string, requestId?: string): Promise<void> {
  await assertFamily(q, actor);
  await childRow(q, actor.organizationId, id);
  const held = await one<{ reason: PendingChangeReason }>(
    q,
    `SELECT reason FROM pending_profile_changes WHERE organization_id = $1 AND child_id = $2 AND applied_at IS NULL AND cancelled_at IS NULL FOR UPDATE`,
    [actor.organizationId, id],
  );
  if (held?.reason === 'tombstone') {
    throw new AppError(409, 'hold_not_cancellable', 'This change keeps the settings more private for now and can’t be cancelled.', { message_key: 'error.hold_not_cancellable' });
  }
  const row = await one<{ id: string }>(
    q,
    `UPDATE pending_profile_changes SET cancelled_at = $3, cancelled_by = $4
     WHERE organization_id = $1 AND child_id = $2 AND applied_at IS NULL AND cancelled_at IS NULL AND reason = 'parent_edit' RETURNING id`,
    [actor.organizationId, id, deps.now().toISOString(), actor.userId],
  );
  if (!row) throw errors.notFound('Pending change');
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'profile.downgrade_cancelled',
    targetType: 'user',
    targetId: id,
    targetUserId: id,
    requestId,
    metadata: { change_id: row.id },
  });
  await bumpRevision(q, actor.organizationId, 'child');
}

/**
 * Removes a child for good (OK-144a, FR-14; arch §6.6): the parent typed the child's name
 * (422 `confirmation_mismatch` otherwise, nothing changed). Then, in one transaction: the audit
 * row `child.removed` (actor and child id only) **before** anything is erased; the child's
 * devices get a signed `ended` before their credentials are revoked (`endAccess` →
 * `endFamilyDevices`); and `eraseChild` deletes every family table's rows for the child except
 * the keep-list (OK-161) and writes the erasure ledger (and a teen's tombstones).
 */
export async function removeChild(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  id: string,
  confirmName: string,
  requestId?: string,
): Promise<{ certificateId: string }> {
  await assertFamily(q, actor);
  const row = await childRow(q, actor.organizationId, id);
  const same = (s: string) => s.normalize('NFC').trim();
  if (same(confirmName) !== same(row.display_name)) {
    throw new AppError(422, 'confirmation_mismatch', "That isn't this child's name.", { message_key: 'error.confirmation_mismatch' });
  }
  // CR2c-2: removing a child ends Openkin on every one of their devices (signed `ended`), so it
  // needs what a removal approval needs: a sign-in within 5 minutes (ADR-0016 rev 3, RC14-2).
  assertStepUp(deps, actor, 'child_removal');
  const teen = tierAt(await childForTier(q, id), deps.now()) === 'category';
  await audit(q, { organizationId: actor.organizationId, actor, action: 'child.removed', targetType: 'user', targetId: id, targetUserId: id, requestId });
  await endAccess(deps, q, actor, id, requestId);
  const erased = await eraseChild(deps, q, actor, id, teen);
  await bumpRevision(q, actor.organizationId, 'child');
  // CR2c-2: the co-parent is told, with a template that names no child (FR-39).
  const others = await many<{ id: string }>(
    q,
    `SELECT id FROM users WHERE organization_id = $1 AND org_role IN ('org_admin', 'super_admin') AND status = 'active' AND id <> $2`,
    [actor.organizationId, actor.userId],
  );
  await notify(q, actor.organizationId, others.map((o) => o.id), {
    kind: 'child.removed',
    category: 'security',
    title: 'child.removed',
    body: 'child.removed',
    emailTemplate: 'child_removed',
    ref: { type: 'organization', id: actor.organizationId },
  });
  return erased;
}

/** `GET /v1/family` (architecture §5.2): the family header, with its consent state (OK-108 AC4). */
export async function familyHeader(q: Queryable, actor: UserActor): Promise<FamilyHeaderDTO> {
  await assertFamily(q, actor);
  const org = await one<{ name: string }>(q, 'SELECT name FROM organizations WHERE id = $1', [actor.organizationId]);
  const parents = await many<{ name: string }>(
    q,
    `SELECT display_name AS name FROM users WHERE organization_id = $1 AND org_role IN ('org_admin', 'super_admin') AND status = 'active' ORDER BY created_at, display_name, id`,
    [actor.organizationId],
  );
  const children = await many<{ id: string; display_name: string }>(q, `${CHILD_SELECT} ORDER BY ${CHILD_ORDER}`, [actor.organizationId]);
  return {
    name: org!.name,
    parents,
    children: children.map((c) => ({ id: c.id, display_name: c.display_name })),
    consent: { status: await consentStatus(q, actor.organizationId), methods: await consentMethods(q, actor.organizationId) },
    // NFR-18 (e): nothing stored means the private defaults (web push off; email for requests
    // and alerts only). A parent's own choices are a later story; "who looked" has no setting.
    preferences: { web_push: FAMILY_PREFERENCE_DEFAULTS.web_push, email: { ...FAMILY_PREFERENCE_DEFAULTS.email } },
    platforms: await platformAvailability(q),
  };
}

/** Before a flag is set (or a value is unknown), what R1 ships: computers now (FR-17). */
const PLATFORM_DEFAULTS: PlatformAvailability = { computer: 'available', android: 'coming_soon', ios: 'coming_soon', chromebook: 'coming_later' };

/**
 * Which kinds of device can connect (OK-145 AC1), from `config_flags` `platform_availability`
 * (the `ZZ` rows: one release everywhere), so an operator turns a platform on with no deploy.
 */
export async function platformAvailability(q: Queryable): Promise<PlatformAvailability> {
  const rows = await many<{ platform: string; value: unknown }>(
    q,
    `SELECT platform, value FROM config_flags WHERE key = 'platform_availability' AND jurisdiction = 'ZZ'`,
  );
  const out = { ...PLATFORM_DEFAULTS };
  for (const r of rows) {
    if ((CONNECT_PLATFORMS as readonly string[]).includes(r.platform) && (PLATFORM_STATES as readonly unknown[]).includes(r.value)) {
      out[r.platform as ConnectPlatform] = r.value as PlatformState;
    }
  }
  return out;
}

// ───────────── rules ─────────────

interface StoredDocument {
  document: PartialFamilyRules;
  version: number;
  updated_at: string | null;
  /** The first name of the parent who saved it last (OK-114 AC4, CR1b-9). */
  updated_by_name: string | null;
}

async function documentOf(q: Queryable, orgId: string, childId: string | null): Promise<StoredDocument | null> {
  const r = await one<{ document: PartialFamilyRules; version: number; updated_at: string; updated_by_name: string | null }>(
    q,
    `SELECT r.document, r.version, r.updated_at, nullif(split_part(btrim(p.display_name), ' ', 1), '') AS updated_by_name
     FROM family_rules r LEFT JOIN users p ON p.id = r.updated_by
     WHERE r.organization_id = $1 AND r.child_user_id IS NOT DISTINCT FROM $2`,
    [orgId, childId],
  );
  return r ? { document: r.document, version: r.version, updated_at: new Date(r.updated_at).toISOString(), updated_by_name: r.updated_by_name } : null;
}

async function revisionOf(q: Queryable, orgId: string): Promise<number> {
  return (await one<{ policy_revision: number }>(q, 'SELECT policy_revision FROM organizations WHERE id = $1', [orgId]))!.policy_revision;
}

/** A child's active grants (approved requests, OK-123), oldest first. */
async function grantsOf(q: Queryable, orgId: string, childId: string): Promise<RuleGrantDTO[]> {
  return many<RuleGrantDTO>(
    q,
    `SELECT id, kind, target, request_id, created_at FROM rule_grants
     WHERE organization_id = $1 AND child_id = $2 AND revoked_at IS NULL ORDER BY created_at, id`,
    [orgId, childId],
  );
}

/** The rules that apply to a child now: their document over the family's, plus active grants. */
export async function rulesForChild(q: Queryable, orgId: string, childId: string): Promise<ReturnType<typeof resolveFamilyRules>> {
  const family = await documentOf(q, orgId, null);
  const child = await documentOf(q, orgId, childId);
  return resolveFamilyRules(family?.document ?? null, child?.document ?? null, await grantsOf(q, orgId, childId));
}

async function rulesDTO(q: Queryable, orgId: string, childId: string | null, l?: Lang): Promise<FamilyRulesDTO> {
  const family = await documentOf(q, orgId, null);
  const own = childId ? await documentOf(q, orgId, childId) : family;
  const grants = childId ? await grantsOf(q, orgId, childId) : [];
  const resolved = resolveFamilyRules(family?.document ?? null, childId ? (own?.document ?? null) : null, grants);
  return {
    child_id: childId,
    document: own?.document ?? {},
    // Only the untouched built-in default is renamed; a stored document is the parent's words.
    resolved: l && resolved.sources.routines === 'default' ? localizeDefaults(resolved.rules, l) : resolved.rules,
    sources: resolved.sources,
    version: own?.version ?? 0,
    grants,
    revision: await revisionOf(q, orgId),
    updated_at: own?.updated_at ?? null,
    updated_by_name: own?.updated_by_name ?? null,
    // OK-129 (FR-30): a child's summary, the same facts as the child's device shows.
    ...(childId && l ? await parentSummary(q, orgId, childId, resolved.rules, l) : {}),
  };
}

export async function getRules(q: Queryable, actor: UserActor, childId: string | null, acceptLanguage?: string): Promise<FamilyRulesDTO> {
  await assertFamily(q, actor);
  if (childId) await childRow(q, actor.organizationId, childId);
  return rulesDTO(q, actor.organizationId, childId, await readerLang(q, actor.userId, acceptLanguage));
}

// CR2-15: worded in the reader's language, with the catalogue key; CR1b-9 (OK-114 AC4): and the
// first name of the parent whose save made this one stale, so the page reads "…Marc's changes".
const staleRevision = (l: Lang, updatedByName: string | null) =>
  new AppError(409, 'stale_revision', l.t('error.stale_revision'), { message_key: 'error.stale_revision', updated_by_name: updatedByName });
const ruleConflictError = (l: Lang) => new AppError(422, 'rule_conflict', l.t('error.rule_conflict'), { message_key: 'error.rule_conflict' });

/**
 * The resolutions a document takes part in must not block and always allow the same app: a
 * child's document with the family's; the family's on its own and with each child's.
 */
async function assertNoConflict(q: Queryable, orgId: string, childId: string | null, document: PartialFamilyRules, l: Lang): Promise<void> {
  const pairs: [PartialFamilyRules | null, PartialFamilyRules | null][] = [];
  if (childId) pairs.push([(await documentOf(q, orgId, null))?.document ?? null, document]);
  else {
    pairs.push([document, null]);
    const children = await many<{ document: PartialFamilyRules }>(q, 'SELECT document FROM family_rules WHERE organization_id = $1 AND child_user_id IS NOT NULL', [orgId]);
    for (const c of children) pairs.push([document, c.document]);
  }
  for (const [family, child] of pairs) if (ruleConflict(resolveFamilyRules(family, child).rules)) throw ruleConflictError(l);
}

/**
 * Replaces the family's or a child's document if it is still at `version` (else 409
 * `stale_revision`, nothing changed), bumps the family's policy revision and wakes its devices.
 */
export async function putRules(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  childId: string | null,
  rules: PartialFamilyRules,
  version: number,
  requestId?: string,
  acceptLanguage?: string,
): Promise<FamilyRulesDTO> {
  await assertFamily(q, actor);
  if (childId) await childRow(q, actor.organizationId, childId);
  const document = partialFamilyRulesSchema.parse(rules);
  // FR-77: a help line is never blocked, for any child this document applies to (OK-106).
  const jurisdictions = await jurisdictionsOf(q, actor.organizationId, childId);
  const l = await readerLang(q, actor.userId, acceptLanguage);
  assertNotBlocked(document, await protectedFor(q, jurisdictions), l);
  await assertNoConflict(q, actor.organizationId, childId, document, l);
  const before = (await documentOf(q, actor.organizationId, childId))?.document ?? {};
  const now = deps.now().toISOString();
  const written =
    version === 0
      ? await q.query(
          `INSERT INTO family_rules (organization_id, child_user_id, document, version, updated_at, updated_by) VALUES ($1, $2, $3, 1, $4, $5)
           ON CONFLICT (organization_id, child_user_id) DO NOTHING`,
          [actor.organizationId, childId, JSON.stringify(document), now, actor.userId],
        )
      : await q.query(
          `UPDATE family_rules SET document = $3, version = version + 1, updated_at = $4, updated_by = $5
           WHERE organization_id = $1 AND child_user_id IS NOT DISTINCT FROM $2 AND version = $6`,
          [actor.organizationId, childId, JSON.stringify(document), now, actor.userId, version],
        );
  if (written.rowCount !== 1) throw staleRevision(l, (await documentOf(q, actor.organizationId, childId))?.updated_by_name ?? null);
  const revision = await bumpRevision(q, actor.organizationId, 'rules', await dbNow(deps, q));
  // OK-133: the limits each child had at this revision, to resolve its devices' limit events.
  await recordLimitHistory(q, actor.organizationId, revision, await limitsOfChildren(q, actor.organizationId, childId));
  // Which fields changed, never their values (domains and apps say a lot about a child).
  const changed = FAMILY_RULE_FIELDS.filter((f) => JSON.stringify(before[f]) !== JSON.stringify(document[f]));
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'family.rules_changed',
    targetType: childId ? 'user' : 'organization',
    targetId: childId ?? actor.organizationId,
    targetUserId: childId ?? undefined,
    requestId,
    metadata: { fields: changed, scope: childId ? 'child' : 'family' },
  });
  return rulesDTO(q, actor.organizationId, childId, await readerLang(q, actor.userId, acceptLanguage));
}

/** The resolved rules of the child a document reaches, or (family document) of every active child. */
async function limitsOfChildren(q: Queryable, orgId: string, childId: string | null): Promise<{ childId: string; rules: FamilyRules }[]> {
  const ids = childId
    ? [childId]
    : (await many<{ id: string }>(q, `SELECT c.user_id AS id FROM child_profiles c JOIN users u ON u.id = c.user_id WHERE c.organization_id = $1 AND u.status = 'active'`, [orgId])).map(
        (r) => r.id,
      );
  const out: { childId: string; rules: FamilyRules }[] = [];
  for (const id of ids) out.push({ childId: id, rules: (await rulesForChild(q, orgId, id)).rules });
  return out;
}

/**
 * Removes a child's grant from an approved request (OK-128 AC6): the grant stops applying (it is
 * revoked, not deleted, so the request keeps its history), the family's revision moves so devices
 * drop it, and the audit row names the grant and its kind, never the site or app (NFR-1).
 * An unknown, already removed, other child's or other family's grant is 404.
 */
export async function removeGrant(deps: Deps, q: Queryable, actor: UserActor, childId: string, grantId: string, requestId?: string): Promise<void> {
  await assertFamily(q, actor);
  await childRow(q, actor.organizationId, childId);
  if (!/^[0-9a-f-]{36}$/i.test(grantId)) throw errors.notFound('Grant');
  const row = await one<{ id: string; kind: string }>(
    q,
    `UPDATE rule_grants SET revoked_at = clock_timestamp()
     WHERE id = $3 AND organization_id = $1 AND child_id = $2 AND revoked_at IS NULL RETURNING id, kind`,
    [actor.organizationId, childId, grantId],
  );
  if (!row) throw errors.notFound('Grant');
  await bumpRevision(q, actor.organizationId, 'rules', await dbNow(deps, q));
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'family.grant_removed',
    targetType: 'user',
    targetId: childId,
    targetUserId: childId,
    requestId,
    metadata: { grant_id: row.id, kind: row.kind },
  });
}

/** The jurisdictions a document reaches: the child's, or (family document) every child's. */
async function jurisdictionsOf(q: Queryable, orgId: string, childId: string | null): Promise<string[]> {
  const rows = await many<{ jurisdiction: string }>(
    q,
    `SELECT DISTINCT c.jurisdiction FROM child_profiles c JOIN users u ON u.id = c.user_id
     WHERE c.organization_id = $1 AND u.status = 'active' AND ($2::uuid IS NULL OR c.user_id = $2)`,
    [orgId, childId],
  );
  return rows.map((r) => r.jurisdiction);
}

/** The help lines and health sites that stay open for this family's children, in the reader's language. */
export async function protectedResources(q: Queryable, actor: UserActor, acceptLanguage?: string): Promise<{ items: ProtectedResourceDTO[] }> {
  await assertFamily(q, actor);
  const l = await readerLang(q, actor.userId, acceptLanguage);
  const fr = l.locale.startsWith('fr');
  const list = await protectedFor(q, await jurisdictionsOf(q, actor.organizationId, null));
  const seen = new Set<string>();
  const items: ProtectedResourceDTO[] = [];
  for (const r of list) {
    const key = r.domain ?? r.app_id ?? `${r.phone}:${r.name_en}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ name: fr ? r.name_fr : r.name_en, kind: r.kind, domain: r.domain, app_id: r.app_id, phone: r.phone });
  }
  return { items };
}

// ───────────── today ─────────────

/** The local calendar parts of `at` in `tz`. */
function localParts(at: Date, tz: string): { date: string; weekday: Weekday; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: String(parts.weekday).toLowerCase().slice(0, 3) as Weekday,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/** The UTC instant of local `date` + `minutes` in `tz` (the offset at that moment). */
function instantOf(date: string, minutes: number, tz: string): Date {
  const guess = new Date(`${date}T00:00:00Z`).getTime() + minutes * 60_000;
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(t), tz);
    const shownMs = new Date(`${p.date}T00:00:00Z`).getTime() + p.minutes * 60_000;
    t += guess - shownMs;
  }
  return new Date(t);
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const prevDay = (d: Weekday): Weekday => WEEKDAYS[(WEEKDAYS.indexOf(d) + 6) % 7]!;
const addDays = (date: string, n: number) => new Date(new Date(`${date}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);

/** The routine in force at local `weekday`/`minutes`, and when it ends (local date + minutes). */
export function routineAt(routines: readonly Routine[], date: string, weekday: Weekday, minutes: number): { routine: Routine; endDate: string; endMinutes: number } | null {
  for (const r of routines) {
    const start = toMin(r.start);
    const end = toMin(r.end);
    if (end > start) {
      if (r.days.includes(weekday) && minutes >= start && minutes < end) return { routine: r, endDate: date, endMinutes: end };
    } else {
      // Crosses midnight: from start today, or until end if it started yesterday.
      if (r.days.includes(weekday) && minutes >= start) return { routine: r, endDate: addDays(date, 1), endMinutes: end };
      if (r.days.includes(prevDay(weekday)) && minutes < end) return { routine: r, endDate: date, endMinutes: end };
    }
  }
  return null;
}

/**
 * The routine in force at the instant `at` in the child's profile zone `tz` (F7), and the instant
 * it ends (OK-127). Across a DST change the end is the local end time on that day's clock, so a
 * bedtime to 07:00 ends at 07:00 EDT on the spring-forward morning and 07:00 EST after fall-back.
 */
export function routineNow(routines: readonly Routine[], at: Date, tz: string): { routine: Routine; until: string } | null {
  const local = localParts(at, tz);
  const r = routineAt(routines, local.date, local.weekday, local.minutes);
  return r ? { routine: r.routine, until: instantOf(r.endDate, r.endMinutes, tz).toISOString() } : null;
}

interface TodayHead {
  kind: string;
  name: string;
  parent_tz: string | null;
  children: {
    child_id: string;
    display_name: string;
    color: string;
    timezone: string;
    jurisdiction: string;
    category_tier_from: string;
    birth_year: number;
    birth_month: number;
  }[];
  docs: { child_id: string | null; document: PartialFamilyRules }[];
  /** Open requests (OK-122), shaped per tier by `visibility.shapeOpenRequest`. */
  requests: (OpenRequestRow & { child_id: string })[];
  /** Bonus minutes per child and local date, around today (OK-123). */
  bonuses: { child_id: string; local_date: string; minutes: number }[];
}

/**
 * `GET /v1/family/today` (OK-120, FR-31): one card per child, shaped by tier in `visibility`.
 * A fixed number of queries whatever the number of children: the family with its children
 * and rule documents (1), their devices (1), then the visibility builder (≤ 4).
 */
export async function familyToday(deps: Deps, q: Queryable, actor: UserActor): Promise<TodayDTO> {
  if (actor.orgRole !== 'org_admin' && actor.orgRole !== 'super_admin') throw errors.forbidden();
  const head = await one<TodayHead>(
    q,
    `SELECT o.kind, o.name, (SELECT timezone FROM users WHERE id = $2) AS parent_tz,
       coalesce((SELECT json_agg(json_build_object('child_id', u.id, 'display_name', u.display_name, 'color', c.color, 'timezone', u.timezone,
                  'jurisdiction', c.jurisdiction, 'category_tier_from', c.category_tier_from::text, 'birth_year', c.birth_year, 'birth_month', c.birth_month, 'pending', ${pendingDowngradeSql('u.id')}) ORDER BY ${CHILD_ORDER})
                 FROM users u JOIN child_profiles c ON c.user_id = u.id
                 WHERE u.organization_id = o.id AND u.org_role = 'child' AND u.status = 'active'), '[]'::json) AS children,
       coalesce((SELECT json_agg(json_build_object('child_id', r.child_user_id, 'document', r.document)) FROM family_rules r WHERE r.organization_id = o.id), '[]'::json) AS docs,
       -- Open requests (OK-122), for every tier: past their expiry they are no longer open, even
       -- before the expiry job (OK-123) marks them.
       coalesce((SELECT json_agg(json_build_object('id', t.id, 'child_id', t.child_id, 'kind', t.kind, 'created_at', t.created_at,
                  'minutes', t.minutes, 'note', t.note, 'target', t.target) ORDER BY t.created_at, t.id)
                 FROM time_requests t WHERE t.organization_id = o.id AND t.status IN ('open', 'talking') AND t.expires_at > $3), '[]'::json) AS requests,
       -- Bonuses (OK-123) around today; each child's own local date is picked below.
       coalesce((SELECT json_agg(json_build_object('child_id', b.child_id, 'local_date', b.local_date::text, 'minutes', b.minutes))
                 FROM daily_bonuses b WHERE b.organization_id = o.id
                   AND b.local_date BETWEEN ($3::timestamptz AT TIME ZONE 'UTC')::date - 1 AND ($3::timestamptz AT TIME ZONE 'UTC')::date + 1), '[]'::json) AS bonuses
     FROM organizations o WHERE o.id = $1`,
    [actor.organizationId, actor.userId, deps.now().toISOString()],
  );
  if (head?.kind !== 'family') throw notFamily();
  const devices = await many<{ id: string; user_id: string; name: string; os: string; last_seen_at: string | null }>(
    q,
    `SELECT id, user_id, name, os, last_seen_at FROM devices WHERE organization_id = $1 AND credential_status = 'active' ORDER BY enrolled_at, id`,
    [actor.organizationId],
  );
  const now = deps.now();
  const tierChildren = head.children.map(tierChildOf);
  const usage = await shapeTodayCards(q, tierChildren, now);
  const familyDoc = head.docs.find((d) => d.child_id === null)?.document ?? null;
  const children = head.children.map((c, i): ChildCardDTO => {
    const tz = c.timezone || 'UTC';
    const local = localParts(now, tz);
    const { rules } = resolveFamilyRules(familyDoc, head.docs.find((d) => d.child_id === c.child_id)?.document ?? null);
    const card = usage[i]!;
    const mine = devices.filter((d) => d.user_id === c.child_id);
    // Today's bonus from approved "more time" answers (OK-123), in the child's local date.
    const bonus = head.bonuses.find((b) => b.child_id === c.child_id && b.local_date === local.date)?.minutes ?? 0;
    const budgetMinutes = rules.daily_budget[local.weekday];
    const time_left = budgetMinutes === null ? null : Math.max(0, budgetMinutes + bonus - card.used_minutes);
    const routine = routineAt(rules.routines, local.date, local.weekday, local.minutes);
    const paused_until = rules.pause_until && Date.parse(rules.pause_until) > now.getTime() ? rules.pause_until : null;
    const state: ChildCardDTO['state'] = !mine.length ? 'no_devices' : paused_until ? 'paused' : routine ? 'routine' : time_left === 0 ? 'limit_reached' : 'normal';
    const common = {
      display_name: c.display_name,
      color: c.color,
      budget: { weekday: local.weekday, minutes: budgetMinutes, bonus_minutes: bonus },
      time_left,
      state,
      routine: routine ? { name: routine.routine.name, until: instantOf(routine.endDate, routine.endMinutes, tz).toISOString() } : null,
      paused_until,
      devices_line: mine.map((d) => ({
        device_id: d.id,
        name: d.name,
        os: d.os,
        online: Boolean(d.last_seen_at && now.getTime() - Date.parse(d.last_seen_at) < ONLINE_WINDOW_MS),
        last_seen_at: d.last_seen_at ? new Date(d.last_seen_at).toISOString() : null,
      })),
      age: ageOn(c.birth_year, c.birth_month, now),
    };
    // Under-13: minutes, note and target as asked; a teen: kind and minutes only (Today is a
    // summary surface; the Requests screen shows the request as asked).
    const requests = head.requests.filter((r) => r.child_id === c.child_id);
    return card.tier === 'category'
      ? { ...card, ...common, open_requests: requests.map((r) => shapeOpenRequest(r, 'category')) }
      : { ...card, ...common, open_requests: requests.map((r) => shapeOpenRequest(r, 'detail')) };
  });
  return { date: localDateOf(now, head.parent_tz || 'UTC'), family_name: head.name, children };
}

// ───────────── a child's day ─────────────

/** One child's devices line (as Today's): online when seen within 10 minutes. */
async function deviceLines(q: Queryable, orgId: string, childId: string, now: Date): Promise<ChildDeviceLine[]> {
  const rows = await many<{ id: string; name: string; os: string; last_seen_at: string | null }>(
    q,
    `SELECT id, name, os, last_seen_at FROM devices WHERE organization_id = $1 AND user_id = $2 AND credential_status = 'active' ORDER BY enrolled_at, id`,
    [orgId, childId],
  );
  return rows.map((d) => ({
    device_id: d.id,
    name: d.name,
    os: d.os,
    online: Boolean(d.last_seen_at && now.getTime() - Date.parse(d.last_seen_at) < ONLINE_WINDOW_MS),
    last_seen_at: d.last_seen_at ? new Date(d.last_seen_at).toISOString() : null,
  }));
}

/** A local date `n` days from `date`. */
const shiftDate = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * `GET /v1/family/children/:id/day?date=` (OK-130, FR-32): the `ChildDayDTO` union, shaped by the
 * child's tier now (`visibility.shapeDay`). No `date` is the child's local today; a date after it,
 * or more than 30 days before it (usage is kept 30 days, FR-8), is 400. Each read logs a `day`
 * view (OK-132); a refused read logs nothing.
 */
export async function childDay(deps: Deps, q: Queryable, actor: UserActor, id: string, query: unknown, requestId?: string): Promise<ChildDayDTO> {
  await assertFamily(q, actor);
  const day = await dayOf(deps, q, actor.organizationId, id, query);
  await recordView(deps, q, { organizationId: actor.organizationId, viewerId: actor.userId, childId: id, surface: 'day', actor, requestId });
  return day;
}

/** `GET /v1/device/day?date=` (OK-139, FR-45): the parents' day for the credential's own child; no view is logged. */
export async function deviceDay(deps: Deps, q: Queryable, device: DeviceActor, query: unknown): Promise<ChildDayDTO> {
  return dayOf(deps, q, device.organizationId, device.userId, query);
}

/** The one builder of a child's day (the parents' and the device's read). */
async function dayOf(deps: Deps, q: Queryable, orgId: string, id: string, query: unknown): Promise<ChildDayDTO> {
  const child = await childForTier(q, id);
  const parsed = childDayQuery.safeParse(query ?? {});
  if (!parsed.success) throw errors.validation('date must be a calendar date (YYYY-MM-DD)', { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  const now = deps.now();
  const today = localDateOf(now, child.timezone || 'UTC');
  const date = parsed.data.date ?? today;
  if (date > today) throw errors.validation('date is after the child’s local today', { path: 'date' });
  if (date < shiftDate(today, -CHILD_DAY_PAST_DAYS)) throw errors.validation(`date is more than ${CHILD_DAY_PAST_DAYS} days ago`, { path: 'date' });
  const { rules } = await rulesForChild(q, orgId, id);
  const devices = await deviceLines(q, orgId, id, now);
  const platform = (await one<{ os: string }>(q, `SELECT os FROM devices WHERE user_id = $1 AND credential_status = 'active' ORDER BY enrolled_at, id LIMIT 1`, [id]))?.os ?? 'any';
  const bonus = await bonusFor(q, orgId, id, date);
  return shapeDay(q, child, date, now, { rules, bonusMinutes: bonus.minutes, devices, platform });
}

/**
 * `GET /v1/family/children/:id/activity?range=today|7d` (OK-136; FR-43, FR-44, FR-46): the
 * `ActivityDTO` union, shaped by the child's tier now (`visibility.shapeActivity`). An invalid
 * range is 400; each read logs an `activity` view (OK-132); a refused read logs nothing.
 */
export async function childActivity(deps: Deps, q: Queryable, actor: UserActor, id: string, query: unknown, requestId?: string): Promise<ActivityDTO> {
  await assertFamily(q, actor);
  const activity = await activityOf(deps, q, actor.organizationId, id, query);
  await recordView(deps, q, { organizationId: actor.organizationId, viewerId: actor.userId, childId: id, surface: 'activity', actor, requestId });
  return activity;
}

/** `GET /v1/device/activity?range=` (OK-139, FR-45): the parents' activity for the credential's own child; no view is logged. */
export async function deviceActivity(deps: Deps, q: Queryable, device: DeviceActor, query: unknown): Promise<ActivityDTO> {
  return activityOf(deps, q, device.organizationId, device.userId, query);
}

/** The one builder of a child's activity (the parents' and the device's read). */
async function activityOf(deps: Deps, q: Queryable, orgId: string, id: string, query: unknown): Promise<ActivityDTO> {
  const child = await childForTier(q, id);
  const parsed = activityQuery.safeParse(query ?? {});
  if (!parsed.success) throw errors.validation('range must be today or 7d', { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  const now = deps.now();
  const { rules } = await rulesForChild(q, orgId, id);
  return shapeActivity(q, child, parsed.data.range, now, { rules, devices: await deviceLines(q, orgId, id, now) });
}

// ───────────── what the child is told ─────────────

/** The reader's language: their own or their family's choice, else their browser's, else English. */
export async function readerLang(q: Queryable, userId: string, acceptLanguage?: string): Promise<Lang> {
  const chosen = (await localesOf(q, [userId], { withoutDefault: true })).get(userId);
  if (chosen) return lang(chosen);
  const preferred = (acceptLanguage ?? '')
    .split(',')
    .map((p) => p.split(';')[0]!.trim())
    .filter(Boolean);
  return lang(matchLocale(preferred) ?? SERVER_DEFAULT_LOCALE);
}

/** The built-in bedtime routine, untouched, is named in the reader's language. */
function localizeDefaults(rules: FamilyRules, l: Lang): FamilyRules {
  const builtIn = FAMILY_RULE_DEFAULTS.routines[0]!;
  return {
    ...rules,
    routines: rules.routines.map((r) => (JSON.stringify(r) === JSON.stringify(builtIn) ? { ...r, name: l.t('family.routine.bedtime') } : r)),
  };
}

/**
 * What the child is told (OK-129, FR-2): the one builder (`facts.transparencyOf`) for a child of
 * the reader's family, in the reader's language. Exactly what the parent sees: for a teen, time
 * and blocks by category, never apps, sites or videos (PRD §5.9, FR-5; DEF-UAT-01).
 */
async function childTransparency(deps: Deps, q: Queryable, orgId: string, childId: string, l: Lang): Promise<ChildTransparencyDTO> {
  const tierChild = await childForTier(q, childId);
  const { rules } = await rulesForChild(q, orgId, childId);
  return transparencyOf(
    q,
    { orgId, childId, tier: tierAt(tierChild, deps.now()), youtubeTitles: await youtubeTitlesOf(q, childId), rules, shownRules: localizeDefaults(rules, l) },
    l,
  );
}

/** `GET /v1/family/children/:id/transparency`: the parents' preview, in the parent's language. */
export async function transparency(deps: Deps, q: Queryable, actor: UserActor, id: string, acceptLanguage?: string): Promise<ChildTransparencyDTO> {
  await assertFamily(q, actor);
  await childRow(q, actor.organizationId, id);
  return childTransparency(deps, q, actor.organizationId, id, await readerLang(q, actor.userId, acceptLanguage));
}

/** `GET /v1/device/transparency`: the device's own child (from the credential), in the child's language. */
export async function deviceTransparency(deps: Deps, q: Queryable, device: DeviceActor): Promise<ChildTransparencyDTO> {
  await childRow(q, device.organizationId, device.userId);
  return childTransparency(deps, q, device.organizationId, device.userId, await readerLang(q, device.userId));
}

// ───────────── signed delivery to the child's devices ─────────────

/** The family resolver the device points its DNS at (ADR-0005; from a built-in list). */
export const RESOLVER_ENDPOINT_ID = 'family-default';
/** A signed document is good for 8 days; then the device is stale (ADR-0008, R2-6). */
export const RULES_VALID_MS = 8 * 86_400_000;

/**
 * The signed `family-rules.v1` document for a child's device (OK-113): the resolved rules
 * with grants, the protected list of the child's jurisdiction chain, the tier, the adults'
 * names (never an email) and the budget facts. Same Ed25519 envelope as the device policy.
 * Read in one REPEATABLE READ transaction (CR1-2), so the rules, grants, tier, protected list
 * and revision come from one snapshot: a save committed meanwhile can't pair revision N+1 with
 * revision N's rules. `issued_at` is now on every fetch: the device accepts the same revision
 * with a later `issued_at` as a refresh (CR1-4).
 */
export async function signedRulesForDevice(deps: Deps, device: DeviceActor): Promise<FamilyRulesResponse> {
  return withTx(deps.pool, (q) => signedRules(deps, q, device), { isolation: 'repeatable read' });
}

/** Signs a `family-rules.v1` payload (either variant) with the policy key (ADR-0008). */
function sign(deps: Deps, payload: FamilyRulesPayloadV1 | FamilyRulesLifecycleV1): FamilyRulesResponse {
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const key = deps.config.policySigningKey;
  return { payload_b64: bytes.toString('base64'), signature_b64: signEd25519(key.privateKey, bytes).toString('base64'), key_id: key.keyId };
}

/**
 * The lifecycle-only document (v1.2 review CR2v-3, CR2v-6) for a device that is `ended`,
 * `released` or `paused`: the lifecycle, the removal protection and `protection_until`, and
 * nothing else — no rules, lists, budgets or names. It needs no active child and no child
 * profile (a removed child's are gone). `ended` and `released` carry `off`; `paused` keeps the
 * device's protection (containment never releases), off only while consent is lost (RC14-1).
 */
async function lifecycleOnly(
  deps: Deps,
  q: Queryable,
  device: DeviceActor,
  dev: { lifecycle_state: FamilyRulesLifecycleV1['lifecycle']['state']; lifecycle_reason: string | null; removal_protection: 'on' | 'off'; removal_secret_version: number | null; protection_until: string | null },
  now: Date,
): Promise<FamilyRulesResponse> {
  const consentLost = ['revoked', 'rejected'].includes(await consentStatus(q, device.organizationId));
  return sign(deps, {
    type: 'family-rules',
    schema: 'family-rules.v1',
    minor: FAMILY_RULES_V1_MINOR,
    device_id: device.deviceId,
    revision: await revisionOf(q, device.organizationId),
    issued_at: now.toISOString(),
    not_after: new Date(now.getTime() + RULES_VALID_MS).toISOString(),
    server_time: now.toISOString(),
    lifecycle: { state: dev.lifecycle_state, ...(dev.lifecycle_reason ? { reason: dev.lifecycle_reason } : {}) },
    removal_protection: dev.lifecycle_state === 'paused' && !consentLost ? dev.removal_protection : 'off',
    removal_secret_version: dev.removal_secret_version ?? 0,
    ...(dev.protection_until ? { protection_until: dev.protection_until } : {}),
  });
}

/** A child's bonus minutes for one local date (`daily_bonuses`, OK-123); 0 when none. */
async function bonusFor(q: Queryable, orgId: string, childId: string, localDate: string): Promise<{ local_date: string; minutes: number }> {
  const r = await one<{ minutes: number }>(q, 'SELECT minutes FROM daily_bonuses WHERE organization_id = $1 AND child_id = $2 AND local_date = $3', [orgId, childId, localDate]);
  return { local_date: localDate, minutes: r?.minutes ?? 0 };
}

async function signedRules(deps: Deps, q: Queryable, device: DeviceActor): Promise<FamilyRulesResponse> {
  // CC-1: one clock for what is signed — the database's, read first so that the snapshot can't
  // hold an approval stamped after it; refused when this instance's clock is more than 60 s off.
  const dbTime = await signingNow(deps, q, 'family_rules');
  // Removal protection (OK-163a, ADR-0016, arch §16.1): this device's own state only.
  // `protection_until` never moves later (CR2v-1): the child's stored date (053), else its own copy.
  const dev = await one<{
    removal_protection: 'on' | 'off';
    removal_secret_version: number | null;
    lifecycle_state: FamilyRulesPayloadV1['lifecycle']['state'];
    lifecycle_reason: string | null;
    protection_until: string | null;
  }>(
    q,
    `SELECT d.removal_protection, d.removal_secret_version, d.lifecycle_state, d.lifecycle_reason,
            least(c.protection_until, make_date(c.birth_year + 18, c.birth_month, 1), d.protection_until)::text AS protection_until
     FROM devices d LEFT JOIN child_profiles c ON c.user_id = d.user_id WHERE d.id = $1`,
    [device.deviceId],
  );
  if (!dev) throw errors.notFound('Family rules');
  if (dev.lifecycle_state === 'ended' || dev.lifecycle_state === 'released' || dev.lifecycle_state === 'paused') {
    return lifecycleOnly(deps, q, device, { ...dev, lifecycle_state: dev.lifecycle_state }, dbTime);
  }
  const child = await one<{ locale: string | null }>(
    q,
    `SELECT u.locale FROM users u JOIN organizations o ON o.id = u.organization_id
     WHERE u.id = $1 AND u.org_role = 'child' AND u.status = 'active' AND o.kind = 'family'`,
    [device.userId],
  );
  if (!child) throw errors.notFound('Family rules');
  const tierChild = await childForTier(q, device.userId);
  const { rules } = await rulesForChild(q, device.organizationId, device.userId);
  const shield = await protectedFor(q, [tierChild.jurisdiction]);
  const adults = await many<{ name: string }>(
    q,
    `SELECT display_name AS name FROM users WHERE organization_id = $1 AND org_role IN ('org_admin', 'super_admin') AND status = 'active' ORDER BY created_at, display_name, id`,
    [device.organizationId],
  );
  const categoryMap = await one<{ v: number }>(q, 'SELECT coalesce(max(version), 0)::int AS v FROM category_map');
  if (!dev.protection_until) throw errors.notFound('Family rules');
  // An open parent approval (via the app; a shown code never reaches the signed rules), with
  // its own time (CR1v-5): the device bounds the window by it.
  const approval = await one<{ until: Date; approved_at: Date }>(
    q,
    `SELECT expires_at AS until, approved_at FROM device_removal_approvals WHERE device_id = $1 AND via = 'app' AND started_at IS NULL AND expires_at > $2
     ORDER BY expires_at DESC LIMIT 1`,
    [device.deviceId, dbTime.toISOString()],
  );
  // CC-1, belt and braces: a document is never older than the approval it carries, or the
  // device would ignore the approval (CR1v-5) and no later wake would bring it back.
  const now = approval && new Date(approval.approved_at) > dbTime ? new Date(approval.approved_at) : dbTime;
  // RC14-1 (ADR-0004, ADR-0016 rev 2): consent revoked or rejected keeps the rules, protection off.
  const consentLost = ['revoked', 'rejected'].includes(await consentStatus(q, device.organizationId));
  const notice = await rulesNoticeFor(q, device.userId, now);
  const payload: FamilyRulesPayloadV1 = {
    type: 'family-rules',
    schema: 'family-rules.v1',
    minor: FAMILY_RULES_V1_MINOR,
    accepts: { 'usage.v1': USAGE_V1_MINOR, 'heartbeat.v1': HEARTBEAT_V1_MINOR },
    organization_id: device.organizationId,
    child_id: device.userId,
    device_id: device.deviceId,
    revision: await revisionOf(q, device.organizationId),
    issued_at: now.toISOString(),
    not_after: new Date(now.getTime() + RULES_VALID_MS).toISOString(),
    server_time: now.toISOString(),
    lifecycle: { state: dev.lifecycle_state, ...(dev.lifecycle_reason ? { reason: dev.lifecycle_reason } : {}) },
    rules,
    protected_domains: [...new Set(shield.flatMap((r) => (r.domain ? [r.domain] : [])))].sort(),
    protected_apps: [...new Set(shield.flatMap((r) => (r.app_id ? [r.app_id] : [])))].sort(),
    category_map_version: categoryMap?.v ?? 0,
    // OK-1001, OK-208: the current version of each site list; the device fetches what it lacks.
    signed_lists: await currentListVersions(q),
    resolver: { endpoint_id: RESOLVER_ENDPOINT_ID },
    child: { tier: tierAt(tierChild, now), language: child.locale ?? SERVER_DEFAULT_LOCALE, timezone: tierChild.timezone || 'UTC', adults },
    facts: { budget: { daily_minutes: rules.daily_budget } },
    // Today's bonus (OK-123: approved "more time" answers), in the child's timezone.
    bonus: await bonusFor(q, device.organizationId, device.userId, localDateOf(now, tierChild.timezone || 'UTC')),
    removal_protection: consentLost ? 'off' : dev.removal_protection,
    ...(approval ? { removal_allowed_until: new Date(approval.until).toISOString(), removal_allowed_issued_at: new Date(approval.approved_at).toISOString() } : {}),
    removal_secret_version: dev.removal_secret_version ?? 0,
    protection_until: dev.protection_until,
    ...(notice ? { notice } : {}),
  };
  return sign(deps, payload);
}
