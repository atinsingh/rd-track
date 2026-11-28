import {
  MANDATORY_CATEGORIES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_DEFAULTS,
  type FamilyNotificationTemplate,
  type NotificationCategory,
  type NotificationDTO,
  type NotificationPreference,
  type NotificationsResponse,
} from '@rd/contracts';
import type { Deps } from '../../context';
import { many, one, type Queryable } from '../../db/pool';
import { familyEmail, notificationEmail } from '../../email/templates';
import { lang, localesOf, render, SERVER_DEFAULT_LOCALE, type Localized } from '../../i18n';
import type { ServerMessageKey } from '../../i18n/messages/en';
import { metrics } from '../../lib/metrics';
import { enqueue } from '../../jobs/queue';
import { shapeFamilyBell } from './family-bell';

/**
 * The one way anything tells a person something (docs/design/07-product-review.md §3).
 * In-app is written now, in the caller's transaction; email is a queued job, so a slow
 * or failing mail provider never blocks or loses the in-app notice.
 */

export interface NotificationInput {
  kind: string;
  category: NotificationCategory;
  /** Written for each person in their language (G27); a plain string is the same for everyone. */
  title: Localized;
  body: Localized;
  /** In-app path to act on it. */
  link?: string | null;
  /** The domain event behind it: one notification per person per event. */
  eventId?: string | null;
  /**
   * Required for a family organization (OK-107): the email template, and what the notice is
   * about. A family row stores these and generic catalogue keys, never `title` or `body`.
   * Ignored for a business organization.
   */
  emailTemplate?: FamilyNotificationTemplate;
  /**
   * A family notice whose bell text depends on what happened (`removal_protection_changed`:
   * `on` or `off`): the row stores `notify.family.<template>.<variant>.{title,body}`. The email
   * stays the template's one generic text.
   */
  variant?: 'on' | 'off';
  ref?: { type: string; id: string };
  /** In the bell only, whatever the person's email preference (a limit reached, an outcome: OK-134). */
  inAppOnly?: boolean;
  /**
   * Coalesced email (CCb-15): sent at this time, and only if the notice is still unread then
   * (the send skips a family row that was read).
   */
  emailAt?: Date;
}

type Pref = { in_app: boolean; email: boolean };

function effective(category: NotificationCategory, row: Pref | undefined): Pref {
  if (MANDATORY_CATEGORIES.includes(category)) return { in_app: true, email: true };
  return row ?? NOTIFICATION_DEFAULTS[category];
}

/** Notifies active people of the organization; returns how many were notified. */
export async function notify(q: Queryable, orgId: string, userIds: Iterable<string>, n: NotificationInput): Promise<number> {
  let ids = [...new Set(userIds)];
  if (ids.length === 0) return 0;
  const family = (await one<{ kind: string }>(q, 'SELECT kind FROM organizations WHERE id = $1', [orgId]))?.kind === 'family';
  if (family && (!n.emailTemplate || !n.ref)) throw new Error('family_notification_needs_template');
  // Children (doc 08) are never notified. A notice about a child's computer goes to the parents
  // instead, linking to that child; anything else meant for a child is dropped.
  const children = await many<{ id: string }>(q, `SELECT id FROM users WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND org_role = 'child'`, [
    orgId,
    ids,
  ]);
  if (children.length > 0) {
    const childIds = new Set(children.map((c) => c.id));
    ids = ids.filter((id) => !childIds.has(id));
    if (n.category === 'devices') {
      const parents = await many<{ id: string }>(q, `SELECT id FROM users WHERE organization_id = $1 AND org_role = 'org_admin' AND status = 'active'`, [orgId]);
      let sent = 0;
      for (const childId of childIds)
        sent += await notify(q, orgId, parents.map((p) => p.id), { ...n, link: `/family/children/${childId}` });
      if (ids.length === 0) return sent;
      return sent + (await notify(q, orgId, ids, n));
    }
    if (ids.length === 0) return 0;
  }
  const people = await many<{ id: string; in_app: boolean | null; email: boolean | null }>(
    q,
    `SELECT u.id, p.in_app, p.email FROM users u
     LEFT JOIN notification_preferences p ON p.user_id = u.id AND p.category = $3
     WHERE u.organization_id = $1 AND u.id = ANY($2::uuid[]) AND u.status = 'active'`,
    [orgId, ids, n.category],
  );
  const locales = await localesOf(q, people.map((p) => p.id));
  let sent = 0;
  for (const p of people) {
    const chosen = effective(n.category, p.in_app === null ? undefined : { in_app: p.in_app, email: p.email! });
    const pref = n.inAppOnly ? { in_app: true, email: false } : chosen;
    if (!pref.in_app && !pref.email) continue;
    const l = lang(locales.get(p.id) ?? SERVER_DEFAULT_LOCALE);
    // A family stores references and keys only: no child name, note, site, app or time (OK-107).
    const t = family ? n.emailTemplate! : null;
    const row = await one<{ id: string }>(
      q,
      `INSERT INTO notifications (organization_id, user_id, kind, category, title, body, link, event_id, in_app, email_template, ref_type, ref_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (event_id, user_id) WHERE event_id IS NOT NULL DO NOTHING RETURNING id`,
      [
        orgId,
        p.id,
        n.kind,
        n.category,
        t ? `notify.family.${t}${n.variant ? `.${n.variant}` : ''}.title` : render(n.title, l),
        t ? `notify.family.${t}${n.variant ? `.${n.variant}` : ''}.body` : render(n.body, l),
        n.link ?? null,
        n.eventId ?? null,
        pref.in_app,
        t,
        t ? n.ref!.type : null,
        t ? n.ref!.id : null,
      ],
    );
    if (!row) continue;
    if (pref.email) await enqueue(q, 'notification.email', { notification_id: row.id }, { organizationId: orgId, maxAttempts: 6, ...(n.emailAt ? { runAt: n.emailAt } : {}) });
    sent++;
  }
  return sent;
}

/** Worker: sends one notification's email once. Throws to let the queue retry. */
export async function sendNotificationEmail(deps: Deps, q: Queryable, notificationId: string): Promise<void> {
  const kind = await one<{ kind: string }>(
    q,
    'SELECT o.kind FROM notifications n JOIN organizations o ON o.id = n.organization_id WHERE n.id = $1',
    [notificationId],
  );
  if (kind?.kind === 'family') return sendFamilyNotificationEmail(deps, q, notificationId);
  const n = await one<{ title: string; body: string; link: string | null; category: NotificationCategory; email: string; org_name: string; user_id: string }>(
    q,
    `SELECT n.title, n.body, n.link, n.category, u.email, o.name AS org_name, u.id AS user_id
     FROM notifications n JOIN users u ON u.id = n.user_id JOIN organizations o ON o.id = n.organization_id
     WHERE n.id = $1 AND n.emailed_at IS NULL AND u.status = 'active'`,
    [notificationId],
  );
  if (!n) return;
  const l = lang((await localesOf(q, [n.user_id])).get(n.user_id) ?? SERVER_DEFAULT_LOCALE);
  await deps.email.send(notificationEmail({ to: n.email, orgName: n.org_name, title: n.title, body: n.body, link: n.link, category: n.category, webUrl: deps.config.webUrl, l }));
  await q.query('UPDATE notifications SET emailed_at = now() WHERE id = $1', [notificationId]);
}

/**
 * A family notification's email (OK-107): only the template and the recipient are read, never
 * the stored text. A family row without a template is refused, counted and never sent. A row
 * the parent has already read in the bell is not emailed (CCb-15: the email is for what is
 * still unread when it is due), nor one about an alert that has closed by then (CCc-7: the
 * extension came back after 2 minutes).
 */
async function sendFamilyNotificationEmail(deps: Deps, q: Queryable, notificationId: string): Promise<void> {
  const n = await one<{ email_template: FamilyNotificationTemplate | null; email: string; user_id: string }>(
    q,
    `SELECT n.email_template, u.email, u.id AS user_id FROM notifications n JOIN users u ON u.id = n.user_id
     WHERE n.id = $1 AND n.emailed_at IS NULL AND n.read_at IS NULL AND NOT n.email_refused AND u.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM family_alerts f WHERE n.ref_type = 'family_alert' AND f.id = n.ref_id AND f.organization_id = n.organization_id AND f.closed_at IS NOT NULL)`,
    [notificationId],
  );
  if (!n) return;
  if (!n.email_template) {
    await q.query('UPDATE notifications SET email_refused = true WHERE id = $1', [notificationId]);
    metrics.inc('email_refused_total', { template: 'none' });
    return;
  }
  const l = lang((await localesOf(q, [n.user_id])).get(n.user_id) ?? SERVER_DEFAULT_LOCALE);
  await deps.email.send(familyEmail(n.email, { template: n.email_template, l, webUrl: deps.config.openkinWebUrl }));
  await q.query('UPDATE notifications SET emailed_at = now() WHERE id = $1', [notificationId]);
}
// ── end family email

// ───────────── reads and preferences (the signed-in person only) ─────────────

const SELECT = `SELECT id, kind, category, title, body, link, created_at, read_at, email_template, ref_type, ref_id FROM notifications`;

/**
 * The reader's notifications, newest first. A family row holds catalogue keys: they are
 * rendered here in the reader's language, and a row about a request or an alert is rebuilt from
 * its reference by `visibility.shapeNotification` with the child's tier at `now` (OK-134,
 * `family-bell.ts`); its `link` opens that request or alert.
 */
export async function listNotifications(q: Queryable, userId: string, opts: { unreadOnly?: boolean; now?: Date } = {}): Promise<NotificationsResponse> {
  const rows = await many<NotificationDTO & { email_template: string | null; ref_type: string | null; ref_id: string | null }>(
    q,
    `${SELECT} WHERE user_id = $1 AND in_app AND ($2::boolean IS FALSE OR read_at IS NULL) ORDER BY created_at DESC LIMIT 100`,
    [userId, opts.unreadOnly ?? false],
  );
  const family = rows.filter((r) => r.email_template);
  const l = family.length ? lang((await localesOf(q, [userId])).get(userId) ?? SERVER_DEFAULT_LOCALE) : null;
  const shaped = family.length ? await shapeFamilyBell(q, family, opts.now ?? new Date()) : new Map();
  const items = rows.map(({ email_template, ref_type: _type, ref_id: _id, ...r }): NotificationDTO => {
    if (!email_template || !l) return r;
    const s = shaped.get(r.id);
    return { ...r, title: l.t(r.title as ServerMessageKey), body: l.t(r.body as ServerMessageKey), ...(s ? { link: s.link, shaped: s } : {}) };
  });
  return { items, unread: await unreadCount(q, userId) };
}

export async function unreadCount(q: Queryable, userId: string): Promise<number> {
  const r = await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND in_app AND read_at IS NULL', [userId]);
  return r?.n ?? 0;
}

/** False when the notification is not the reader's own (another person's, or another family's). */
export async function markRead(q: Queryable, userId: string, id: string): Promise<boolean> {
  const r = await q.query('UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2', [id, userId]);
  return Boolean(r.rowCount);
}

export async function markAllRead(q: Queryable, userId: string): Promise<number> {
  const r = await q.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [userId]);
  return r.rowCount ?? 0;
}

export async function preferencesFor(q: Queryable, userId: string): Promise<NotificationPreference[]> {
  const rows = await many<{ category: NotificationCategory; in_app: boolean; email: boolean }>(
    q,
    'SELECT category, in_app, email FROM notification_preferences WHERE user_id = $1',
    [userId],
  );
  return NOTIFICATION_CATEGORIES.map((category) => ({
    category,
    ...effective(category, rows.find((r) => r.category === category)),
    mandatory: MANDATORY_CATEGORIES.includes(category),
  }));
}

export async function updatePreferences(
  q: Queryable,
  orgId: string,
  userId: string,
  items: { category: NotificationCategory; in_app: boolean; email: boolean }[],
): Promise<NotificationPreference[]> {
  for (const i of items) {
    if (MANDATORY_CATEGORIES.includes(i.category)) continue; // can't be turned off; nothing to store
    await q.query(
      `INSERT INTO notification_preferences (organization_id, user_id, category, in_app, email) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, category) DO UPDATE SET in_app = EXCLUDED.in_app, email = EXCLUDED.email, updated_at = now()`,
      [orgId, userId, i.category, i.in_app, i.email],
    );
  }
  return preferencesFor(q, userId);
}
