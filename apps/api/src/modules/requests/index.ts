import { createHash } from 'node:crypto';
import {
  CLIENT_REQUEST_ID_DAYS,
  DEVICE_REQUEST_V1_MINOR,
  NEVER_COLLECTED_KEYS,
  REQUESTS_PER_CHILD_DAY,
  REMOVAL_REQUEST_LIFETIME_MS,
  deviceRequestV1,
  isUrlShaped,
  localDateOf,
  normalizeDomain,
  requestExpiresAt,
  answerMismatch,
  familyRequestsQuery,
  requestAnswer,
  type AppLocale,
  type DeviceRequestCreated,
  type DeviceRequestV1,
  type RequestDTO,
  type RequestList,
} from '@openkin/contracts';
import type { Deps, DeviceActor, UserActor } from '../../context';
import { many, one, withTx, type Queryable } from '../../db/pool';
import { lang, SERVER_DEFAULT_LOCALE, type Lang } from '../../i18n';
import { AppError, errors } from '../../lib/errors';
import { metrics } from '../../lib/metrics';
import { parse } from '../../lib/validate';
import { forEachOrganization } from '../../jobs/system-jobs';
import { alertsWriter } from '../alerts';
import { audit } from '../audit/service';
import { notify } from '../engine/notify';
import { dbNow } from '../family/clock';
import { bumpRevision } from '../family/revision';
import { assertFamily, readerLang, rulesForChild } from '../family/service';
import { notifyChildInbox } from '../family/sync';
import { shapeRequest, type RequestRow } from '../visibility';
import { isProtectedDomain, protectedFor, protectedRefusal } from '../protected';
import { rateLimited } from '../devices/limits';

/**
 * Requests from a child's device (OK-122; FR-34, FR-35, FR-28, FR-39, FR-77, FR-79;
 * architecture §5.3, §6.4): ask for more time, or to unblock a site. The child and the device
 * come from the credential. The note and the target are stored as asked, for every tier (PRD
 * §5.9), and go nowhere else: the parents' notifications carry a reference and a template key
 * only (OK-107), and nothing of the body is logged. Answers, grants and expiry are OK-123; the
 * device's own read is OK-160.
 */

/**
 * The body (`device-request.v1`). A URL, path or query as the target, or a key that is never
 * collected (`url`, `content`, `message`, `keystrokes`), is 400 `forbidden_field` (FR-6, a
 * privacy signal, like `usage.v1`); any other schema failure is `validation_failed`. Paths only.
 */
export function parseDeviceRequest(input: unknown): DeviceRequestV1 {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (body && typeof body.minor === 'number' && Number.isInteger(body.minor) && body.minor > DEVICE_REQUEST_V1_MINOR) {
    throw new AppError(400, 'unsupported_minor', `This server reads device-request.v1 up to minor ${DEVICE_REQUEST_V1_MINOR}.`, { max_minor: DEVICE_REQUEST_V1_MINOR });
  }
  const forbidden: { path: string; message: string }[] = [];
  for (const k of NEVER_COLLECTED_KEYS) if (body && k in body) forbidden.push({ path: k, message: 'never collected' });
  if (body && typeof body.target === 'string' && isUrlShaped(body.target)) {
    forbidden.push({ path: 'target', message: 'a registrable domain only: no scheme, port, path, query or fragment' });
  }
  if (forbidden.length) throw new AppError(400, 'forbidden_field', 'This field is never collected.', forbidden);
  return parse(deviceRequestV1, input);
}

interface ChildRow {
  jurisdiction: string;
  timezone: string;
  locale: AppLocale | null;
}

export async function createDeviceRequest(deps: Deps, q: Queryable, device: DeviceActor, body: DeviceRequestV1): Promise<DeviceRequestCreated> {
  const now = await dbNow(deps, q);
  // One child's requests are serialised (across API tasks too): the open and daily checks below
  // then hold; the partial unique index is the backstop.
  const child = await one<ChildRow>(
    q,
    `SELECT c.jurisdiction, coalesce(u.timezone, 'UTC') AS timezone, u.locale FROM child_profiles c JOIN users u ON u.id = c.user_id
     WHERE c.user_id = $1 AND c.organization_id = $2 FOR UPDATE OF c`,
    [device.userId, device.organizationId],
  );
  if (!child) throw new AppError(404, 'not_found', 'Not found');
  // The child reads these messages on their device, in their language.
  const l = lang(child.locale ?? SERVER_DEFAULT_LOCALE);

  // D2 (CR1b-6): a replayed ask (a 201 lost in transit, the offline queue) answers the original
  // 201, with the same request id, whatever became of it; nothing is stored or notified again.
  if (body.client_request_id) {
    const seen = await one<CreatedRow>(
      q,
      `SELECT id, kind, minutes, target, created_at, expires_at FROM time_requests
       WHERE organization_id = $1 AND device_id = $2 AND client_request_id = $3 AND created_at > $4 ORDER BY created_at DESC LIMIT 1`,
      [device.organizationId, device.deviceId, body.client_request_id, new Date(now.getTime() - CLIENT_REQUEST_ID_DAYS * 86_400_000).toISOString()],
    );
    if (seen) {
      metrics.inc('device_requests_total', { result: 'replayed' });
      return created(seen);
    }
  }
  // D3 (CR1b-6): more time asked on an earlier local day (an offline queue's replay) would be
  // credited to today: refused, and the device drops it.
  const localDate = localDateOf(now, child.timezone);
  if (body.kind === 'more_time' && body.local_date !== undefined && body.local_date < localDate) {
    throw new AppError(422, 'request_stale', l.t('error.request_stale'), { message_key: 'error.request_stale' });
  }

  // CCb-5 (OK-163b): the checks are ordered by kind. "Ask a parent" to remove Openkin is the
  // honest exit FR-87 promises: it is never switched off (FR-28), never blocked by another open
  // request, and never refused by the daily cap (it still counts toward it).
  const removal = body.kind === 'removal';
  // FR-28: asking can be turned off per child (the Rules row is stretch OK-175).
  const { rules } = await rulesForChild(q, device.organizationId, device.userId);
  if (!removal && !rules.allow_requests) throw new AppError(403, 'requests_disabled', l.t('error.requests_disabled'), { message_key: 'error.requests_disabled' });

  // FR-77 (S1-14): a help line is never a request target; nothing is written.
  const target = body.kind === 'unblock_site' ? normalizeDomain(body.target)! : null;
  if (target && isProtectedDomain(target, await protectedFor(q, [child.jurisdiction]))) throw protectedRefusal(l);

  // FR-36: a request past its expiry is expired, even before the expiry job (OK-123) gets to it,
  // through the job's own path (CCb-4): the outcome alert and the device wake are the same.
  await expireRequests(deps, q, { orgId: device.organizationId, childId: device.userId, now });
  // FR-34: one open request per child; a `removal` request is exempt, and one is open per device
  // (OK-163b; the unique index `time_requests_one_open_removal` is the backstop).
  const open = await one<{ id: string }>(
    q,
    removal
      ? `SELECT id FROM time_requests WHERE organization_id = $1 AND device_id = $2 AND status IN ('open', 'talking') AND kind = 'removal' LIMIT 1`
      : `SELECT id FROM time_requests WHERE organization_id = $1 AND child_id = $2 AND status IN ('open', 'talking') AND kind <> 'removal' LIMIT 1`,
    [device.organizationId, removal ? device.deviceId : device.userId],
  );
  if (open) throw new AppError(409, 'request_open', l.t('error.request_open'), { message_key: 'error.request_open' });
  // FR-34: at most 10 a day, every kind counted, in the child's local day.
  const today = (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM time_requests WHERE organization_id = $1 AND child_id = $2 AND local_date = $3`, [
    device.organizationId,
    device.userId,
    localDate,
  ]))!.n;
  if (!removal && today >= REQUESTS_PER_CHILD_DAY) throw rateLimited('requests');

  // A removal request lasts 24 h (CCb-5), not until the child's midnight.
  const expires = removal ? new Date(now.getTime() + REMOVAL_REQUEST_LIFETIME_MS) : requestExpiresAt(now, child.timezone);
  const row = (await one<CreatedRow>(
    q,
    `INSERT INTO time_requests (organization_id, child_id, device_id, kind, minutes, target, note, status, local_date, created_at, expires_at, client_request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', $8, $9, $10, $11) RETURNING id, kind, minutes, target, created_at, expires_at`,
    [
      device.organizationId,
      device.userId,
      device.deviceId,
      body.kind,
      body.kind === 'more_time' ? body.minutes : null,
      target,
      body.note ?? null,
      localDate,
      now.toISOString(),
      expires.toISOString(),
      body.client_request_id ?? null,
    ],
  ))!;

  // FR-39, AC1/AC7: both parents, in this transaction; the email is a queued job. A reference
  // and a template only: no child name, note, site or minutes (OK-107, OK-159).
  const parents = await many<{ id: string }>(q, `SELECT id FROM users WHERE organization_id = $1 AND org_role = 'org_admin' AND status = 'active'`, [
    device.organizationId,
  ]);
  await notify(
    q,
    device.organizationId,
    parents.map((p) => p.id),
    {
      kind: 'family.request_created',
      category: 'approvals',
      title: removal ? 'removal_request' : 'new_request',
      body: removal ? 'removal_request' : 'new_request',
      link: '/family/requests',
      // Its own email (CCb-5): the parent sees it isn't a time ask. No child data in either.
      emailTemplate: removal ? 'removal_request' : 'new_request',
      ref: { type: 'time_request', id: row.id },
    },
  );
  metrics.observe('request_to_notification_seconds', Math.max(0, ((await dbNow(deps, q)).getTime() - now.getTime()) / 1000));
  metrics.inc('device_requests_total', { result: 'created' });

  return created(row);
}

interface CreatedRow {
  id: string;
  kind: 'more_time' | 'unblock_site' | 'removal';
  minutes: number | null;
  target: string | null;
  created_at: string;
  expires_at: string;
}

/** The 201 body of an ask, from its row: the same for the first answer and for a replay (D2). */
function created(row: CreatedRow): DeviceRequestCreated {
  return {
    id: row.id,
    kind: row.kind,
    status: 'open',
    ...(row.minutes !== null ? { minutes: row.minutes } : {}),
    ...(row.target !== null ? { target: row.target } : {}),
    created_at: new Date(row.created_at).toISOString(),
    expires_at: new Date(row.expires_at).toISOString(),
  };
}

// ───────────── answers (OK-123), the parents' list and expiry ─────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every read of a request: the row and the answering parent's name, for `visibility.shapeRequest`. */
export const REQUEST_SELECT = `SELECT t.id, t.child_id, t.kind, t.minutes, t.target, t.note, t.status, t.created_at, t.expires_at,
  t.answer_minutes, t.answer_note, p.display_name AS answered_by_name, t.answered_at, t.device_id, dv.name AS device_name
  FROM time_requests t LEFT JOIN users p ON p.id = t.answered_by LEFT JOIN devices dv ON dv.id = t.device_id`;

/** How an answer reads in a sentence ("+15 min", "Not now", "Allowed"), in `l`. */
function answerLabel(l: Lang, row: Pick<RequestRow, 'status' | 'answer_minutes'>): string {
  if (row.status === 'not_now') return l.t('request.answer.not_now');
  return row.answer_minutes !== null ? l.t('request.answer.minutes', { minutes: row.answer_minutes }) : l.t('request.answer.allowed');
}

/**
 * `POST /v1/family/requests/:id/answer` (OK-123, FR-36; architecture §5.2, §6.4). One
 * conditional UPDATE decides: the first parent's answer wins, and a request past its expiry
 * can't be answered. Then, in the same transaction:
 * - an approved `more_time` adds the parent's minutes to the child's bonus for their local
 *   date now (`daily_bonuses`); an approved unblock writes a `rule_grants` row (the resolver
 *   unions it; the parents' documents are untouched);
 * - either one changes the signed `family-rules.v1` (`bonus`, `rules`), so the family's
 *   revision is bumped (`rules_changed`), and the device fetches it at its next wake;
 * - every answer notifies `child_inbox` (the device reads `GET /v1/device/requests`, OK-160)
 *   and is audited with the decision, the kind and the minutes: never a note or a target.
 * A later answer is 409 `already_answered` naming who answered and what; an expired request is
 * 410. Nothing is emailed: the answer goes to the child's device only.
 */
export async function answerRequest(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  id: string,
  input: unknown,
  requestId?: string,
  acceptLanguage?: string,
): Promise<RequestDTO> {
  await assertFamily(q, actor);
  if (!UUID.test(id)) throw errors.notFound('Request');
  const body = parse(requestAnswer, input);
  const req = await one<{ kind: RequestRow['kind'] }>(q, 'SELECT kind FROM time_requests WHERE id = $1 AND organization_id = $2', [id, actor.organizationId]);
  if (!req) throw errors.notFound('Request');
  const mismatch = answerMismatch(req.kind, body);
  if (mismatch) {
    throw errors.validation('Request validation failed', [
      { path: mismatch, message: req.kind === 'more_time' ? 'approving more time needs minutes (15, 30 or 60)' : 'only more time is answered with minutes' },
    ]);
  }
  // A `rule_change` (FR-35b, E2) is not approved here, and a `removal` is approved only by the
  // removal approval or the code view (OK-163b, FR-87: step-up), which close it (CC-9, CCc-6).
  // Fail closed.
  if (body.decision === 'approve' && (req.kind === 'rule_change' || req.kind === 'removal')) {
    throw new AppError(422, 'answer_not_supported', 'This kind of request is answered elsewhere.');
  }

  const now = await dbNow(deps, q);
  const status = body.decision === 'approve' ? 'approved' : 'not_now';
  const won = await one<{ child_id: string; kind: RequestRow['kind']; target: string | null; created_at: string }>(
    q,
    `UPDATE time_requests SET status = $3, answer_minutes = $4, answer_note = $5, answered_by = $6, answered_at = $7
     WHERE id = $1 AND organization_id = $2 AND status IN ('open', 'talking') AND expires_at > $7
     RETURNING child_id, kind, target, created_at`,
    [id, actor.organizationId, status, status === 'approved' && req.kind === 'more_time' ? body.minutes : null, body.note ?? null, actor.userId, now.toISOString()],
  );
  if (!won) {
    // Someone answered first (a concurrent UPDATE waits for their commit, then finds nothing
    // to change), or it expired.
    const cur = (await one<RequestRow>(q, `${REQUEST_SELECT} WHERE t.id = $1 AND t.organization_id = $2`, [id, actor.organizationId]))!;
    const l = await readerLang(q, actor.userId, acceptLanguage);
    if (cur.status === 'approved' || cur.status === 'not_now') {
      const name = cur.answered_by_name ?? '';
      const answer = answerLabel(l, cur);
      throw errors.conflict('already_answered', l.t('error.already_answered', { name, answer }), {
        answered_by_name: name,
        answer,
        decision: cur.status === 'approved' ? 'approve' : 'not_now',
        ...(cur.answer_minutes !== null ? { minutes: cur.answer_minutes } : {}),
        answered_at: new Date(cur.answered_at!).toISOString(),
      });
    }
    throw new AppError(410, 'request_expired', l.t('error.request_expired'));
  }

  // RC-9 (OK-151): how long a child waited for an answer, by channel (the app; email links later).
  metrics.observe('request_to_answer_seconds', Math.max(0, (now.getTime() - new Date(won.created_at).getTime()) / 1000), { channel: 'app' });
  if (status === 'approved') {
    if (won.kind === 'more_time') {
      const tz = (await one<{ tz: string }>(q, `SELECT coalesce(timezone, 'UTC') AS tz FROM users WHERE id = $1`, [won.child_id]))!.tz;
      await q.query(
        `INSERT INTO daily_bonuses (organization_id, child_id, local_date, minutes, source, granted_by, updated_at)
         VALUES ($1, $2, $3, $4, 'request', $5, $6)
         ON CONFLICT (organization_id, child_id, local_date)
         DO UPDATE SET minutes = least(1440, daily_bonuses.minutes + EXCLUDED.minutes), source = 'request', granted_by = EXCLUDED.granted_by, updated_at = EXCLUDED.updated_at`,
        [actor.organizationId, won.child_id, localDateOf(now, tz), body.minutes, actor.userId, now.toISOString()],
      );
    } else {
      // An unblock: a grant the resolver unions into the child's rules (one active grant per
      // target is enough).
      await q.query(
        `INSERT INTO rule_grants (organization_id, child_id, kind, target, request_id, granted_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (child_id, kind, target) WHERE revoked_at IS NULL DO NOTHING`,
        [actor.organizationId, won.child_id, won.kind === 'unblock_site' ? 'domain' : 'app', won.target, id, actor.userId, now.toISOString()],
      );
    }
    // Signed content changed (the bonus or the rules): the device needs a new document.
    await bumpRevision(q, actor.organizationId, 'request');
  }
  // CCb-4: the outcome, for the other parent ("Ana gave Maya +15 min") and the child (OK-133):
  // the reference, the decision and the minutes, never the note or the target.
  await alertsWriter.requestOutcome(deps, q, {
    organizationId: actor.organizationId,
    childId: won.child_id,
    requestId: id,
    requestKind: won.kind,
    decision: body.decision,
    ...(status === 'approved' && won.kind === 'more_time' && body.minutes !== undefined ? { minutes: body.minutes } : {}),
    by: actor.userId,
    at: now,
  });
  await resolveRequestNotices(q, actor.organizationId, [id], now);
  await notifyChildInbox(q, won.child_id);
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'request.answered',
    targetType: 'time_request',
    targetId: id,
    targetUserId: won.child_id,
    requestId,
    metadata: { decision: body.decision, kind: won.kind, ...(status === 'approved' && won.kind === 'more_time' ? { minutes: body.minutes } : {}) },
  });
  const row = (await one<RequestRow>(q, `${REQUEST_SELECT} WHERE t.id = $1`, [id]))!;
  return shapeRequest(row, now);
}

/** The SQL condition of a list filter (`now` is `$2`). Open past expiry counts as expired. */
const FILTERS: Record<string, string> = {
  open: `t.status IN ('open', 'talking') AND t.expires_at > $2`,
  answered: `t.status IN ('approved', 'not_now')`,
  expired: `(t.status = 'expired' OR (t.status IN ('open', 'talking') AND t.expires_at <= $2))`,
};
/** Requests are kept 90 days (architecture §4.3); the list shows no more. */
const LIST_DAYS = 90;
const LIST_MAX = 200;

/**
 * `GET /v1/family/requests?status=&child=` (architecture §5.2; the Requests screen, OK-124):
 * newest first, each shaped by `visibility.shapeRequest`, the same DTO the child's device
 * reads (OK-160). A child id from another family matches nothing.
 */
export async function listFamilyRequests(deps: Deps, q: Queryable, actor: UserActor, query: unknown): Promise<RequestList> {
  await assertFamily(q, actor);
  const f = parse(familyRequestsQuery, query);
  const now = await dbNow(deps, q);
  const rows = await many<RequestRow>(
    q,
    `${REQUEST_SELECT} WHERE t.organization_id = $1 AND t.created_at > $2::timestamptz - make_interval(days => ${LIST_DAYS})
       ${f.status ? `AND ${FILTERS[f.status]}` : ''} ${f.child ? 'AND t.child_id = $3' : ''}
     ORDER BY t.created_at DESC, t.id DESC LIMIT ${LIST_MAX}`,
    [actor.organizationId, now.toISOString(), ...(f.child ? [f.child] : [])],
  );
  return { items: rows.map((r) => shapeRequest(r, now)) };
}

// ───────────── the device's read (OK-160) ─────────────

/**
 * The first time the device reads an answer, `answer_to_device_seconds` is observed (OK-123
 * AC7, NFR-11): once per answer, across reads and API tasks (one conditional UPDATE).
 */
async function markDelivered(q: Queryable, device: DeviceActor, ids: string[], now: Date): Promise<void> {
  if (!ids.length) return;
  const seen = await many<{ answered_at: string }>(
    q,
    `UPDATE time_requests SET answer_delivered_at = $4
     WHERE organization_id = $1 AND child_id = $2 AND id = ANY($3::uuid[]) AND answered_at IS NOT NULL AND answer_delivered_at IS NULL
     RETURNING answered_at`,
    [device.organizationId, device.userId, ids, now.toISOString()],
  );
  for (const s of seen) metrics.observe('answer_to_device_seconds', Math.max(0, (now.getTime() - new Date(s.answered_at).getTime()) / 1000));
}

/**
 * `GET /v1/device/requests` (OK-160; FR-34, FR-36, FR-45; architecture §5.3): the device's child's
 * requests that are open, or were answered or expired during the child's local today, newest
 * first, each built by `visibility.shapeRequest` — the parents' builder, so the child sees what
 * the parents see. The child comes from the credential; nothing in the call names one.
 */
export async function deviceRequests(deps: Deps, q: Queryable, device: DeviceActor): Promise<RequestList> {
  const now = await dbNow(deps, q);
  const tz = (await one<{ tz: string }>(q, `SELECT coalesce(timezone, 'UTC') AS tz FROM users WHERE id = $1 AND organization_id = $2`, [device.userId, device.organizationId]))?.tz;
  if (!tz) throw errors.notFound('Requests');
  const today = localDateOf(now, tz);
  const rows = await many<RequestRow>(
    q,
    `${REQUEST_SELECT}
     WHERE t.organization_id = $1 AND t.child_id = $2 AND (
       (t.status IN ('open', 'talking') AND t.expires_at > $3)
       OR (t.answered_at IS NOT NULL AND (t.answered_at AT TIME ZONE $4)::date = $5::date)
       OR (t.status IN ('expired', 'open', 'talking') AND t.expires_at <= $3 AND (t.expires_at AT TIME ZONE $4)::date = $5::date))
     ORDER BY t.created_at DESC, t.id DESC LIMIT ${LIST_MAX}`,
    [device.organizationId, device.userId, now.toISOString(), tz, today],
  );
  await markDelivered(q, device, rows.map((r) => r.id), now);
  return { items: rows.map((r) => shapeRequest(r, now)) };
}

/** `GET /v1/device/requests/:id`: one of the device's child's requests; any other id is 404 (OK-160 AC2). */
export async function deviceRequest(deps: Deps, q: Queryable, device: DeviceActor, id: string): Promise<RequestDTO> {
  if (!UUID.test(id)) throw errors.notFound('Request');
  const now = await dbNow(deps, q);
  const row = await one<RequestRow>(q, `${REQUEST_SELECT} WHERE t.id = $1 AND t.organization_id = $2 AND t.child_id = $3`, [id, device.organizationId, device.userId]);
  if (!row) throw errors.notFound('Request');
  await markDelivered(q, device, [row.id], now);
  return shapeRequest(row, now);
}

/** A strong ETag of a response body (OK-160 AC4): the tray sends it back as `If-None-Match`. */
export function etagOf(body: unknown): string {
  return `"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;
}

/**
 * The one path to `expired` (code counsel Batch 2, CCb-4): open requests of a family (or of one
 * child) past `expires_at` become `expired`; each writes its `request_outcome` alert ("Not
 * answered", `request:<id>:outcome`) and the children's devices are woken. The expiry job and
 * `createDeviceRequest` both call it, so the outcome never depends on which path got there first.
 */
/**
 * OK-134 (CCb-4, CCb-15): once a request is answered or has expired, its `new_request` notice
 * is resolved (read) in every parent's bell; the outcome alert is the new notice. The three
 * paths to a closed request call it: an answer, an expiry, and an approval or a code view that
 * closes a `removal` request (CR1c-4, `family/removal.ts`).
 */
export async function resolveRequestNotices(q: Queryable, orgId: string, ids: string[], now: Date): Promise<void> {
  if (!ids.length) return;
  await q.query(`UPDATE notifications SET read_at = $3 WHERE organization_id = $1 AND ref_type = 'time_request' AND ref_id = ANY($2::uuid[]) AND read_at IS NULL`, [
    orgId,
    ids,
    now.toISOString(),
  ]);
}

export async function expireRequests(deps: Pick<Deps, 'now'>, q: Queryable, o: { orgId: string; childId?: string; now: Date }): Promise<number> {
  const rows = await many<{ id: string; child_id: string; kind: RequestRow['kind'] }>(
    q,
    `UPDATE time_requests SET status = 'expired'
     WHERE organization_id = $1 AND ($2::uuid IS NULL OR child_id = $2) AND status IN ('open', 'talking') AND expires_at <= $3
     RETURNING id, child_id, kind`,
    [o.orgId, o.childId ?? null, o.now.toISOString()],
  );
  for (const r of rows) {
    await alertsWriter.requestOutcome(deps, q, { organizationId: o.orgId, childId: r.child_id, requestId: r.id, requestKind: r.kind, decision: 'expired', at: o.now });
  }
  await resolveRequestNotices(q, o.orgId, rows.map((r) => r.id), o.now);
  for (const child of new Set(rows.map((r) => r.child_id))) await notifyChildInbox(q, child);
  return rows.length;
}

/**
 * System job `requests.expire` (every minute; OK-123 AC5, FR-36): an open request past
 * `expires_at` (the child's local midnight, or 30 minutes after it was sent if later) becomes
 * `expired` through `expireRequests`. Families are selected in the system scope, then each is
 * handled in its own scope and transaction. One family failing is counted
 * (`requests_expire_failures_total`, no ids) and does not stop the others (CCb-4); its
 * transaction rolls back and the next run retries it. Returns how many requests expired.
 */
export async function runRequestExpiry(deps: Deps): Promise<number> {
  // CCb-11 (OK-151): unanswered asks, failures (per family, below) and the run's duration.
  const started = Date.now();
  const now = await dbNow(deps, deps.pool);
  let expired = 0;
  await forEachOrganization(
    deps.pool,
    'requests.expire',
    `SELECT DISTINCT organization_id FROM time_requests WHERE status IN ('open', 'talking') AND expires_at <= $1`,
    [now.toISOString()],
    async (orgId) => {
      try {
        expired += await withTx(deps.pool, (tx) => expireRequests(deps, tx, { orgId, now }));
      } catch {
        metrics.inc('requests_expire_failures_total');
      }
    },
  );
  metrics.inc('requests_expired_unanswered_total', {}, expired);
  metrics.observe('requests_expire_duration_seconds', (Date.now() - started) / 1000);
  return expired;
}
