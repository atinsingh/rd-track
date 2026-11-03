import { VIEW_BUCKET_MS, VIEWS_DAYS, type ViewSurface, type WhoLookedItem, type WhoLookedList } from '@openkin/contracts';
import type { Deps, DeviceActor, UserActor } from '../../context';
import { many, one, type Queryable } from '../../db/pool';
import { audit } from '../audit/service';
import { dbNow } from '../family/clock';
import { assertFamily } from '../family/service';
import { childForTier } from '../visibility';

/**
 * Who looked (OK-132; FR-47, NFR-9, NFR-3; architecture §4.3 `view_log`, §5.2, §5.3, §6.5).
 *
 * - `recordView` is called by every parent read of a child's day (OK-129), activity (OK-136) and
 *   alerts (OK-133), in the read's transaction: one `view_log` row per viewer, child and surface
 *   per 10 minutes (the first view opens the window), audited as `family.child_viewed`.
 * - `childViews` is the one builder of the list: the parents (child settings, OK-158) and the
 *   child's device read the same items (FR-45; OK-139 asserts parity), so being watched is never
 *   secret. It adds the changes made to the child's profile, field names only, from the audit log.
 */

export interface ViewWrite {
  organizationId: string;
  viewerId: string;
  childId: string;
  surface: ViewSurface;
  /** The parent's session, for the audit row (absent: the viewer as an org admin). */
  actor?: UserActor;
  requestId?: string;
}

/** Logs a view; true when it opened a new 10-minute window (a row and an audit entry). */
export async function recordView(deps: Pick<Deps, 'dbNow'>, q: Queryable, v: ViewWrite): Promise<boolean> {
  await childForTier(q, v.childId);
  const now = await dbNow(deps, q);
  // One window per viewer, child and surface, across API tasks.
  await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`view:${v.childId}:${v.viewerId}:${v.surface}`]);
  const open = await one<{ id: string }>(
    q,
    `SELECT id FROM view_log WHERE organization_id = $1 AND child_id = $2 AND viewer_id = $3 AND surface = $4 AND first_at > $5 LIMIT 1`,
    [v.organizationId, v.childId, v.viewerId, v.surface, new Date(now.getTime() - VIEW_BUCKET_MS).toISOString()],
  );
  if (open) return false;
  await q.query(`INSERT INTO view_log (organization_id, child_id, viewer_id, surface, first_at) VALUES ($1, $2, $3, $4, $5)`, [
    v.organizationId,
    v.childId,
    v.viewerId,
    v.surface,
    now.toISOString(),
  ]);
  // NFR-9: the viewer and the surface; never what was on the page.
  const actor: UserActor = v.actor ?? { kind: 'user', userId: v.viewerId, organizationId: v.organizationId, orgRole: 'org_admin', displayName: '', sessionId: '', mfaVerified: false };
  await audit(q, {
    organizationId: v.organizationId,
    actor,
    action: 'family.child_viewed',
    targetType: 'user',
    targetId: v.childId,
    targetUserId: v.childId,
    requestId: v.requestId,
    metadata: { surface: v.surface },
  });
  return true;
}

/** The profile changes the child sees (OK-132 AC3): an edit (`child.edited` since OK-142a; `family.child_updated` before), and an applied downgrade (OK-142b). */
const CHANGE_ACTIONS = ['child.edited', 'family.child_updated', 'profile.downgrade_applied'];
const FIELD = /^[a-z_]{1,40}$/;

/** The list for one child of the current scope, newest first, the last 90 days. */
async function childViews(deps: Pick<Deps, 'dbNow'>, q: Queryable, orgId: string, childId: string): Promise<WhoLookedList> {
  const now = await dbNow(deps, q);
  const since = new Date(now.getTime() - VIEWS_DAYS * 86_400_000).toISOString();
  const views = await many<{ viewer_name: string | null; surface: ViewSurface; at: Date }>(
    q,
    `SELECT u.display_name AS viewer_name, v.surface, v.first_at AS at FROM view_log v
     LEFT JOIN users u ON u.id = v.viewer_id AND u.organization_id = v.organization_id
     WHERE v.organization_id = $1 AND v.child_id = $2 AND v.first_at > $3`,
    [orgId, childId, since],
  );
  const changes = await many<{ metadata: { fields?: unknown } | null; at: Date }>(
    q,
    `SELECT metadata, created_at AS at FROM audit_logs
     WHERE organization_id = $1 AND target_user_id = $2 AND action = ANY($3::text[]) AND created_at > $4`,
    [orgId, childId, CHANGE_ACTIONS, since],
  );
  const items: (WhoLookedItem & { t: number })[] = [
    ...views.map((v) => ({ kind: 'view' as const, viewer_name: v.viewer_name || 'A parent', surface: v.surface, at: new Date(v.at).toISOString(), t: new Date(v.at).getTime() })),
    ...changes.map((c) => {
      const fields = Array.isArray(c.metadata?.fields) ? (c.metadata.fields as unknown[]) : [];
      // Field names only (never values), sorted, as the contract allows them.
      const field_names = [...new Set(fields.filter((f): f is string => typeof f === 'string' && FIELD.test(f)))].sort().slice(0, 20);
      return { kind: 'change' as const, field_names, at: new Date(c.at).toISOString(), t: new Date(c.at).getTime() };
    }),
  ];
  items.sort((x, y) => y.t - x.t);
  return { child_id: childId, items: items.map(({ t: _t, ...item }) => item) };
}

/** `GET /v1/family/children/:id/views`: another family's child (or no child) is 404. */
export async function familyChildViews(deps: Pick<Deps, 'dbNow'>, q: Queryable, actor: UserActor, childId: string): Promise<WhoLookedList> {
  await assertFamily(q, actor);
  await childForTier(q, childId);
  return childViews(deps, q, actor.organizationId, childId);
}

/** `GET /v1/device/views`: the device's own child, from the credential (FR-45). */
export async function deviceViews(deps: Pick<Deps, 'dbNow'>, q: Queryable, device: DeviceActor): Promise<WhoLookedList> {
  await childForTier(q, device.userId);
  return childViews(deps, q, device.organizationId, device.userId);
}
