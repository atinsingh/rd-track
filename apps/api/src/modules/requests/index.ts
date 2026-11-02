import {
  DEVICE_REQUEST_V1_MINOR,
  NEVER_COLLECTED_KEYS,
  REQUESTS_PER_CHILD_DAY,
  deviceRequestV1,
  isUrlShaped,
  localDateOf,
  normalizeDomain,
  requestExpiresAt,
  type AppLocale,
  type DeviceRequestCreated,
  type DeviceRequestV1,
} from '@openkin/contracts';
import type { Deps, DeviceActor } from '../../context';
import { many, one, type Queryable } from '../../db/pool';
import { lang, SERVER_DEFAULT_LOCALE } from '../../i18n';
import { AppError } from '../../lib/errors';
import { metrics } from '../../lib/metrics';
import { parse } from '../../lib/validate';
import { notify } from '../engine/notify';
import { dbNow } from '../family/clock';
import { rulesForChild } from '../family/service';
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

  // FR-28: asking can be turned off per child (the Rules row is stretch OK-175).
  const { rules } = await rulesForChild(q, device.organizationId, device.userId);
  if (!rules.allow_requests) throw new AppError(403, 'requests_disabled', l.t('error.requests_disabled'), { message_key: 'error.requests_disabled' });

  // FR-77 (S1-14): a help line is never a request target; nothing is written.
  const target = body.kind === 'unblock_site' ? normalizeDomain(body.target)! : null;
  if (target && isProtectedDomain(target, await protectedFor(q, [child.jurisdiction]))) throw protectedRefusal(l);

  // FR-36: a request past its expiry is expired, even before the expiry job (OK-123) gets to it.
  await q.query(
    `UPDATE time_requests SET status = 'expired' WHERE organization_id = $1 AND child_id = $2 AND status IN ('open', 'talking') AND expires_at <= $3`,
    [device.organizationId, device.userId, now.toISOString()],
  );
  // FR-34: one open request per child (a `removal` request is exempt, OK-163b).
  const open = await one<{ id: string }>(
    q,
    `SELECT id FROM time_requests WHERE organization_id = $1 AND child_id = $2 AND status IN ('open', 'talking') AND kind <> 'removal' LIMIT 1`,
    [device.organizationId, device.userId],
  );
  if (open) throw new AppError(409, 'request_open', l.t('error.request_open'), { message_key: 'error.request_open' });
  // FR-34: at most 10 a day, every kind counted, in the child's local day.
  const localDate = localDateOf(now, child.timezone);
  const today = (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM time_requests WHERE organization_id = $1 AND child_id = $2 AND local_date = $3`, [
    device.organizationId,
    device.userId,
    localDate,
  ]))!.n;
  if (today >= REQUESTS_PER_CHILD_DAY) throw rateLimited('requests');

  const expires = requestExpiresAt(now, child.timezone);
  const row = (await one<{ id: string; created_at: string; expires_at: string }>(
    q,
    `INSERT INTO time_requests (organization_id, child_id, device_id, kind, minutes, target, note, status, local_date, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', $8, $9, $10) RETURNING id, created_at, expires_at`,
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
      title: 'new_request',
      body: 'new_request',
      link: '/family/requests',
      emailTemplate: 'new_request',
      ref: { type: 'time_request', id: row.id },
    },
  );
  metrics.observe('request_to_notification_seconds', Math.max(0, ((await dbNow(deps, q)).getTime() - now.getTime()) / 1000));

  return {
    id: row.id,
    kind: body.kind,
    status: 'open',
    ...(body.kind === 'more_time' ? { minutes: body.minutes } : { target: target! }),
    created_at: new Date(row.created_at).toISOString(),
    expires_at: new Date(row.expires_at).toISOString(),
  };
}
