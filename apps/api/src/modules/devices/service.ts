import { orgWebUrl } from '../../config';
import { createPublicKey } from 'node:crypto';
import { licenseState, matchLocale, type SigningKeyEntry, type DeviceDTO, type EnrollResponse, type EnrollmentCodeResponse, type HeartbeatResponse } from '@rd/contracts';
import type { z } from 'zod';
import type { enrollRequest, heartbeatRequest } from '@rd/contracts';
import type { Deps, DeviceActor, UserActor } from '../../context';
import { enterScope, many, one, type Queryable } from '../../db/pool';
import { enrollmentCode, normalizeEnrollmentCode, randomToken, sha256Hex } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { audit } from '../audit/service';
import { assertLicensedForTracking, currentSubscription } from '../billing/service';
import { publish } from '../engine/events';
import { endFamilyDevices, enrolFamilyDevice } from '../family/removal';
import { moveComputer } from './rebound';
import { assertInOrg } from '../org/service';
import { orgRevision } from '../policy/service';
import { SERVER_DEFAULT_LOCALE, lang, localesOf, type Lang } from '../../i18n';

const CODE_TTL_MIN = 30;

/** An unknown, used or expired enrollment code (OK-155 AC3, OK-111 AC3): nothing was written. */
const codeGone = () => new AppError(410, 'link_expired', 'This connection code has expired or was already used. Start again from the app.');

export async function createEnrollmentCode(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  userId: string,
  requestId?: string,
): Promise<EnrollmentCodeResponse> {
  await assertInOrg(q, actor.organizationId, 'users', userId, 'User');
  await assertCanConnect(q, userId, userId === actor.userId);
  const { code, expires_at } = await issueEnrollmentCode(deps, q, actor.organizationId, userId, actor.userId);
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'device.enrollment_code_created',
    targetType: 'user',
    targetId: userId,
    targetUserId: userId,
    requestId,
  });
  return { code, expires_at, user_id: userId };
}

/** Whether a computer may be connected for this person: active, and tracked (which takes a seat). */
export async function assertCanConnect(q: Queryable, userId: string, self: boolean): Promise<void> {
  const u = await one<{ status: string; tracking_enabled: boolean; org_role: string }>(q, 'SELECT status, tracking_enabled, org_role FROM users WHERE id = $1', [userId]);
  if (!u || u.status !== 'active') throw errors.validation('User is deactivated');
  // A child's computer receives family rules; it is never Track-tracked (tracking stays off, OK-102).
  if (!u.tracking_enabled && u.org_role !== 'child') {
    // Viewer-only users are free seats; tracking (and its seat check) must be turned on first.
    throw errors.validation(
      self
        ? 'Tracking is off for your account, so there is nothing to connect. An org admin can turn it on.'
        : 'Turn on tracking for this user before enrolling a device (it uses a licence seat).',
    );
  }
}

/** A one-time enrollment code for `userId`, stored only as a hash. */
export async function issueEnrollmentCode(
  deps: Deps,
  q: Queryable,
  organizationId: string,
  userId: string,
  createdBy: string,
  opts: { linkRequestId?: string } = {},
): Promise<{ code: string; expires_at: string }> {
  const code = enrollmentCode();
  const expires = new Date(deps.now().getTime() + CODE_TTL_MIN * 60_000).toISOString();
  await q.query(
    `INSERT INTO enrollment_codes (organization_id, user_id, code_hash, created_by, expires_at, link_request_id) VALUES ($1, $2, $3, $4, $5, $6)`,
    [organizationId, userId, sha256Hex(normalizeEnrollmentCode(code)), createdBy, expires, opts.linkRequestId ?? null],
  );
  return { code, expires_at: expires };
}

/**
 * One computer, one child (OK-110a AC1, CR1b-1). Approval and enrolment of a computer take this
 * lock on its fingerprint HMAC for the rest of their transaction, so two of them for one computer
 * run one after the other and each sees what the other wrote. The partial unique index
 * `devices_one_active_per_fingerprint` (069) is the backstop.
 */
export async function lockComputer(q: Queryable, fingerprintHmac: string): Promise<void> {
  await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`computer:${fingerprintHmac}`]);
}

/** Whether this family's computer `fingerprintHmac` has an active device for a child other than `childId`. */
export async function activeForAnotherChild(q: Queryable, organizationId: string, fingerprintHmac: string, childId: string): Promise<boolean> {
  return Boolean(
    await one(
      q,
      `SELECT 1 FROM devices WHERE organization_id = $1 AND install_fingerprint_hmac = $2 AND credential_status = 'active' AND user_id <> $3 LIMIT 1`,
      [organizationId, fingerprintHmac, childId],
    ),
  );
}

/** 409 `device_bound`, worded in `l`. */
export function deviceBoundError(l: Lang): AppError {
  return new AppError(409, 'device_bound', l.t('error.device_bound'), { message_key: 'error.device_bound' });
}

export async function dashboardUrl(deps: Deps, q: Queryable, orgId: string): Promise<string> {
  return `${await orgWebUrl(deps.config, q, orgId)}/me`;
}

export async function enroll(
  deps: Deps,
  q: Queryable,
  input: z.infer<typeof enrollRequest>,
  requestId?: string,
): Promise<EnrollResponse> {
  // Two shapes (OK-111): the Track agent's, and a family device's with its own public key.
  const family = 'device_public_key' in input;
  const rawCode = family ? input.code : input.enrollment_code;
  const devicePublicKey = family ? parseDevicePublicKey(input.device_public_key) : null;
  // Public write path (ADR-0014, RC-1): the definer verifies the code and names one organization;
  // every write below runs in that organization's scope, in this transaction.
  const now = deps.now().toISOString();
  const found = await one<{ code_id: string; organization_id: string; user_id: string }>(
    q,
    'SELECT code_id, organization_id, user_id FROM rd_enrollment_code($1, $2)',
    [sha256Hex(normalizeEnrollmentCode(rawCode)), now],
  );
  if (!found) throw codeGone();
  await enterScope(q, found.organization_id);
  // A child's device enrols only with a device key (NFR-7): refused before the code is used, so
  // the app can retry with its key.
  const child = await one<{ id: string }>(
    q,
    `SELECT u.id FROM users u JOIN organizations o ON o.id = u.organization_id WHERE u.id = $1 AND u.org_role = 'child' AND o.kind = 'family'`,
    [found.user_id],
  );
  if (child && !devicePublicKey) {
    throw new AppError(422, 'device_key_required', 'Update Clearkin on this computer, then connect it again.', { message_key: 'error.device_key_required' });
  }
  const codeRow = await one<{ id: string; organization_id: string; user_id: string; link_request_id: string | null }>(
    q,
    `UPDATE enrollment_codes SET used_at = $2 WHERE id = $1 AND used_at IS NULL AND expires_at > $2 RETURNING id, organization_id, user_id, link_request_id`,
    [found.code_id, now],
  );
  if (!codeRow) throw codeGone();
  await assertLicensedForTracking(q, codeRow.organization_id, codeRow.user_id, deps.now());

  // The computer's fingerprint HMAC and name, from the link request this code came from
  // (OK-110a). The request is bound to this organization once approved, so this scope reads it.
  const link = codeRow.link_request_id
    ? await one<{ h: string | null; device_name: string }>(q, 'SELECT install_fingerprint_hmac AS h, device_name FROM device_link_requests WHERE id = $1', [codeRow.link_request_id])
    : null;
  const fingerprint = link?.h ?? null;
  if (fingerprint) {
    // CR1b-1: re-checked here, under the computer's lock: an approval for another child that
    // got through (a race, a row from before the approval check) is refused, and its code stays
    // unused (the transaction rolls back). Same child: a reinstall, folded below.
    await lockComputer(q, fingerprint);
    if (await activeForAnotherChild(q, codeRow.organization_id, fingerprint, codeRow.user_id)) {
      const locale = (await one<{ locale: string | null }>(q, 'SELECT locale FROM users WHERE id = $1', [codeRow.user_id]))?.locale;
      throw deviceBoundError(lang(matchLocale(locale ? [locale] : []) ?? SERVER_DEFAULT_LOCALE));
    }
    // A reinstall of the same computer for the same child (OK-110a AC2): the old row's
    // credential stops *before* the new row is written (one active row per computer, 069); it
    // points at the new row once that exists. Budgets fold both rows (max per local date).
    await q.query(
      `UPDATE devices SET credential_status = 'revoked', revoked_at = $4
       WHERE organization_id = $1 AND user_id = $2 AND install_fingerprint_hmac = $3 AND replaced_by IS NULL AND credential_status = 'active'`,
      [codeRow.organization_id, codeRow.user_id, fingerprint, now],
    );
  }
  const credential = randomToken(32);
  const dev = await one<{ id: string }>(
    q,
    `INSERT INTO devices (organization_id, user_id, name, os, os_version, agent_version, credential_hash, install_fingerprint_hmac, device_public_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      codeRow.organization_id,
      codeRow.user_id,
      input.device_name ?? link?.device_name ?? input.os,
      input.os,
      input.os_version,
      input.agent_version ?? '0.0.0',
      sha256Hex(credential),
      fingerprint,
      devicePublicKey,
    ],
  );
  // The parent's attestation now names the device it was for (FR-78, OK-109a).
  if (codeRow.link_request_id) {
    await q.query('UPDATE device_attestations SET device_id = $2 WHERE device_link_request_id = $1 AND device_id IS NULL', [codeRow.link_request_id, dev!.id]);
  }
  if (fingerprint) {
    await q.query(
      `UPDATE devices SET replaced_by = $4, credential_status = 'revoked', revoked_at = coalesce(revoked_at, $5)
       WHERE organization_id = $1 AND user_id = $2 AND install_fingerprint_hmac = $3 AND id <> $4 AND replaced_by IS NULL`,
      [codeRow.organization_id, codeRow.user_id, fingerprint, dev!.id, now],
    );
  }
  await audit(q, {
    organizationId: codeRow.organization_id,
    actor: { kind: 'device', deviceId: dev!.id, userId: codeRow.user_id, organizationId: codeRow.organization_id },
    action: 'device.enrolled',
    targetType: 'device',
    targetId: dev!.id,
    targetUserId: codeRow.user_id,
    requestId,
    metadata: { os: input.os, agent_version: input.agent_version ?? null, device_key: Boolean(devicePublicKey) },
  });
  // A child's device (OK-163a AC2, AC3; ADR-0016; v1.2 review CR1v-11): its removal secret is
  // issued here, in this transaction, with REMOVAL_PROTECTION_DEFAULT (CC-3: only here), and returned in this
  // response once — for the device's service, daemon or Keystore only; no route returns it again
  // and no request or response body is logged. OK-111's family enrolment keeps this.
  // CC-3: REMOVAL_PROTECTION_DEFAULT applies here, at enrolment only, with its audit row.
  const removal = child ? await enrolFamilyDevice(deps, q, { id: dev!.id, organizationId: codeRow.organization_id, userId: codeRow.user_id }, requestId) : null;
  // CCc-3: another family's device on this computer ends only on its own signed proof; else the
  // move is held there and that family's device stays protected.
  if (child && codeRow.link_request_id && fingerprint) {
    await moveComputer(deps, q, { organizationId: codeRow.organization_id, childId: codeRow.user_id, deviceId: dev!.id, linkId: codeRow.link_request_id, deviceName: link?.device_name ?? 'Device' }, new Date(now));
  }
  const key = deps.config.policySigningKey;
  return {
    device_id: dev!.id,
    user_id: codeRow.user_id,
    organization_id: codeRow.organization_id,
    device_credential: credential,
    policy_signing_key: { key_id: key.keyId, public_key_b64: key.publicKeyB64 },
    dashboard_url: await dashboardUrl(deps, q, codeRow.organization_id),
    // A new device: its first secret is version 1.
    ...(removal ? { removal_secret: { secret_b64: removal.toString('base64'), version: 1 } } : {}),
    // The key set a family device pins (OK-111 AC1, REC-4).
    ...(child ? { signing_keys: signingKeySet(deps) } : {}),
  };
}

/** The keys a family device pins at enrolment: the current signer and the next (REC-4). */
export function signingKeySet(deps: Pick<Deps, 'config'>): SigningKeyEntry[] {
  const { policySigningKey: current, policySigningKeyNext: next } = deps.config;
  return [
    { key_id: current.keyId, public_key: current.publicKeyB64, status: 'current' },
    { key_id: next.keyId, public_key: next.publicKeyB64, status: 'next' },
  ];
}

/** A raw Ed25519 public key (base64, 32 bytes) that really is one; else 400. */
function parseDevicePublicKey(b64: string): string {
  try {
    const raw = Buffer.from(b64, 'base64');
    if (raw.length !== 32) throw new Error('length');
    createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
    return b64;
  } catch {
    throw new AppError(400, 'validation_failed', 'Request validation failed', [{ path: 'device_public_key', message: 'Not an Ed25519 public key' }]);
  }
}
export const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** OS permissions that limit what can be measured. Accessibility is not used by the agent. */
const MEASURED_PERMISSIONS = [
  ['input_monitoring', 'Input Monitoring', 'computer activity'],
  ['screen_recording', 'Screen Recording', 'the screenshots your organization’s policy asks for'],
] as const;

export async function heartbeat(
  deps: Deps,
  q: Queryable,
  device: DeviceActor,
  input: z.infer<typeof heartbeatRequest>,
): Promise<HeartbeatResponse> {
  const now = deps.now();
  const offset = now.getTime() - new Date(input.client_time).getTime();
  const before = await one<{ name: string; permissions: Record<string, string> | null }>(q, 'SELECT name, permissions FROM devices WHERE id = $1', [device.deviceId]);
  await q.query(
    `UPDATE devices SET last_seen_at = $2, agent_version = $3, permissions = $4,
       applied_policy_revision = COALESCE($5, applied_policy_revision),
       clock_offset_ms = $6::int, clock_skew_detected = (abs($6::int) > 120000),
       browser_extensions = $7,
       protection_state = CASE WHEN $8::text IS NULL THEN protection_state ELSE $8::text END,
       protection_reason = CASE WHEN $8::text IS NULL THEN protection_reason ELSE $9::text END
     WHERE id = $1`,
    [
      device.deviceId,
      now.toISOString(),
      input.agent_version,
      input.permissions,
      input.applied_policy_revision,
      Math.round(offset),
      [...new Set(input.browser_extensions ?? [])].sort(),
      // Removal protection as the device holds it (RC14-3, CC-2): the parent's "effective" state.
      input.protection?.state ?? null,
      input.protection?.reason ?? null,
    ],
  );
  // A permission the agent needs was just turned off (or never granted): tell the person, once a day.
  for (const [key, label, what] of MEASURED_PERMISSIONS) {
    if (input.permissions[key] === 'denied' && before?.permissions?.[key] !== 'denied') {
      await publish(q, {
        organizationId: device.organizationId,
        type: 'device.permission_missing',
        subjectUserId: device.userId,
        data: { device_id: device.deviceId, device_name: before?.name ?? 'Your computer', permission: key, permission_label: label, what },
        dedupeKey: `permission:${device.deviceId}:${key}:${now.toISOString().slice(0, 10)}`,
      });
    }
  }
  if (input.applied_policy_revision !== null) {
    await q.query(
      `INSERT INTO policy_receipts (device_id, organization_id, revision) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [device.deviceId, device.organizationId, input.applied_policy_revision],
    );
  }
  // A lapsed licence or a user without a seat is reported as an error so the agent stops visibly.
  await assertLicensedForTracking(q, device.organizationId, device.userId, now);
  const sub = await currentSubscription(q, device.organizationId, now);
  const license = licenseState(sub.status);
  return {
    server_time: now.toISOString(),
    policy_revision: await orgRevision(q, device.organizationId),
    credential_status: 'active',
    license: license === 'grace' && sub.grace_ends_at ? { status: license, grace_ends_at: sub.grace_ends_at } : { status: license },
    dashboard_url: await dashboardUrl(deps, q, device.organizationId),
    // The person's language (G27): theirs, else the organization's; null lets the computer decide.
    locale: (await localesOf(q, [device.userId], { withoutDefault: true })).get(device.userId) ?? null,
  };
}

/** Every device in the organization, or only one person's (their own "My computers"). */
export async function listDevices(q: Queryable, orgId: string, userId: string | null = null): Promise<DeviceDTO[]> {
  return many<DeviceDTO>(
    q,
    `SELECT d.id, d.user_id, u.display_name AS user_name, d.name, d.os, d.os_version, d.agent_version, d.credential_status,
            d.enrolled_at, d.revoked_at, d.last_seen_at, d.last_sync_at, d.applied_policy_revision,
            o.policy_revision AS current_policy_revision, d.permissions, d.clock_skew_detected, d.sequence_gaps,
            d.browser_extensions
     FROM devices d JOIN users u ON u.id = d.user_id JOIN organizations o ON o.id = d.organization_id
     WHERE d.organization_id = $1 AND ($2::uuid IS NULL OR d.user_id = $2)
     ORDER BY d.credential_status, u.display_name, d.name`,
    [orgId, userId],
  );
}

/**
 * IAM-05 / DEV-04: revocation is immediate; open sessions on the device stop. A family device
 * first gets a signed `ended` (reason `device_removed`), in the same statement as its revoke
 * (arch §6.6; v1.2 review CR2v-3), so its removal protection lifts.
 */
export async function revokeDevice(deps: Deps, q: Queryable, actor: UserActor, deviceId: string, requestId?: string) {
  const now = deps.now().toISOString();
  const d =
    (await endFamilyDevices(deps, q, actor.organizationId, { deviceId }, 'device_removed'))[0] ??
    (await one<{ user_id: string; name: string }>(
      q,
      `UPDATE devices SET credential_status = 'revoked', revoked_at = $3
       WHERE id = $1 AND organization_id = $2 AND credential_status = 'active' RETURNING user_id, name`,
      [deviceId, actor.organizationId, now],
    ));
  if (!d) {
    await assertInOrg(q, actor.organizationId, 'devices', deviceId, 'Device');
    return; // already revoked
  }
  const open = await many<{ id: string }>(
    q,
    `UPDATE work_sessions SET state = 'stopped', ended_at = $2, stop_reason = 'revoked', updated_at = now()
     WHERE device_id = $1 AND state IN ('active', 'paused') RETURNING id`,
    [deviceId, now],
  );
  for (const s of open) {
    await q.query(
      `INSERT INTO session_transitions (session_id, organization_id, state, at, reason) VALUES ($1, $2, 'stopped', $3, 'revoked')`,
      [s.id, actor.organizationId, now],
    );
  }
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'device.revoked',
    targetType: 'device',
    targetId: deviceId,
    targetUserId: d.user_id,
    requestId,
    metadata: { stopped_sessions: open.length },
  });
  await publish(q, {
    organizationId: actor.organizationId,
    type: 'device.revoked',
    subjectUserId: d.user_id,
    actorUserId: actor.userId,
    data: { device_id: deviceId, device_name: d.name },
  });
}
