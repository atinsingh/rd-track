import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  REMOVAL_CODE_EDGE_S,
  REMOVAL_CODE_STEP_S,
  REMOVAL_WINDOW_MS,
  effectiveProtection,
  showsNextCode,
  type DeviceProtectionReport,
  STEP_UP_MAX_AGE_MS,
  type DeviceEventsRequest,
  type DeviceEventsResponse,
  type FamilyDevicesResponse,
  type RemovalApprovalRequest,
  storedAttemptKind,
  type RemovalApprovalResponse,
  type RemovalCodeResponse,
  type RemovalProtectionResponse,
  type RemovalStartedRequest,
} from '@rd/contracts';
import type { DeviceActor, Deps, UserActor } from '../../context';
import { many, one, withTx, type Queryable } from '../../db/pool';
import { withScope } from '../../db/tenant-scope';
import { forEachOrganization } from '../../jobs/system-jobs';
import { decryptSecret, encryptSecret, removalCode, removalCounter } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { metrics } from '../../lib/metrics';
import { alertsWriter } from '../alerts';
import { resolveRequestNotices } from '../requests';
import { audit, type AuditEntry } from '../audit/service';
import { consentStatus } from '../family-consent';
import { readerLang } from './service';
import { dbNow, signingNow } from './clock';
import { notify } from '../engine/notify';
import { ONLINE_WINDOW_MS, assertFamily } from './service';
import { bumpRevision } from './revision';
import { enqueue } from '../../jobs/queue';

/**
 * Removal protection, the server core (OK-163a; PRD FR-7, FR-7b, FR-87; ADR-0016; architecture
 * §6.6, §16.1; recheck RC14-1, RC14-2, RC14-7, RC14-9). The server keeps each device's
 * protection state and its encrypted removal secret, signs them into `family-rules.v1`
 * (`signedRulesForDevice`), and lets a parent — with step-up — approve one removal, show a
 * one-time code or switch protection. It also issues the release states: `ended` after an
 * approved removal, `released` for a misuse suspension, `paused` (never `released`) for incident
 * containment. Codes and secrets are never logged, audited or returned twice.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STEP_MS = REMOVAL_CODE_STEP_S * 1000;
/** A shown step is accepted on the device up to 120 s into the next step (CC-4). */
const EDGE_MS = REMOVAL_CODE_EDGE_S * 1000;
/**
 * A removal attempt may be reported late (an offline device: at most 7 days, the delivery
 * window), and a device clock may run a little fast (5 minutes); anything else is 422.
 */
const EVENT_FUTURE_MS = 5 * 60_000;
const EVENT_PAST_MS = 7 * 86_400_000;

// ───────────── the secret ─────────────

/**
 * Creates (or rotates) a device's 32-byte removal secret, stored encrypted; returns it for the
 * one enrolment response and nothing else. Rotating raises `removal_secret_version`. It never
 * touches `removal_protection` (code counsel v1.2 CC-3): a device enrolled before migration 051
 * that is given its first secret (a re-enrolment, a backfill, a support script) keeps its state.
 */
export async function issueRemovalSecret(deps: Pick<Deps, 'config'>, q: Queryable, deviceId: string): Promise<Buffer> {
  const secret = randomBytes(32);
  const sealed = Buffer.from(encryptSecret(deps.config.appEncryptionKey, secret.toString('base64')), 'utf8');
  const r = await one<{ id: string }>(
    q,
    `UPDATE devices SET removal_secret_enc = $2, removal_secret_version = coalesce(removal_secret_version, 0) + 1 WHERE id = $1 RETURNING id`,
    [deviceId, sealed],
  );
  if (!r) throw errors.notFound('Device');
  return secret;
}

/**
 * A family child's device being enrolled (OK-163a AC2, AC3; RC14-9; code counsel v1.2 CC-3):
 * `REMOVAL_PROTECTION_DEFAULT` applies **here and only here**, in the enrolment transaction,
 * with an audit row `removal_protection.default_applied` (system actor), so "who turned this
 * on?" always has an answer; then its first removal secret. Returns the secret, once.
 */
export async function enrolFamilyDevice(deps: Pick<Deps, 'config'>, q: Queryable, device: { id: string; organizationId: string; userId: string }, requestId?: string): Promise<Buffer> {
  const to = deps.config.removalProtectionDefault;
  await q.query('UPDATE devices SET removal_protection = $2 WHERE id = $1', [device.id, to]);
  await audit(q, {
    organizationId: device.organizationId,
    actor: { kind: 'system' },
    action: 'removal_protection.default_applied',
    targetType: 'device',
    targetId: device.id,
    targetUserId: device.userId,
    requestId,
    metadata: { from: null, to, reason: 'default' },
  });
  return issueRemovalSecret(deps, q, device.id);
}

function openSecret(deps: Pick<Deps, 'config'>, sealed: Buffer): Buffer {
  return Buffer.from(decryptSecret(deps.config.appEncryptionKey, sealed.toString('utf8')), 'base64');
}

// ───────────── the parent's side ─────────────

/** The routes that need step-up, as `step_up_required_total{route}` names them (CC-11; no ids). */
export type StepUpRoute = 'removal_approval' | 'removal_code' | 'removal_protection' | 'child_removal';

/** 403 `step_up_required` unless this session authenticated within the last 5 minutes (RC14-2). */
export function assertStepUp(deps: Pick<Deps, 'now'>, actor: UserActor, route?: StepUpRoute): void {
  const at = actor.authenticatedAt;
  if (actor.token || !at || deps.now().getTime() - at.getTime() > STEP_UP_MAX_AGE_MS) {
    if (route) metrics.inc('step_up_required_total', { route });
    throw new AppError(403, 'step_up_required', 'Sign in again to do this.', { message_key: 'error.step_up_required' });
  }
}

interface DeviceRow {
  id: string;
  user_id: string;
  name: string;
  credential_status: string;
  lifecycle_state: string;
  removal_protection: 'on' | 'off';
  removal_secret_enc: Buffer | null;
}

/** One of this family's children's devices (another family's, or no such device: 404). */
async function familyDevice(q: Queryable, actor: UserActor, id: string): Promise<DeviceRow> {
  await assertFamily(q, actor);
  if (!UUID.test(id)) throw errors.notFound('Device');
  const d = await one<DeviceRow>(
    q,
    `SELECT d.id, d.user_id, d.name, d.credential_status, d.lifecycle_state, d.removal_protection, d.removal_secret_enc
     FROM devices d JOIN users u ON u.id = d.user_id
     WHERE d.id = $1 AND d.organization_id = $2 AND u.org_role = 'child' FOR UPDATE OF d`,
    [id, actor.organizationId],
  );
  if (!d) throw errors.notFound('Device');
  return d;
}

function assertNotEnded(d: DeviceRow): void {
  if (d.lifecycle_state === 'ended' || d.lifecycle_state === 'released' || d.credential_status !== 'active') {
    throw errors.conflict('device_ended', 'Clearkin is already off on this device.');
  }
}

/**
 * The family's other parents: told when a code is shown or protection is turned on or off
 * (FR-87, AC6, AC7; v1.2 review CR1v-4). Their own templates: the bell says "A removal code was
 * viewed" or "Removal protection was turned off for a device" (catalogue keys, no names); the
 * email is generic (OK-107, FR-39: no child, no device, no family name).
 */
async function tellCoParents(
  q: Queryable,
  actor: UserActor,
  deviceId: string,
  n: { kind: string; template: 'removal_protection_changed' | 'removal_code_viewed' | 'removal_approved'; variant?: 'on' | 'off' },
): Promise<void> {
  const others = await many<{ id: string }>(
    q,
    `SELECT id FROM users WHERE organization_id = $1 AND org_role IN ('org_admin', 'super_admin') AND status = 'active' AND id <> $2`,
    [actor.organizationId, actor.userId],
  );
  await notify(q, actor.organizationId, others.map((o) => o.id), {
    kind: n.kind,
    category: 'security',
    // A family row stores the template's catalogue keys, never this text (notify).
    title: n.kind,
    body: n.kind,
    emailTemplate: n.template,
    variant: n.variant,
    ref: { type: 'device', id: deviceId },
  });
}

/**
 * `GET /v1/family/devices` (OK-164 AC1, AC5): the family's children's active devices with
 * their protection, for the Removal protection screen and the Rules row. "Turned off" is a
 * parent's last switch to off (the audit row), "not protected" anything else that is off. While
 * consent is revoked or rejected the signed rules carry `off` (RC14-1), so the list says so and
 * locks the switch. Deliberately holds no removal attempt: no screen here names what a child
 * tried (AC6).
 */
export async function listFamilyDevices(deps: Pick<Deps, 'now' | 'dbNow'>, q: Queryable, actor: UserActor): Promise<FamilyDevicesResponse> {
  await assertFamily(q, actor);
  const now = await dbNow(deps, q);
  const locked = ['revoked', 'rejected'].includes(await consentStatus(q, actor.organizationId));
  const rows = await many<{
    id: string;
    child_id: string;
    child_name: string;
    name: string;
    os: string;
    removal_protection: 'on' | 'off';
    protection_state: DeviceProtectionReport | null;
    has_secret: boolean;
    allowed_until: Date | null;
    last_seen_at: Date | null;
    last_to: string | null;
    last_at: Date | null;
  }>(
    q,
    `SELECT d.id, u.id AS child_id, u.display_name AS child_name, d.name, d.os, d.removal_protection, d.protection_state, d.last_seen_at,
            d.removal_secret_enc IS NOT NULL AS has_secret,
            (SELECT max(a.expires_at) FROM device_removal_approvals a
              WHERE a.device_id = d.id AND a.via = 'app' AND a.started_at IS NULL AND a.expires_at > $2) AS allowed_until,
            l.to AS last_to, l.created_at AS last_at
     FROM devices d
     JOIN users u ON u.id = d.user_id AND u.org_role = 'child' AND u.status = 'active'
     JOIN child_profiles c ON c.user_id = u.id
     LEFT JOIN LATERAL (
       SELECT g.metadata->>'to' AS to, g.created_at FROM audit_logs g
       WHERE g.organization_id = d.organization_id AND g.action = 'family.removal_protection_changed' AND g.target_id = d.id::text
       ORDER BY g.id DESC LIMIT 1
     ) l ON true
     WHERE d.organization_id = $1 AND d.credential_status = 'active' AND d.lifecycle_state = 'active'
     ORDER BY c.created_at, c.user_id, d.name, d.id`,
    [actor.organizationId, now.toISOString()],
  );
  return {
    protection_locked: locked ? 'consent' : null,
    items: rows.map((r) => {
      const on = !locked && r.removal_protection === 'on';
      const turnedOff = !on && !locked && r.last_to === 'off';
      return {
        id: r.id,
        child_id: r.child_id,
        child_name: r.child_name,
        name: r.name,
        os: r.os,
        removal_protection: on ? 'on' : 'off',
        protection: on ? 'protected' : turnedOff ? 'turned_off' : 'not_protected',
        // CC-2: what holds — the signed switch and the device's own report (heartbeat).
        effective: effectiveProtection(on ? 'on' : 'off', r.protection_state),
        turned_off_at: turnedOff && r.last_at ? new Date(r.last_at).toISOString() : null,
        // iOS has no code entry (FR-7b); `devices.os` admits no iOS device yet (E8).
        parent_code: r.has_secret && r.os !== 'ios',
        removal_allowed_until: r.allowed_until ? new Date(r.allowed_until).toISOString() : null,
        // OK-145 AC3: online is a heartbeat within 10 minutes, on the database clock.
        last_seen_at: r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null,
        online: Boolean(r.last_seen_at && now.getTime() - new Date(r.last_seen_at).getTime() < ONLINE_WINDOW_MS),
      };
    }),
  };
}

/**
 * `POST /v1/family/devices/:id/removal-approvals` (FR-87 (a)): opens one 10-minute removal window
 * on this device only. Its next signed rules carry `removal_allowed_until`; the revision bump
 * wakes its held sync.
 */
export async function approveRemoval(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  deviceId: string,
  requestId?: string,
  body: RemovalApprovalRequest = {},
): Promise<RemovalApprovalResponse> {
  const d = await familyDevice(q, actor, deviceId);
  assertStepUp(deps, actor, 'removal_approval');
  assertNotEnded(d);
  // CC-1: the approval's time is the database's, as the signed rules' `issued_at` is.
  const now = await signingNow(deps, q, 'removal_approval');
  // CC-9: "Review, then Allow" closes the child's `removal` request in this transaction; without
  // `request_id`, the device's open removal request, if any (CCc-6).
  const asked = body.request_id ?? (await openRemovalRequest(q, actor, d, now));
  const request = asked ? await closeRemovalRequest(deps, q, actor, d, asked, now) : null;
  // CCc-3 (b): this computer was connected to another Openkin account without its own proof, and
  // the move is held. A parent allowing its removal lets it go: it ends here now (reason
  // `reenrolled`), as it would have with the proof.
  const held = await one<{ id: string }>(q, 'SELECT id FROM devices WHERE id = $1 AND move_held_at IS NOT NULL', [d.id]);
  const expires = new Date(now.getTime() + REMOVAL_WINDOW_MS);
  await q.query(
    `INSERT INTO device_removal_approvals (organization_id, device_id, approved_by, approved_at, expires_at, via, request_id) VALUES ($1, $2, $3, $4, $5, 'app', $6)`,
    [actor.organizationId, d.id, actor.userId, now.toISOString(), expires.toISOString(), request],
  );
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'family.removal_approved',
    targetType: 'device',
    targetId: d.id,
    targetUserId: d.user_id,
    requestId,
    metadata: { expires_at: expires.toISOString(), ...(request ? { request_id: request } : {}) },
  });
  // CC-9: an approval is the stronger action; the co-parent is told, as for a code view.
  await tellCoParents(q, actor, d.id, { kind: 'removal_approved', template: 'removal_approved' });
  if (held) {
    await endFamilyDevices({ now: () => now }, q, actor.organizationId, { deviceId: d.id }, 'reenrolled');
    await q.query('UPDATE devices SET move_held_at = NULL WHERE id = $1', [d.id]);
    await audit(q, { organizationId: actor.organizationId, actor, action: 'device.move_allowed', targetType: 'device', targetId: d.id, targetUserId: d.user_id, requestId });
    // A's `device_reenrolled` alert, with A's device id, as for a move by proof (lane 2 words it from that side).
    await enqueue(q, 'family.device_reenrolled', { device_id: d.id, child_id: d.user_id }, { organizationId: actor.organizationId });
  }
  await bumpRevision(q, actor.organizationId, 'removal');
  metrics.inc('removal_approvals_total');
  return { device_id: d.id, approved_at: now.toISOString(), expires_at: expires.toISOString() };
}

/**
 * `POST /v1/family/devices/:id/removal-code` (FR-87 (b)): the current step's code, the same
 * all through the step; with under 2 minutes left, the next step's too. Each view is audited
 * with the actor (never the code) and the co-parent is told. A shown step is recorded as a
 * `via: 'code'` approval, which `removal-started` accepts once (RC14-7).
 */
export async function showRemovalCode(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  deviceId: string,
  requestId?: string,
  body: RemovalApprovalRequest = {},
): Promise<RemovalCodeResponse> {
  const d = await familyDevice(q, actor, deviceId);
  assertStepUp(deps, actor, 'removal_code');
  assertNotEnded(d);
  // iOS has no code entry (ADR-0016 rev 1); `devices.os` admits no iOS device yet (E8).
  if (!d.removal_secret_enc) throw errors.conflict('no_removal_code', 'This device has no parent code.');
  const secret = openSecret(deps, d.removal_secret_enc);
  const now = await signingNow(deps, q, 'removal_code');
  // CC-9: showing the code for the child's request answers it too, atomically (CCc-6: without
  // `request_id`, the device's open removal request, if any).
  const asked = body.request_id ?? (await openRemovalRequest(q, actor, d, now));
  const request = asked ? await closeRemovalRequest(deps, q, actor, d, asked, now, { codeView: true }) : null;
  const counter = removalCounter(now);
  const end = (counter + 1) * STEP_MS;
  const shown = [counter];
  const out: RemovalCodeResponse = { code: removalCode(secret, counter), counter, expires_at: new Date(end).toISOString() };
  // CC-4: the next step's code from the moment the device accepts it (the last 120 s).
  if (showsNextCode(now)) {
    out.next = { code: removalCode(secret, counter + 1), counter: counter + 1, expires_at: new Date(end + STEP_MS).toISOString() };
    shown.push(counter + 1);
  }
  for (const c of shown) {
    // The device accepts the code during its step and up to 120 s into the next (CC-4), then
    // starts the uninstall within one window of that.
    await q.query(
      `INSERT INTO device_removal_approvals (organization_id, device_id, approved_by, approved_at, expires_at, via, counter, request_id)
       VALUES ($1, $2, $3, $4, $5, 'code', $6, $7) ON CONFLICT (device_id, counter) WHERE via = 'code' DO NOTHING`,
      [actor.organizationId, d.id, actor.userId, now.toISOString(), new Date((c + 1) * STEP_MS + EDGE_MS + REMOVAL_WINDOW_MS).toISOString(), c, request],
    );
  }
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'family.removal_code_viewed',
    targetType: 'device',
    targetId: d.id,
    targetUserId: d.user_id,
    requestId,
    metadata: { counters: shown, ...(request ? { request_id: request } : {}) },
  });
  await tellCoParents(q, actor, d.id, { kind: 'removal_code_viewed', template: 'removal_code_viewed' });
  metrics.inc('removal_code_views_total');
  return out;
}

/**
 * `PUT /v1/family/devices/:id/removal-protection` (step-up, RC14-2). While the family's consent
 * is revoked or rejected the server keeps it `off` (RC14-1): turning it on is 403
 * `consent_required`, the gated code with its EN/FR message (arch §6.6, §16.1; CR1v-2).
 */
export async function setRemovalProtection(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  deviceId: string,
  state: 'on' | 'off',
  requestId?: string,
  acceptLanguage?: string,
): Promise<RemovalProtectionResponse> {
  const d = await familyDevice(q, actor, deviceId);
  assertStepUp(deps, actor, 'removal_protection');
  assertNotEnded(d);
  if (state === 'on' && ['revoked', 'rejected'].includes(await consentStatus(q, actor.organizationId))) {
    // DEF-UAT-2G-02: in the parent's language, and about consent, not about connecting a device.
    const l = await readerLang(q, actor.userId, acceptLanguage);
    throw new AppError(403, 'consent_required', l.t('error.removal_protection_consent_required'), { message_key: 'error.removal_protection_consent_required' });
  }
  await q.query('UPDATE devices SET removal_protection = $2 WHERE id = $1', [d.id, state]);
  await audit(q, { organizationId: actor.organizationId, actor, action: 'family.removal_protection_changed', targetType: 'device', targetId: d.id, targetUserId: d.user_id, requestId, metadata: { from: d.removal_protection, to: state } });
  if (state !== d.removal_protection) {
    await tellCoParents(q, actor, d.id, { kind: `removal_protection_${state}`, template: 'removal_protection_changed', variant: state });
  }
  await bumpRevision(q, actor.organizationId, 'removal');
  return { device_id: d.id, removal_protection: state };
}

// ───────────── the device's side ─────────────

/**
 * `POST /v1/device/removal-started` (RC14-7): the device starts an approved uninstall — through
 * an open approval, or through the code of a step a parent was shown and not yet used. The
 * device is then `ended (removed_with_approval)`: its next `family-rules` is a signed `ended`
 * (lifecycle-only, served for 7 days, family-rules only) and its credential is revoked (the
 * FR-20 path).
 *
 * `{via: 'code'}` carries the code itself (v1.2 review CR2v-4): the server recomputes it from
 * the device's sealed secret for that counter and compares in constant time, and only for a
 * step a parent was shown, still in its window and above the last used one. A bare counter is
 * computable by anyone; the code proves the device was given it. A refusal is audited (never
 * with the code) and is 409.
 */
export async function removalStarted(deps: Deps, q: Queryable, device: DeviceActor, body: RemovalStartedRequest, requestId?: string): Promise<{ state: 'ended'; reason: 'removed_with_approval' }> {
  // CC-1: approval windows are on the database's clock, as they were written.
  const now = (await signingNow(deps, q, 'removal_started')).toISOString();
  const d = await one<{ last_removal_counter: string | null; removal_secret_enc: Buffer | null }>(
    q,
    'SELECT last_removal_counter, removal_secret_enc FROM devices WHERE id = $1 FOR UPDATE',
    [device.deviceId],
  );
  const approval =
    body.via === 'approval'
      ? await one<{ id: string }>(
          q,
          `SELECT id FROM device_removal_approvals WHERE device_id = $1 AND via = 'app' AND started_at IS NULL AND expires_at > $2
           ORDER BY expires_at DESC LIMIT 1 FOR UPDATE`,
          [device.deviceId, now],
        )
      : d && (d.last_removal_counter === null || Number(d.last_removal_counter) < body.counter) && d.removal_secret_enc && sameCode(body.code, removalCode(openSecret(deps, d.removal_secret_enc), body.counter))
        ? await one<{ id: string }>(
            q,
            `SELECT id FROM device_removal_approvals WHERE device_id = $1 AND via = 'code' AND counter = $2 AND started_at IS NULL AND expires_at > $3 FOR UPDATE`,
            [device.deviceId, body.counter, now],
          )
        : null;
  if (!approval) {
    // Outside this transaction: the 409 rolls it back, and the refusal must stay recorded.
    await audit(deps.pool, {
      organizationId: device.organizationId,
      actor: device,
      action: 'device.removal_started',
      targetType: 'device',
      targetId: device.deviceId,
      targetUserId: device.userId,
      result: 'denied',
      requestId,
      metadata: body.via === 'code' ? { via: 'code', counter: body.counter } : { via: 'approval' },
    });
    metrics.inc('removal_started_total', { via: body.via, result: 'denied' });
    throw errors.conflict('no_removal_approval', 'No parent approval is open for this device.');
  }
  await q.query('UPDATE device_removal_approvals SET started_at = $2 WHERE id = $1', [approval.id, now]);
  await q.query(
    `UPDATE devices SET lifecycle_state = 'ended', lifecycle_reason = 'removed_with_approval', lifecycle_at = $2,
       credential_status = 'revoked', revoked_at = $2, last_removal_counter = CASE WHEN $3::bigint IS NULL THEN last_removal_counter ELSE $3::bigint END,
       protection_until = coalesce((SELECT least(c.protection_until, make_date(c.birth_year + 18, c.birth_month, 1)) FROM child_profiles c WHERE c.user_id = devices.user_id), protection_until)
     WHERE id = $1`,
    [device.deviceId, now, body.via === 'code' ? body.counter : null],
  );
  await audit(q, { organizationId: device.organizationId, actor: device, action: 'device.removal_started', targetType: 'device', targetId: device.deviceId, targetUserId: device.userId, requestId, metadata: { via: body.via } });
  await bumpRevision(q, device.organizationId, 'lifecycle');
  metrics.inc('removal_started_total', { via: body.via, result: 'ended' });
  return { state: 'ended', reason: 'removed_with_approval' };
}

/** Constant-time comparison of two 8-digit codes. */
function sameCode(given: string, expected: string): boolean {
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Why a family device's lifecycle ended (the signed `lifecycle.reason`). */
export type EndReason = 'child_removed' | 'device_removed' | 'aged_out' | 'reenrolled';

/**
 * Ends a family's devices — one device, or every device of a child — **before** their
 * credentials are revoked (arch §6.6 "Issues `state: 'ended'` before revoking"; v1.2 review
 * CR2v-3): in one statement, each gets `lifecycle_state = 'ended'` with its reason, and its own
 * copy of `protection_until` (the child's profile may be deleted next), then `revoked`. The
 * device still fetches its signed lifecycle-only `ended` for 7 days (`lifecycleDelivery`), so
 * removal protection lifts (row (a)) and the parent is never left without a release. Only
 * family devices; a business device has no lifecycle. Returns the devices ended.
 */
export async function endFamilyDevices(
  deps: Pick<Deps, 'now'>,
  q: Queryable,
  organizationId: string,
  target: { userId: string } | { deviceId: string },
  reason: EndReason,
): Promise<{ id: string; user_id: string; name: string }[]> {
  const now = deps.now().toISOString();
  const rows = await many<{ id: string; user_id: string; name: string }>(
    q,
    `UPDATE devices d SET lifecycle_state = 'ended', lifecycle_reason = $3, lifecycle_at = $2,
       protection_until = coalesce((SELECT least(c.protection_until, make_date(c.birth_year + 18, c.birth_month, 1)) FROM child_profiles c WHERE c.user_id = d.user_id), d.protection_until),
       credential_status = 'revoked', revoked_at = $2
     FROM organizations o
     WHERE o.id = d.organization_id AND o.kind = 'family' AND d.organization_id = $4 AND d.credential_status = 'active'
       AND d.lifecycle_state NOT IN ('ended', 'released') AND ${'userId' in target ? 'd.user_id' : 'd.id'} = $1
     RETURNING d.id, d.user_id, d.name`,
    ['userId' in target ? target.userId : target.deviceId, now, reason, organizationId],
  );
  if (rows.length) await bumpRevision(q, organizationId, 'lifecycle');
  return rows;
}

/**
 * `POST /v1/device/events` (OK-163a AC10, OK-163b; FR-38 case (d); code counsel v1.2 CC-6): each
 * `removal_attempt {kind, at, event_id?}` is stored (kind and time only; a kind this server
 * doesn't know as `other`) and turned into the parent alert inline, in this transaction
 * (`alertsWriter.removalAttempt`: a new alert, or counted on the device's open one within 24 h).
 * A resend of a stored `event_id` is a `duplicate`: nothing is stored, counted or notified again.
 * The answer has a result per event, in order.
 */
export async function recordDeviceEvents(deps: Deps, q: Queryable, device: DeviceActor, body: DeviceEventsRequest): Promise<DeviceEventsResponse> {
  const now = deps.now().getTime();
  const bad = body.events.flatMap((e, i) => {
    const t = Date.parse(e.at);
    return t > now + EVENT_FUTURE_MS || t < now - EVENT_PAST_MS ? [{ path: `events.${i}.at`, message: 'out of the accepted window' }] : [];
  });
  if (bad.length) throw new AppError(422, 'event_time_out_of_range', 'An event time is out of the accepted window (7 days old to 5 minutes ahead).', bad);
  // The alert's time is the server's (the database clock); the event's own time is `last_at`.
  const at = await dbNow(deps, q);
  const results: DeviceEventsResponse['results'] = [];
  let accepted = 0;
  for (const e of body.events) {
    const kind = storedAttemptKind(e.kind);
    const stored = await one<{ id: string }>(
      q,
      `INSERT INTO device_removal_events (organization_id, device_id, kind, at, event_id, received_at) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (device_id, event_id) WHERE event_id IS NOT NULL DO NOTHING RETURNING id`,
      [device.organizationId, device.deviceId, kind, e.at, e.event_id ?? null, at.toISOString()],
    );
    const result = stored ? 'accepted' : 'duplicate';
    metrics.inc('device_events_total', { kind: e.type, result });
    results.push({ result, ...(e.event_id ? { event_id: e.event_id } : {}) });
    if (!stored) continue;
    accepted++;
    await alertsWriter.removalAttempt(deps, q, { organizationId: device.organizationId, childId: device.userId, deviceId: device.deviceId, at, kind, occurredAt: new Date(e.at) });
  }
  return { accepted, results };
}

/** The device's open `removal` request (at most one, index 110), or null. */
async function openRemovalRequest(q: Queryable, actor: UserActor, d: DeviceRow, now: Date): Promise<string | null> {
  const r = await one<{ id: string }>(
    q,
    `SELECT id FROM time_requests WHERE organization_id = $1 AND device_id = $2 AND kind = 'removal' AND status IN ('open', 'talking') AND expires_at > $3 LIMIT 1`,
    [actor.organizationId, d.id, now.toISOString()],
  );
  return r?.id ?? null;
}

/**
 * The child's open `removal` request from this device, answered by the approval or the code view
 * (CC-9): approved by the actor, now, with its outcome (CCb-4), and its notices resolved in every
 * parent's bell (CR1c-4). Another family's request is 404; one of another device, another kind,
 * or no longer open is 409 (nothing is approved then) — except a code view for a request an
 * earlier approval or code view of this device already approved (CR2c-7): the code view is
 * idempotent (FR-87), so the parent sees the code again, with no second outcome.
 */
async function closeRemovalRequest(deps: Deps, q: Queryable, actor: UserActor, d: DeviceRow, requestId: string, now: Date, opts: { codeView?: boolean } = {}): Promise<string> {
  const r = await one<{ id: string; kind: string; device_id: string | null; status: string; expires_at: Date }>(
    q,
    `SELECT id, kind, device_id, status, expires_at FROM time_requests WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
    [requestId, actor.organizationId],
  );
  if (!r) throw errors.notFound('Request');
  const open = (r.status === 'open' || r.status === 'talking') && new Date(r.expires_at).getTime() > now.getTime();
  const ours = r.kind === 'removal' && r.device_id === d.id;
  if (ours && !open && opts.codeView && r.status === 'approved') {
    const shown = await one(q, `SELECT 1 FROM device_removal_approvals WHERE organization_id = $1 AND device_id = $2 AND request_id = $3 LIMIT 1`, [actor.organizationId, d.id, r.id]);
    if (shown) return r.id;
  }
  if (!ours || !open) {
    throw errors.conflict('request_not_open', 'This is not an open removal request from this device.');
  }
  await q.query(`UPDATE time_requests SET status = 'approved', answered_by = $2, answered_at = $3 WHERE id = $1`, [r.id, actor.userId, now.toISOString()]);
  await alertsWriter.requestOutcome(deps, q, { organizationId: actor.organizationId, childId: d.user_id, requestId: r.id, requestKind: 'removal', decision: 'approve', by: actor.userId, at: now });
  await resolveRequestNotices(q, actor.organizationId, [r.id], now);
  return r.id;
}

// ───────────── release states issued by the operator side ─────────────

type OperatorActor = AuditEntry['actor'];

/**
 * A misuse suspension (FR-9; the operator path is OK-308, this is its service and test
 * fixture): each device first gets a signed `released` (its next `family-rules`), and only then
 * is its credential suspended. `released` is issued for this, and for nothing else.
 */
export async function suspendForMisuse(deps: Deps, q: Queryable, r: { organizationId: string; deviceIds?: string[]; actor: OperatorActor; requestId?: string }): Promise<number> {
  const now = deps.now().toISOString();
  const devices = await many<{ id: string; user_id: string }>(
    q,
    `SELECT d.id, d.user_id FROM devices d JOIN organizations o ON o.id = d.organization_id
     WHERE d.organization_id = $1 AND o.kind = 'family' AND d.credential_status = 'active' AND ($2::uuid[] IS NULL OR d.id = ANY($2::uuid[]))`,
    [r.organizationId, r.deviceIds ?? null],
  );
  for (const d of devices) {
    await q.query(`UPDATE devices SET lifecycle_state = 'released', lifecycle_reason = 'misuse', lifecycle_at = $2 WHERE id = $1`, [d.id, now]);
    await audit(q, { organizationId: r.organizationId, actor: r.actor, action: 'device.released', targetType: 'device', targetId: d.id, targetUserId: d.user_id, requestId: r.requestId });
  }
  for (const d of devices) {
    await q.query(`UPDATE devices SET credential_status = 'suspended' WHERE id = $1`, [d.id]);
    await audit(q, { organizationId: r.organizationId, actor: r.actor, action: 'device.suspended', targetType: 'device', targetId: d.id, targetUserId: d.user_id, requestId: r.requestId, metadata: { reason: 'misuse' } });
  }
  if (devices.length) await bumpRevision(q, r.organizationId, 'lifecycle');
  return devices.length;
}

/**
 * Incident containment (NFR-26, arch §6.6 and §8.4) for one family or for every family
 * (`'*'`): a signed `paused` and a suspended credential. Never `released`: protection stays.
 * Returns the number of families contained.
 */
export async function containIncident(deps: Deps, scope: string, actor: OperatorActor = { kind: 'system' }): Promise<number> {
  const contain = (orgId: string) =>
    withTx(deps.pool, async (q) => {
      const now = deps.now().toISOString();
      const devices = await many<{ id: string; user_id: string }>(
        q,
        `UPDATE devices d SET lifecycle_state = 'paused', lifecycle_reason = 'incident', lifecycle_at = $2, credential_status = 'suspended'
         FROM organizations o WHERE o.id = d.organization_id AND o.kind = 'family' AND d.organization_id = $1 AND d.credential_status = 'active'
         RETURNING d.id, d.user_id`,
        [orgId, now],
      );
      for (const d of devices) {
        await audit(q, { organizationId: orgId, actor, action: 'device.suspended', targetType: 'device', targetId: d.id, targetUserId: d.user_id, metadata: { reason: 'incident' } });
      }
      if (devices.length) await bumpRevision(q, orgId, 'lifecycle');
    });
  if (scope !== '*') {
    await withScope(scope, () => contain(scope));
    return 1;
  }
  return forEachOrganization(
    deps.pool,
    'family.incident_containment',
    `SELECT DISTINCT d.organization_id FROM devices d JOIN organizations o ON o.id = d.organization_id WHERE o.kind = 'family' AND d.credential_status = 'active'`,
    [],
    contain,
  );
}
