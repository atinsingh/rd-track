import type { LoginResponse, MfaEnrollResponse, OrgRole } from '@rd/contracts';
import type { Deps, DeviceActor, UserActor } from '../../context';
import { PRIVILEGED_ROLES } from '../../context';
import { enterScope, one, type Queryable } from '../../db/pool';
import { withScope } from '../../db/tenant-scope';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  newTotpSecret,
  randomToken,
  sha256Hex,
  verifyPassword,
  verifyTotp,
} from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { audit } from '../audit/service';
import { ssoRequiredFor } from '../sso/service';
import { issueRecoveryCodes } from './identity';

export function mustUseMfa(deps: Deps, role: OrgRole, mfaEnabled: boolean): boolean {
  return mfaEnabled || (deps.config.mfaRequiredForAdmins && PRIVILEGED_ROLES.includes(role));
}

export async function login(
  deps: Deps,
  q: Queryable,
  email: string,
  password: string,
  requestId?: string,
  /** The session cookie this browser already had, ended now: a new one at every sign-in (NFR-8). */
  previousToken?: string,
): Promise<{ token: string; response: LoginResponse }> {
  // Pre-auth: the definer lookup returns only what the password check needs (ADR-0014).
  const user = await one<{ user_id: string; organization_id: string; password_hash: string | null; org_role: OrgRole; status: string; mfa_enabled: boolean }>(
    q,
    'SELECT * FROM rd_login_lookup($1)',
    [email],
  );
  // Track: single sign-on required (slice 6a): the password isn't even checked. Org admins keep it.
  // The setting is read in the address's organization (ADR-0019); nothing else is, before the password.
  if (user?.status === 'active' && user.org_role !== 'child' && (await withScope(user.organization_id, () => ssoRequiredFor(deps, deps.pool, user.organization_id, user.org_role)))) {
    throw new AppError(403, 'sso_required', "Sign in with your organization's single sign-on");
  }
  const ok = await verifyPassword(password, user?.password_hash ?? null);
  // Children in a family never sign in (doc 08); they have no password either.
  if (!user || !ok || user.status !== 'active' || user.org_role === 'child') {
    if (user) {
      // Outside the transaction: the throw below rolls it back, and failures must stay recorded.
      await withScope(user.organization_id, () =>
        audit(deps.pool, {
          organizationId: user.organization_id,
          actor: { kind: 'system' },
          action: 'auth.login',
          targetType: 'user',
          targetId: user.user_id,
          result: 'denied',
          requestId,
        }),
      );
    }
    throw errors.unauthenticated('Email or password is incorrect');
  }
  // The password proved which organization this request acts for.
  await enterScope(q, user.organization_id);
  const needsMfa = mustUseMfa(deps, user.org_role, user.mfa_enabled);
  const token = await createSession(deps, q, user.user_id, user.organization_id, !needsMfa);
  if (previousToken) await q.query('UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [sha256Hex(previousToken)]);
  await audit(q, {
    organizationId: user.organization_id,
    actor: { kind: 'system' },
    action: 'auth.login',
    targetType: 'user',
    targetId: user.user_id,
    requestId,
    metadata: { mfa_pending: needsMfa },
  });
  return { token, response: { mfa_required: needsMfa, mfa_enrolled: user.mfa_enabled } };
}

/**
 * A new browser session; returns the cookie value (only its hash is stored). Every new session
 * follows a proof of who the person is, so it starts authenticated now (step-up, RC14-2).
 */
export async function createSession(deps: Deps, q: Queryable, userId: string, orgId: string, mfaVerified: boolean): Promise<string> {
  const token = randomToken();
  const expires = new Date(deps.now().getTime() + deps.config.sessionTtlHours * 3600_000);
  await q.query(
    `INSERT INTO user_sessions (user_id, organization_id, token_hash, mfa_verified, expires_at, authenticated_at) VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, orgId, sha256Hex(token), mfaVerified, expires.toISOString(), deps.now().toISOString()],
  );
  return token;
}

/** Who the caller's organization is, for the route-audience gate (OK-102). */
export interface CallerOrg {
  orgKind: 'family' | 'business';
  locale: string | null;
}

export async function authenticateUser(deps: Deps, q: Queryable, token: string): Promise<(UserActor & CallerOrg) | null> {
  const r = await one<{
    session_id: string;
    mfa_verified: boolean;
    user_id: string;
    organization_id: string;
    org_role: OrgRole;
    display_name: string;
    org_kind: 'family' | 'business';
    locale: string | null;
    authenticated_at: Date | null;
  }>(
    q,
    'SELECT * FROM rd_auth_session($1, $2)',
    [sha256Hex(token), deps.now().toISOString()],
  );
  if (!r) return null;
  return {
    kind: 'user',
    userId: r.user_id,
    organizationId: r.organization_id,
    orgRole: r.org_role,
    displayName: r.display_name,
    sessionId: r.session_id,
    mfaVerified: r.mfa_verified,
    authenticatedAt: r.authenticated_at ? new Date(r.authenticated_at) : null,
    orgKind: r.org_kind,
    locale: r.locale,
  };
}

export async function logout(q: Queryable, actor: UserActor): Promise<void> {
  await q.query('UPDATE user_sessions SET revoked_at = now() WHERE id = $1', [actor.sessionId]);
}

export async function verifyMfa(deps: Deps, q: Queryable, actor: UserActor, code: string, requestId?: string): Promise<void> {
  const u = await one<{ mfa_secret_enc: string | null; mfa_enabled: boolean }>(
    q,
    'SELECT mfa_secret_enc, mfa_enabled FROM users WHERE id = $1',
    [actor.userId],
  );
  if (!u?.mfa_enabled || !u.mfa_secret_enc) throw errors.conflict('mfa_not_enrolled', 'Set up multi-factor authentication first');
  const ok = verifyTotp(decryptSecret(deps.config.appEncryptionKey, u.mfa_secret_enc), code, deps.now().getTime());
  await audit(ok ? q : deps.pool, {
    organizationId: actor.organizationId,
    actor,
    action: 'auth.mfa_verify',
    targetType: 'user',
    targetId: actor.userId,
    result: ok ? 'success' : 'denied',
    requestId,
  });
  if (!ok) throw errors.unauthenticated('The code is not valid');
  await q.query('UPDATE user_sessions SET mfa_verified = true, authenticated_at = $2 WHERE id = $1', [actor.sessionId, deps.now().toISOString()]);
}

/**
 * `POST /v1/auth/step-up` (OK-164 AC3; PRD FR-87, RC14-2): the parent proves again who they are,
 * so the session's `authenticated_at` is now and the removal routes (`assertStepUp`) accept it
 * for 5 minutes. The password, then the MFA code when the account has MFA. Every try is audited
 * (`auth.step_up`), a failed one outside the transaction so the rollback keeps it; neither the
 * password nor the code is ever written. A wrong password or code is 401 `step_up_failed`, not
 * `unauthenticated`: the session is still good, and the app must not sign the parent out.
 */
export async function stepUp(deps: Deps, q: Queryable, actor: UserActor, body: { password: string; code?: string }, requestId?: string): Promise<{ ok: true; authenticated_at: string }> {
  // An API token is not a person at a keyboard: it can never step up (assertStepUp refuses it too).
  if (actor.token) throw errors.forbidden('Sign in to confirm it is you');
  const u = await one<{ password_hash: string | null; mfa_enabled: boolean; mfa_secret_enc: string | null }>(
    q,
    'SELECT password_hash, mfa_enabled, mfa_secret_enc FROM users WHERE id = $1',
    [actor.userId],
  );
  const record = (ok: boolean, factor: 'password' | 'mfa') =>
    audit(ok ? q : deps.pool, {
      organizationId: actor.organizationId,
      actor,
      action: 'auth.step_up',
      targetType: 'user',
      targetId: actor.userId,
      result: ok ? 'success' : 'denied',
      requestId,
      metadata: { factor },
    });
  if (!u || !(await verifyPassword(body.password, u.password_hash))) {
    await record(false, 'password');
    throw new AppError(401, 'step_up_failed', 'That password is not right.');
  }
  if (u.mfa_enabled) {
    if (!body.code) throw new AppError(401, 'mfa_code_required', 'Enter the code from your authenticator app too.');
    if (!u.mfa_secret_enc || !verifyTotp(decryptSecret(deps.config.appEncryptionKey, u.mfa_secret_enc), body.code, deps.now().getTime())) {
      await record(false, 'mfa');
      throw new AppError(401, 'step_up_failed', 'That code is not right.');
    }
  }
  const at = deps.now().toISOString();
  await q.query('UPDATE user_sessions SET authenticated_at = $2 WHERE id = $1', [actor.sessionId, at]);
  await record(true, u.mfa_enabled ? 'mfa' : 'password');
  return { ok: true, authenticated_at: at };
}

export async function startMfaEnrollment(deps: Deps, q: Queryable, actor: UserActor): Promise<MfaEnrollResponse> {
  const u = await one<{ email: string; mfa_enabled: boolean }>(q, 'SELECT email, mfa_enabled FROM users WHERE id = $1', [
    actor.userId,
  ]);
  if (u?.mfa_enabled) throw errors.conflict('mfa_already_enrolled', 'Multi-factor authentication is already set up');
  const secret = newTotpSecret();
  await q.query('UPDATE users SET mfa_secret_enc = $2 WHERE id = $1', [
    actor.userId,
    encryptSecret(deps.config.appEncryptionKey, secret),
  ]);
  const label = encodeURIComponent(`RoundDigital Track:${u!.email}`);
  return {
    secret_base32: secret,
    otpauth_url: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent('RoundDigital Track')}&digits=6&period=30`,
  };
}

/** Turns MFA on and returns the one-time recovery codes, shown once. */
export async function confirmMfaEnrollment(deps: Deps, q: Queryable, actor: UserActor, code: string, requestId?: string): Promise<string[]> {
  const u = await one<{ mfa_secret_enc: string | null; mfa_enabled: boolean }>(
    q,
    'SELECT mfa_secret_enc, mfa_enabled FROM users WHERE id = $1',
    [actor.userId],
  );
  if (!u?.mfa_secret_enc || u.mfa_enabled) throw errors.conflict('mfa_enrollment_not_started', 'Start enrollment first');
  if (!verifyTotp(decryptSecret(deps.config.appEncryptionKey, u.mfa_secret_enc), code, deps.now().getTime())) {
    throw errors.validation('The code is not valid');
  }
  await q.query('UPDATE users SET mfa_enabled = true WHERE id = $1', [actor.userId]);
  await q.query('UPDATE user_sessions SET mfa_verified = true, authenticated_at = $2 WHERE id = $1', [actor.sessionId, deps.now().toISOString()]);
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'auth.mfa_enrolled',
    targetType: 'user',
    targetId: actor.userId,
    requestId,
  });
  return issueRecoveryCodes(deps, q, actor.organizationId, actor.userId);
}

/** How long a device whose credential ended still fetches its signed lifecycle (arch §6.6). */
export const LIFECYCLE_DELIVERY_MS = 7 * 86_400_000;
/** The signed states a device keeps fetching after its credential ended (arch §6.6, ADR-0016). */
const DELIVERED_STATES = ['ended', 'released', 'paused'];

/**
 * A device credential → the device. A credential that is not active is `'revoked'`, except
 * that with `lifecycleDelivery` (the `family-rules` route) a device whose signed state is
 * `ended`, `released` or `paused` still gets it for 7 days, so it can verify why it stopped
 * (a bare 401 never releases anything on the device) — even when its child was removed (the
 * user is deactivated and the profile deleted; the signed document is then lifecycle-only).
 */
export async function authenticateDevice(
  q: Queryable,
  credential: string,
  opts: { lifecycleDelivery?: boolean; now?: Date } = {},
): Promise<(DeviceActor & CallerOrg & { publicKey: string | null }) | 'revoked' | null> {
  const r = await one<{
    device_id: string;
    user_id: string;
    organization_id: string;
    credential_status: string;
    user_status: string;
    org_kind: 'family' | 'business';
    locale: string | null;
    lifecycle_state: string;
    lifecycle_at: Date | null;
    device_public_key: string | null;
    lifecycle_acked_at: Date | null;
  }>(q, 'SELECT * FROM rd_auth_device($1)', [sha256Hex(credential)]);
  if (!r) return null;
  const delivered =
    opts.lifecycleDelivery === true &&
    DELIVERED_STATES.includes(r.lifecycle_state) &&
    r.lifecycle_at !== null &&
    // OK-144a AC3: once the device acknowledged its signed state, nothing more is delivered.
    r.lifecycle_acked_at === null &&
    (opts.now ?? new Date()).getTime() - new Date(r.lifecycle_at).getTime() <= LIFECYCLE_DELIVERY_MS;
  // A delivered lifecycle needs no active user: a removed child's device must still learn it
  // ended (v1.2 review CR2v-3). Anything else needs an active credential and an active user.
  if (!delivered && (r.credential_status !== 'active' || r.user_status !== 'active')) return 'revoked';
  return { kind: 'device', deviceId: r.device_id, userId: r.user_id, organizationId: r.organization_id, orgKind: r.org_kind, locale: r.locale, publicKey: r.device_public_key };
}

export async function setPassword(q: Queryable, userId: string, password: string): Promise<void> {
  await q.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, await hashPassword(password)]);
}
