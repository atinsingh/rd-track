import { orgWebUrl } from '../../config';
import { createHmac, randomInt } from 'node:crypto';
import {
  EMAIL_CHANGE_TTL_HOURS,
  INVITE_TTL_DAYS,
  PASSWORD_RESET_TTL_MINUTES,
  RECOVERY_CODE_COUNT,
  type AccountSecurity,
  type AppLocale,
  type InviteInfo,
  type OrgRole,
} from '@rd/contracts';
import type { Deps, UserActor } from '../../context';
import { enterScope, many, one, type Queryable } from '../../db/pool';
import type { EmailMessage } from '../../email/sender';
import { actionEmail } from '../../email/templates';
import { hashPassword, randomToken, sha256Hex, verifyPassword } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { audit } from '../audit/service';
import { ssoRequiredFor } from '../sso/service';
import { publish } from '../engine/events';
import { notify } from '../engine/notify';
import { langOfUser, type Lang, type Localized } from '../../i18n';
import { isValidTimeZone } from '../scheduling/tz';
import { createSession, mustUseMfa } from './service';

/**
 * Engine slice 2 (docs/design/07-product-review.md): invites, password reset, email change,
 * MFA recovery and the person's own account settings. Nobody is ever shown someone
 * else's password; every emailed link is single-use, expires, and is stored only hashed.
 */

type Purpose = 'invite' | 'password_reset' | 'email_change';

interface TokenRow {
  id: string;
  organization_id: string;
  user_id: string;
  data: Record<string, string>;
  expires_at: string;
}

const HOUR = 3600_000;

/** Issues a fresh link, cancelling any earlier unused one for the same person and purpose. */
async function issueToken(
  q: Queryable,
  p: { orgId: string; userId: string; purpose: Purpose; ttlMs: number; now: Date; createdBy?: string | null; data?: Record<string, string> },
): Promise<string> {
  await q.query(`UPDATE auth_tokens SET used_at = $3 WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, [p.userId, p.purpose, p.now.toISOString()]);
  const raw = randomToken(32);
  await q.query(
    `INSERT INTO auth_tokens (organization_id, user_id, purpose, token_hash, data, created_by, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [p.orgId, p.userId, p.purpose, sha256Hex(raw), p.data ?? {}, p.createdBy ?? null, p.now.toISOString(), new Date(p.now.getTime() + p.ttlMs).toISOString()],
  );
  return raw;
}

/**
 * A link from an email is a public request: the allow-listed definer verifies it and names its
 * one organization, and the rest of the transaction runs in that scope (ADR-0014, RC-1).
 */
async function enterTokenScope(q: Queryable, purpose: Purpose, raw: string, now: Date): Promise<boolean> {
  const t = await one<{ organization_id: string }>(q, 'SELECT organization_id FROM rd_auth_token($1, $2, $3)', [sha256Hex(raw), purpose, now.toISOString()]);
  if (!t) return false;
  await enterScope(q, t.organization_id);
  return true;
}

async function peekToken(q: Queryable, purpose: Purpose, raw: string, now: Date): Promise<TokenRow | null> {
  if (!(await enterTokenScope(q, purpose, raw, now))) return null;
  return one<TokenRow>(
    q,
    `SELECT id, organization_id, user_id, data, expires_at FROM auth_tokens
     WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > $3`,
    [sha256Hex(raw), purpose, now.toISOString()],
  );
}

/** Marks the link used, exactly once. */
async function consumeToken(q: Queryable, purpose: Purpose, raw: string, now: Date): Promise<TokenRow | null> {
  if (!(await enterTokenScope(q, purpose, raw, now))) return null;
  return one<TokenRow>(
    q,
    `UPDATE auth_tokens SET used_at = $3 WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > $3
     RETURNING id, organization_id, user_id, data, expires_at`,
    [sha256Hex(raw), purpose, now.toISOString()],
  );
}

const invalidLink = (what: string) => new AppError(400, 'link_invalid', `This ${what} link is invalid, expired or already used.`);

/**
 * The name an email from this organization may show. A family's name is usually the
 * children's surname (child data, OK-159), and these emails can go to an address that is not
 * a user yet (an email change, an invite), which the recipient guard can't recognise: so a
 * family is always just "Clearkin" (CR2-5).
 */
async function orgName(q: Queryable, orgId: string): Promise<string> {
  const o = await one<{ name: string; kind: string }>(q, 'SELECT name, kind FROM organizations WHERE id = $1', [orgId]);
  if (!o) return 'Your organization';
  return o.kind === 'family' ? 'Clearkin' : o.name;
}

/**
 * A signed-in session; privileged roles still go through MFA. Through `createSession`, the one
 * helper every sign-in uses, so it counts as a fresh authentication (step-up; CR2v-7).
 */
export async function startUserSession(deps: Deps, q: Queryable, u: { id: string; organization_id: string; org_role: OrgRole; mfa_enabled: boolean }): Promise<string> {
  return createSession(deps, q, u.id, u.organization_id, !mustUseMfa(deps, u.org_role, u.mfa_enabled));
}

async function securityNotice(q: Queryable, orgId: string, userId: string, kind: string, title: Localized, body: Localized) {
  await notify(q, orgId, [userId], { kind, category: 'security', title, body, link: '/me/settings', emailTemplate: 'account_security', ref: { type: 'user', id: userId } });
}

// ───────────── invites (G1, G4) ─────────────

/**
 * Sends (or re-sends) an invite to someone who hasn't chosen a password yet. Returns the
 * email for the caller to send after commit.
 */
export async function inviteUser(deps: Deps, q: Queryable, p: { orgId: string; userId: string; invitedBy: UserActor | null; requestId?: string }): Promise<EmailMessage> {
  const u = await one<{ email: string; display_name: string; password_hash: string | null; status: string; org_role: string }>(
    q,
    'SELECT email, display_name, password_hash, status, org_role FROM users WHERE id = $1 AND organization_id = $2',
    [p.userId, p.orgId],
  );
  if (!u) throw errors.notFound('User');
  // Children in a family never sign in (doc 08).
  if (u.org_role === 'child') throw errors.conflict('child_no_sign_in', 'Children don’t sign in to Clearkin');
  if (u.status !== 'active') throw errors.conflict('user_deactivated', 'Reactivate this person before inviting them');
  if (u.password_hash) throw errors.conflict('already_joined', 'This person has already joined');
  const now = deps.now();
  const raw = await issueToken(q, { orgId: p.orgId, userId: p.userId, purpose: 'invite', ttlMs: INVITE_TTL_DAYS * 24 * HOUR, now, createdBy: p.invitedBy?.userId });
  await q.query('UPDATE users SET invited_at = $2 WHERE id = $1', [p.userId, now.toISOString()]);
  await publish(q, { organizationId: p.orgId, type: 'user.invited', subjectUserId: p.userId, actorUserId: p.invitedBy?.userId ?? null });
  await audit(q, {
    organizationId: p.orgId,
    actor: p.invitedBy ?? { kind: 'system' },
    action: 'user.invite',
    targetType: 'user',
    targetId: p.userId,
    targetUserId: p.userId,
    requestId: p.requestId,
  });
  const org = await orgName(q, p.orgId);
  const l = await langOfUser(q, p.userId);
  return actionEmail({
    l,
    to: u.email,
    orgName: org,
    title: l.t('invite.title', { inviter: p.invitedBy?.displayName ?? org }),
    body: l.t('invite.body', { org }),
    actionLabel: l.t('invite.action'),
    url: `${await orgWebUrl(deps.config, q, p.orgId)}/invite?token=${raw}`,
    expires: l.t('email.inDays', { n: INVITE_TTL_DAYS }),
    ignore: l.t('invite.ignore'),
  });
}

export async function inviteInfo(deps: Deps, q: Queryable, raw: string): Promise<InviteInfo> {
  const t = await peekToken(q, 'invite', raw, deps.now());
  if (!t) throw invalidLink('invite');
  const u = await one<{ email: string; display_name: string; organization_name: string }>(
    q,
    `SELECT u.email, u.display_name, o.name AS organization_name FROM users u JOIN organizations o ON o.id = u.organization_id
     WHERE u.id = $1 AND u.status = 'active' AND u.password_hash IS NULL`,
    [t.user_id],
  );
  if (!u) throw invalidLink('invite');
  return { ...u, expires_at: t.expires_at };
}

/** Sets the person's own password and signs them in. */
export async function acceptInvite(
  deps: Deps,
  q: Queryable,
  input: { token: string; password: string; timezone?: string },
  requestId?: string,
): Promise<string> {
  const t = await consumeToken(q, 'invite', input.token, deps.now());
  if (!t) throw invalidLink('invite');
  const u = await one<{ id: string; organization_id: string; org_role: OrgRole; mfa_enabled: boolean }>(
    q,
    `UPDATE users SET password_hash = $2, timezone = COALESCE($3, timezone) WHERE id = $1 AND status = 'active' AND password_hash IS NULL
     RETURNING id, organization_id, org_role, mfa_enabled`,
    [t.user_id, await hashPassword(input.password), input.timezone && isValidTimeZone(input.timezone) ? input.timezone : null],
  );
  if (!u) throw invalidLink('invite');
  await audit(q, { organizationId: u.organization_id, actor: { kind: 'system' }, action: 'user.invite_accepted', targetType: 'user', targetId: u.id, targetUserId: u.id, requestId });
  return startUserSession(deps, q, u);
}

// ───────────── password reset (G3) ─────────────

/**
 * Always answers the same way. Someone who was invited but never joined gets their invite
 * again; an unknown or deactivated address gets nothing.
 */
export async function requestPasswordReset(deps: Deps, q: Queryable, email: string, requestId?: string): Promise<EmailMessage | null> {
  const found = await one<{ user_id: string; organization_id: string; status: string; org_role: string }>(q, 'SELECT * FROM rd_login_lookup($1)', [email]);
  if (!found || found.status !== 'active' || found.org_role === 'child') return null;
  // The address is the person's own; the email goes only to it, so this names its organization.
  await enterScope(q, found.organization_id);
  const u = await one<{ id: string; organization_id: string; email: string; password_hash: string | null; org_role: string }>(
    q,
    `SELECT id, organization_id, email, password_hash, org_role FROM users WHERE id = $1`,
    [found.user_id],
  );
  if (!u) return null;
  // People who must use single sign-on have no Track password to reset.
  if (await ssoRequiredFor(deps, q, u.organization_id, u.org_role)) return null;
  if (!u.password_hash) return inviteUser(deps, q, { orgId: u.organization_id, userId: u.id, invitedBy: null, requestId });
  const raw = await issueToken(q, { orgId: u.organization_id, userId: u.id, purpose: 'password_reset', ttlMs: PASSWORD_RESET_TTL_MINUTES * 60_000, now: deps.now() });
  await audit(q, { organizationId: u.organization_id, actor: { kind: 'system' }, action: 'auth.password_reset_requested', targetType: 'user', targetId: u.id, targetUserId: u.id, requestId });
  const l = await langOfUser(q, u.id);
  return actionEmail({
    l,
    to: u.email,
    orgName: await orgName(q, u.organization_id),
    title: l.t('reset.title'),
    body: l.t('reset.body'),
    actionLabel: l.t('reset.action'),
    url: `${await orgWebUrl(deps.config, q, u.organization_id)}/reset?token=${raw}`,
    expires: l.t('email.inMinutes', { n: PASSWORD_RESET_TTL_MINUTES }),
    ignore: l.t('reset.ignore'),
  });
}

export async function confirmPasswordReset(deps: Deps, q: Queryable, input: { token: string; password: string }, requestId?: string): Promise<void> {
  const t = await consumeToken(q, 'password_reset', input.token, deps.now());
  if (!t) throw invalidLink('password reset');
  await q.query(`UPDATE users SET password_hash = $2 WHERE id = $1 AND status = 'active'`, [t.user_id, await hashPassword(input.password)]);
  await q.query('UPDATE user_sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL', [t.user_id, deps.now().toISOString()]);
  await audit(q, { organizationId: t.organization_id, actor: { kind: 'system' }, action: 'auth.password_reset', targetType: 'user', targetId: t.user_id, targetUserId: t.user_id, requestId });
  await securityNotice(q, t.organization_id, t.user_id, 'password_changed', (l) => l.t('sec.passwordChanged.title'), (l) => l.t('sec.passwordReset.body'));
}

// ───────────── MFA recovery (G5) ─────────────

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no i, l, o, 0, 1

function newRecoveryCode(): string {
  const pick = () => Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `${pick()}-${pick()}`;
}

/** Keyed hash: the codes are short, so a leaked table alone must not be enough to test guesses. */
function recoveryHash(deps: Deps, code: string): string {
  return createHmac('sha256', deps.config.appEncryptionKey).update(code.toLowerCase()).digest('hex');
}

/** Replaces any earlier codes with a fresh set, returned once. */
export async function issueRecoveryCodes(deps: Deps, q: Queryable, orgId: string, userId: string): Promise<string[]> {
  await q.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [userId]);
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  for (const c of codes) {
    await q.query('INSERT INTO mfa_recovery_codes (organization_id, user_id, code_hash) VALUES ($1, $2, $3)', [orgId, userId, recoveryHash(deps, c)]);
  }
  return codes;
}

export async function regenerateRecoveryCodes(deps: Deps, q: Queryable, actor: UserActor, requestId?: string): Promise<string[]> {
  const u = await one<{ mfa_enabled: boolean }>(q, 'SELECT mfa_enabled FROM users WHERE id = $1', [actor.userId]);
  if (!u?.mfa_enabled) throw errors.conflict('mfa_not_enrolled', 'Set up multi-factor authentication first');
  if (!actor.mfaVerified) throw errors.mfaRequired();
  const codes = await issueRecoveryCodes(deps, q, actor.organizationId, actor.userId);
  await audit(q, { organizationId: actor.organizationId, actor, action: 'auth.mfa_recovery_codes_issued', targetType: 'user', targetId: actor.userId, requestId });
  await securityNotice(q, actor.organizationId, actor.userId, 'recovery_codes', (l) => l.t('sec.newCodes.title'), (l) => l.t('sec.newCodes.body'));
  return codes;
}

/** Completes the MFA step with a recovery code instead of the authenticator app. */
export async function verifyWithRecoveryCode(deps: Deps, q: Queryable, actor: UserActor, code: string, requestId?: string): Promise<number> {
  const used = await one<{ id: string }>(
    q,
    `UPDATE mfa_recovery_codes SET used_at = $3 WHERE id = (
       SELECT id FROM mfa_recovery_codes WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL LIMIT 1)
     RETURNING id`,
    [actor.userId, recoveryHash(deps, code), deps.now().toISOString()],
  );
  await audit(used ? q : deps.pool, {
    organizationId: actor.organizationId,
    actor,
    action: 'auth.mfa_recovery_code',
    targetType: 'user',
    targetId: actor.userId,
    result: used ? 'success' : 'denied',
    requestId,
  });
  if (!used) throw errors.unauthenticated('That recovery code is not valid or was already used');
  await q.query('UPDATE user_sessions SET mfa_verified = true, authenticated_at = $2 WHERE id = $1', [actor.sessionId, deps.now().toISOString()]);
  const left = (await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL', [actor.userId]))!.n;
  await securityNotice(
    q,
    actor.organizationId,
    actor.userId,
    'recovery_code_used',
    (l) => l.t('sec.codeUsed.title'),
    (l) => l.t(left === 1 ? 'sec.codeUsed.body.one' : 'sec.codeUsed.body.other', { n: left }),
  );
  return left;
}

/**
 * Another org admin turns MFA off for someone who lost their device. Needs the resetter's
 * own MFA; nobody resets their own. The person signs in again and sets MFA up afresh.
 */
export async function adminResetMfa(deps: Deps, q: Queryable, actor: UserActor, userId: string, requestId?: string): Promise<void> {
  if (!actor.mfaVerified && deps.config.mfaRequiredForAdmins) throw errors.mfaRequired();
  if (userId === actor.userId) throw errors.validation('Use a recovery code to reset your own multi-factor authentication');
  const u = await one<{ org_role: OrgRole; mfa_enabled: boolean }>(q, 'SELECT org_role, mfa_enabled FROM users WHERE id = $1 AND organization_id = $2', [userId, actor.organizationId]);
  if (!u) throw errors.notFound('User');
  if (u.org_role === 'super_admin' && actor.orgRole !== 'super_admin') throw errors.forbidden();
  if (!u.mfa_enabled) throw errors.conflict('mfa_not_enrolled', 'This person has no multi-factor authentication to reset');
  await q.query('UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL WHERE id = $1', [userId]);
  await q.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [userId]);
  await q.query('UPDATE user_sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL', [userId, deps.now().toISOString()]);
  await audit(q, { organizationId: actor.organizationId, actor, action: 'user.mfa_reset', targetType: 'user', targetId: userId, targetUserId: userId, requestId });
  await securityNotice(
    q,
    actor.organizationId,
    userId,
    'mfa_reset',
    (l) => l.t('sec.mfaReset.title'),
    (l) => l.t('sec.mfaReset.body', { name: actor.displayName }),
  );
}

// ───────────── my account (G13) ─────────────

export async function updateMe(
  q: Queryable,
  actor: UserActor,
  patch: { display_name?: string; timezone?: string; locale?: AppLocale | null },
  requestId?: string,
): Promise<void> {
  if (patch.timezone && !isValidTimeZone(patch.timezone)) throw errors.validation('Unknown time zone');
  await q.query(
    `UPDATE users SET display_name = COALESCE($2, display_name), timezone = COALESCE($3, timezone),
       locale = CASE WHEN $4 THEN $5 ELSE locale END WHERE id = $1`,
    [actor.userId, patch.display_name ?? null, patch.timezone ?? null, patch.locale !== undefined, patch.locale ?? null],
  );
  await audit(q, { organizationId: actor.organizationId, actor, action: 'user.update_self', targetType: 'user', targetId: actor.userId, targetUserId: actor.userId, requestId, metadata: { fields: Object.keys(patch) } });
}

/**
 * Checks the person's current password. A right one proves who they are, so the session counts
 * as freshly authenticated (step-up; CR2v-7).
 */
async function assertPassword(deps: Deps, q: Queryable, actor: UserActor, password: string): Promise<{ email: string }> {
  const u = await one<{ email: string; password_hash: string | null }>(q, 'SELECT email, password_hash FROM users WHERE id = $1', [actor.userId]);
  if (!u || !(await verifyPassword(password, u.password_hash))) throw new AppError(400, 'wrong_password', 'Your current password is not correct');
  if (!actor.token) await q.query('UPDATE user_sessions SET authenticated_at = $2 WHERE id = $1', [actor.sessionId, deps.now().toISOString()]);
  return u;
}

/** Changes the password and ends every other sign-in. */
export async function changePassword(deps: Deps, q: Queryable, actor: UserActor, input: { current_password: string; new_password: string }, requestId?: string): Promise<void> {
  await assertPassword(deps, q, actor, input.current_password);
  await q.query('UPDATE users SET password_hash = $2 WHERE id = $1', [actor.userId, await hashPassword(input.new_password)]);
  await q.query('UPDATE user_sessions SET revoked_at = $3 WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [actor.userId, actor.sessionId, deps.now().toISOString()]);
  await audit(q, { organizationId: actor.organizationId, actor, action: 'auth.password_changed', targetType: 'user', targetId: actor.userId, requestId });
  await securityNotice(q, actor.organizationId, actor.userId, 'password_changed', (l) => l.t('sec.passwordChanged.title'), (l) => l.t('sec.passwordChanged.body'));
}

/** Sends a confirmation link to the new address and a heads-up to the current one. */
export async function requestEmailChange(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  input: { new_email: string; current_password: string },
  requestId?: string,
): Promise<EmailMessage[]> {
  const me = await assertPassword(deps, q, actor, input.current_password);
  if (me.email.toLowerCase() === input.new_email.toLowerCase()) throw errors.validation('That is already your email address');
  if ((await one<{ e: boolean }>(q, 'SELECT rd_email_exists($1) AS e', [input.new_email]))!.e) {
    throw errors.conflict('email_taken', 'Another account uses that email address');
  }
  const raw = await issueToken(q, {
    orgId: actor.organizationId,
    userId: actor.userId,
    purpose: 'email_change',
    ttlMs: EMAIL_CHANGE_TTL_HOURS * HOUR,
    now: deps.now(),
    data: { new_email: input.new_email },
  });
  await audit(q, { organizationId: actor.organizationId, actor, action: 'user.email_change_requested', targetType: 'user', targetId: actor.userId, requestId });
  const org = await orgName(q, actor.organizationId);
  const l = await langOfUser(q, actor.userId);
  const web = await orgWebUrl(deps.config, q, actor.organizationId);
  return [
    actionEmail({
      l,
      to: input.new_email,
      orgName: org,
      title: l.t('emailChange.title'),
      body: l.t('emailChange.body', { email: me.email }),
      actionLabel: l.t('emailChange.action'),
      url: `${web}/email-change?token=${raw}`,
      expires: l.t('email.inHours', { n: EMAIL_CHANGE_TTL_HOURS }),
      ignore: l.t('emailChange.ignore'),
    }),
    {
      to: me.email,
      subject: l.t('emailChange.oldSubject'),
      text: l.t('emailChange.oldText', { email: input.new_email, url: `${web}/reset` }),
    },
  ];
}

export async function confirmEmailChange(deps: Deps, q: Queryable, raw: string, requestId?: string): Promise<{ old: string; next: string; l: Lang }> {
  const t = await consumeToken(q, 'email_change', raw, deps.now());
  if (!t?.data.new_email) throw invalidLink('email change');
  const next = t.data.new_email;
  if ((await one<{ e: boolean }>(q, 'SELECT rd_email_exists($1) AS e', [next]))!.e) throw errors.conflict('email_taken', 'Another account now uses that email address');
  const before = await one<{ email: string }>(q, 'SELECT email FROM users WHERE id = $1', [t.user_id]);
  await q.query(`UPDATE users SET email = $2 WHERE id = $1 AND status = 'active'`, [t.user_id, next]);
  await audit(q, { organizationId: t.organization_id, actor: { kind: 'system' }, action: 'user.email_changed', targetType: 'user', targetId: t.user_id, targetUserId: t.user_id, requestId });
  await securityNotice(q, t.organization_id, t.user_id, 'email_changed', (l) => l.t('sec.emailChanged.title'), (l) => l.t('sec.emailChanged.body', { email: next }));
  return { old: before!.email, next, l: await langOfUser(q, t.user_id) };
}

export async function accountSecurity(deps: Deps, q: Queryable, actor: UserActor): Promise<AccountSecurity> {
  const u = await one<{ mfa_enabled: boolean }>(q, 'SELECT mfa_enabled FROM users WHERE id = $1', [actor.userId]);
  const codes = await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL', [actor.userId]);
  const sessions = await one<{ n: number }>(
    q,
    'SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL AND expires_at > $3',
    [actor.userId, actor.sessionId, deps.now().toISOString()],
  );
  const pending = await many<{ data: { new_email?: string } }>(
    q,
    `SELECT data FROM auth_tokens WHERE user_id = $1 AND purpose = 'email_change' AND used_at IS NULL AND expires_at > $2`,
    [actor.userId, deps.now().toISOString()],
  );
  return {
    mfa_enabled: !!u?.mfa_enabled,
    recovery_codes_left: codes?.n ?? 0,
    other_sessions: sessions?.n ?? 0,
    pending_email: pending[0]?.data.new_email ?? null,
  };
}

/** Signs out everywhere except here. */
export async function signOutOthers(deps: Deps, q: Queryable, actor: UserActor, requestId?: string): Promise<number> {
  const r = await q.query('UPDATE user_sessions SET revoked_at = $3 WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [actor.userId, actor.sessionId, deps.now().toISOString()]);
  await audit(q, { organizationId: actor.organizationId, actor, action: 'auth.signed_out_others', targetType: 'user', targetId: actor.userId, requestId });
  return r.rowCount ?? 0;
}
