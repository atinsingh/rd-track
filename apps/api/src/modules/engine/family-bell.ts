import type { NotificationShapedDTO, ProductCategory } from '@openkin/contracts';
import { many, type Queryable } from '../../db/pool';
import { protectedFor, type ProtectedResource } from '../protected';
import { childForTier, shapeNotification, tierAt, type NotificationRow, type WithId } from '../visibility';

/**
 * The family bell, rebuilt at read (OK-134; FR-37, FR-39, FR-5; ADR-0006; architecture §5.6).
 *
 * A family notification row holds catalogue keys and a reference (`ref_type`, `ref_id`), never
 * text (OK-107). Reading the bell follows the reference — a request (`time_request`) or an
 * alert (`family_alert`) — and builds each item through `visibility.shapeNotification` with the
 * child's tier **now**: the child's name in-app; an app or minutes for the detail tier only; a
 * teen's item carries a category at most. A request's site and note never reach the bell, for
 * any tier (CCb-15: "Sam asked to unblock a site"); the Requests screen shows them as asked.
 *
 * `message_key` names the event (`notify.request.<kind>`, `notify.alert.<kind>[.<variant>]`);
 * the web app words it from its catalogue. A reference that no longer resolves (a deleted
 * request, an alert past retention) leaves the row unshaped: the generic text stays.
 */

export const BELL_REF_TYPES = ['time_request', 'family_alert'] as const;

/** A stored row as the bell reads it. */
export interface BellRow {
  id: string;
  kind: string;
  created_at: string | Date;
  read_at: string | Date | null;
  ref_type: string | null;
  ref_id: string | null;
}

interface Referent {
  child_id: string;
  child_name: string;
  message_key: string;
  link: string;
  ref: NotificationRow['ref'];
}

const iso = (v: string | Date) => new Date(v).toISOString();

/** The words of an alert's kind; a limit by its rule, an outcome by its decision. */
function alertKey(kind: string, data: Record<string, unknown>): string {
  if (kind === 'limit_reached' && typeof data.rule_kind === 'string') return `notify.alert.limit_reached.${data.rule_kind}`;
  if (kind === 'request_outcome' && typeof data.decision === 'string') return `notify.alert.request_outcome.${data.decision}`;
  // OK-163b: an administrator's removal reads apart from a blocked attempt; a silence after an
  // approval or a shown code says so ("…after you allowed its removal").
  if (kind === 'removal_attempt' && data.admin_removal === true) return 'notify.alert.removal_attempt.admin_uninstall';
  if (kind === 'device_silent' && typeof data.after === 'string') return `notify.alert.device_silent.after_${data.after}`;
  return `notify.alert.${kind}`;
}

async function referents(q: Queryable, rows: readonly BellRow[]): Promise<Map<string, Referent>> {
  const ids = (type: string) => rows.filter((r) => r.ref_type === type && r.ref_id).map((r) => r.ref_id!);
  const out = new Map<string, Referent>();
  const requests = ids('time_request');
  if (requests.length) {
    for (const r of await many<{ id: string; kind: string; minutes: number | null; child_id: string; child_name: string }>(
      q,
      `SELECT t.id, t.kind, t.minutes, t.child_id, u.display_name AS child_name FROM time_requests t JOIN users u ON u.id = t.child_id WHERE t.id = ANY($1::uuid[])`,
      [requests],
    )) {
      out.set(r.id, {
        child_id: r.child_id,
        child_name: r.child_name,
        message_key: `notify.request.${r.kind}`,
        link: `/family/requests?request=${r.id}`,
        ref: r.kind === 'more_time' && r.minutes !== null ? { minutes: r.minutes } : {},
      });
    }
  }
  const alerts = ids('family_alert');
  if (alerts.length) {
    for (const a of await many<{ id: string; kind: string; data: Record<string, unknown>; child_id: string; child_name: string }>(
      q,
      `SELECT a.id, a.kind, a.data, a.child_id, u.display_name AS child_name FROM family_alerts a JOIN users u ON u.id = a.child_id WHERE a.id = ANY($1::uuid[])`,
      [alerts],
    )) {
      const d = a.data ?? {};
      out.set(a.id, {
        child_id: a.child_id,
        child_name: a.child_name,
        message_key: alertKey(a.kind, d),
        // An outcome opens its request; any other alert, itself.
        link: a.kind === 'request_outcome' && typeof d.request_id === 'string' ? `/family/requests?request=${d.request_id}` : `/family/requests?alert=${a.id}`,
        ref: {
          ...(typeof d.app === 'string' ? { app: d.app } : {}),
          ...(typeof d.minutes === 'number' ? { minutes: d.minutes } : {}),
          ...(typeof d.category === 'string' ? { category: d.category as ProductCategory } : {}),
        },
      });
    }
  }
  return out;
}

/** Shapes the rows that reference a request or an alert; the map holds one item per shaped row id. */
export async function shapeFamilyBell(q: Queryable, rows: readonly BellRow[], now: Date): Promise<Map<string, NotificationShapedDTO>> {
  const refs = await referents(q, rows);
  const children = new Map<string, WithId | null>();
  const shields = new Map<string, ProtectedResource[]>();
  const out = new Map<string, NotificationShapedDTO>();
  for (const row of rows) {
    const ref = row.ref_id ? refs.get(row.ref_id) : undefined;
    if (!ref) continue;
    if (!children.has(ref.child_id)) children.set(ref.child_id, await childForTier(q, ref.child_id).catch(() => null));
    const child = children.get(ref.child_id);
    if (!child) continue;
    if (!shields.has(child.jurisdiction)) shields.set(child.jurisdiction, await protectedFor(q, [child.jurisdiction]));
    const shaped = shapeNotification(
      {
        id: row.id,
        kind: row.kind,
        child_id: ref.child_id,
        child_name: ref.child_name,
        created_at: iso(row.created_at),
        read_at: row.read_at ? iso(row.read_at) : null,
        message_key: ref.message_key,
        link: ref.link,
        ref: ref.ref,
      },
      tierAt(child, now),
      shields.get(child.jurisdiction)!,
    );
    // Optional vars are absent, never undefined-valued keys on the wire.
    out.set(row.id, { ...shaped, vars: Object.fromEntries(Object.entries(shaped.vars).filter(([, v]) => v !== undefined)) } as NotificationShapedDTO);
  }
  return out;
}
