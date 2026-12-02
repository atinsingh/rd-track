import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import type { z } from 'zod';
import {
  DEVICE_ATTESTATION_STATEMENT_VERSION,
  matchLocale,
  type LinkRequestCreated,
  type LinkRequestStatus,
  type LinkRequestView,
  type LinkTokenResponse,
  type linkApprove,
  type linkRequestCreate,
} from '@rd/contracts';
import type { Deps, UserActor } from '../../context';
import { enterScope, many, one, type Queryable } from '../../db/pool';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { SERVER_DEFAULT_LOCALE, lang } from '../../i18n';
import { audit } from '../audit/service';
import { notify } from '../engine/notify';
import { dbNow } from '../family/clock';
import { activeForAnotherChild, assertCanConnect, deviceBoundError, issueEnrollmentCode, lockComputer } from './service';
import { holdIfTombstoned } from './rebound';

/**
 * Signing in to connect a computer (the browser flow, as desktop apps do it; architecture §6.2):
 * the app opens a request and shows a short code; the person signs in on the web, checks the
 * code matches and confirms (a parent picks the child and attests, FR-78); the app, polling with
 * a secret only it holds, then gets a one-time enrollment code and enrolls with it.
 *
 * OK-109a: the request lives **5 minutes** (PRD FR-18, architecture R2-8); viewing, approving
 * and denying need the signed nonce from `approve_url`; the table is behind FORCE RLS and is
 * read and written only through the `rd_link_request*` definer functions (ADR-0014).
 */

export const LINK_TTL_MIN = 5;
export const LINK_POLL_SECONDS = 2;
/** No 0/O, 1/I/L: easy to compare at a glance. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LinkRow {
  id: string;
  secret_hash: string;
  user_code: string;
  device_name: string;
  os: LinkRequestView['os'];
  status: 'pending' | 'approved' | 'denied' | 'used';
  organization_id: string | null;
  user_id: string | null;
  approved_by: string | null;
  expires_at: string;
  install_fingerprint_hmac: string | null;
  network_prefix: string | null;
}

function userCode(): string {
  const chars = [...randomBytes(8)].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/** HMAC of the install fingerprint with the server pepper (OK-110a); the raw value is never stored. */
export function fingerprintHmac(deps: Pick<Deps, 'config'>, fingerprint: string): string {
  return createHmac('sha256', deps.config.devicePepper).update(`openkin-fingerprint-v1:${fingerprint}`).digest('hex');
}

/** The nonce in `approve_url`: the request id signed with the server pepper (R2-8). */
export function linkNonce(deps: Pick<Deps, 'config'>, id: string): string {
  return createHmac('sha256', deps.config.devicePepper).update(`openkin-link-nonce-v1:${id}`).digest('base64url');
}
function nonceOk(deps: Pick<Deps, 'config'>, id: string, nonce: string | undefined): boolean {
  if (!nonce) return false;
  const want = Buffer.from(linkNonce(deps, id));
  const got = Buffer.from(nonce);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The network a request came from, coarsely (an IPv4 /24, an IPv6 /48): compared, never shown. */
export function networkPrefix(ip: string | undefined): string | null {
  if (!ip) return null;
  const v4 = ip.startsWith('::ffff:') && isIPv4(ip.slice(7)) ? ip.slice(7) : ip;
  if (isIPv4(v4)) return `${v4.split('.').slice(0, 3).join('.')}.0/24`;
  if (isIPv6(ip)) {
    const [head = '', tail = ''] = ip.split('::');
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
    return `${full.slice(0, 3).map((g) => g.toLowerCase().replace(/^0+(?=.)/, '')).join(':')}::/48`;
  }
  return null;
}

/** 409 `device_bound` in the parent's language (E15; EN and FR). */
async function deviceBound(q: Queryable, actor: UserActor, acceptLanguage: string | undefined): Promise<AppError> {
  const mine = (await one<{ locale: string | null }>(q, 'SELECT locale FROM users WHERE id = $1', [actor.userId]))?.locale;
  const preferred = [mine, ...(acceptLanguage ?? '').split(',').map((p) => p.split(';')[0]!.trim())].filter((x): x is string => Boolean(x));
  const l = lang(matchLocale(preferred) ?? SERVER_DEFAULT_LOCALE);
  return deviceBoundError(l);
}

const expired = (r: LinkRow, now: Date) => new Date(r.expires_at).getTime() <= now.getTime();
const gone = () => new AppError(410, 'link_expired', 'This connection request has expired or was already used. Start again from the app.');

/** Pre-auth read through the allow-listed definer lookup (locks the row for this transaction). */
async function load(q: Queryable, id: string): Promise<LinkRow | null> {
  if (!UUID.test(id)) return null;
  return one<LinkRow>(q, 'SELECT * FROM rd_link_request($1)', [id]);
}

/**
 * The request as the signed-in person may see it: only with the nonce from `approve_url`, and
 * never once another organization approved it (OK-101a, OK-109a AC2): 404 otherwise.
 */
async function loadFor(deps: Pick<Deps, 'config'>, q: Queryable, actor: UserActor, id: string, nonce: string | undefined): Promise<LinkRow> {
  const r = await load(q, id);
  if (!r || !nonceOk(deps, r.id, nonce) || (r.organization_id && r.organization_id !== actor.organizationId)) throw errors.notFound('Connection request');
  return r;
}

async function setStatus(q: Queryable, id: string, from: LinkRow['status'], to: LinkRow['status'], org: string | null, user: string | null, by: string | null, at: Date): Promise<boolean> {
  const r = await one<{ ok: boolean }>(q, 'SELECT rd_link_request_set($1, $2, $3, $4, $5, $6, $7) AS ok', [id, from, to, org, user, by, at.toISOString()]);
  return r?.ok === true;
}

export async function createLinkRequest(deps: Deps, q: Queryable, input: z.infer<typeof linkRequestCreate>, ip?: string): Promise<LinkRequestCreated> {
  const now = await dbNow(deps, q);
  const secret = randomToken(32);
  const code = userCode();
  const expires = new Date(now.getTime() + LINK_TTL_MIN * 60_000).toISOString();
  const row = await one<{ id: string }>(q, 'SELECT rd_link_request_create($1, $2, $3, $4, $5, $6, $7, $8) AS id', [
    sha256Hex(secret),
    code,
    input.device_name,
    input.os,
    input.install_fingerprint ? fingerprintHmac(deps, input.install_fingerprint) : null,
    networkPrefix(ip),
    expires,
    now.toISOString(),
  ]);
  const id = row!.id;
  // ADR-0019: only Openkin's app sends an install fingerprint, so a request with one is approved on Openkin's web app.
  // ponytail: inferred from the fingerprint; an explicit product field when Track's app sends one too.
  const url = new URL('/connect', input.install_fingerprint ? deps.config.openkinWebUrl : deps.config.webUrl);
  url.searchParams.set('request', id);
  url.searchParams.set('n', linkNonce(deps, id));
  return { request_id: id, user_code: code, poll_secret: secret, approve_url: url.toString(), expires_at: expires, interval_seconds: LINK_POLL_SECONDS };
}

async function isFamily(q: Queryable, orgId: string): Promise<boolean> {
  return (await one<{ kind: string }>(q, 'SELECT kind FROM organizations WHERE id = $1', [orgId]))?.kind === 'family';
}

export async function viewLinkRequest(deps: Deps, q: Queryable, actor: UserActor, id: string, nonce: string | undefined, ip?: string): Promise<LinkRequestView> {
  const r = await loadFor(deps, q, actor, id, nonce);
  const status: LinkRequestStatus = r.status === 'pending' && expired(r, await dbNow(deps, q)) ? 'expired' : r.status;
  const children = (await isFamily(q, actor.organizationId))
    ? await many<{ id: string; display_name: string }>(
        q,
        `SELECT id, display_name FROM users WHERE organization_id = $1 AND org_role = 'child' AND status = 'active' ORDER BY display_name`,
        [actor.organizationId],
      )
    : [];
  const mine = networkPrefix(ip);
  return {
    request_id: r.id,
    device_name: r.device_name,
    os: r.os,
    user_code: r.user_code,
    status,
    expires_at: new Date(r.expires_at).toISOString(),
    children,
    network_matches: Boolean(mine && r.network_prefix && mine === r.network_prefix),
    statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION,
  };
}

/**
 * The signed-in person confirms the request for themselves (never for someone else), except a
 * parent in a family, who confirms it for one of their children and attests that the computer
 * is used by that child, who is under 18 (FR-78). Consent is checked by the route ([VPC]).
 */
export async function approveLinkRequest(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  id: string,
  body: z.infer<typeof linkApprove>,
  requestId?: string,
  acceptLanguage?: string,
  ip?: string,
): Promise<{ status: 'approved' }> {
  const r = await loadFor(deps, q, actor, id, body.nonce);
  const now = await dbNow(deps, q);
  if (r.status !== 'pending' || expired(r, now)) throw gone();
  const family = await isFamily(q, actor.organizationId);
  let target = actor.userId;
  if (family) {
    if (!body.child_id) throw new AppError(422, 'child_required', 'Choose which child this computer belongs to.');
    if (actor.orgRole !== 'org_admin' && actor.orgRole !== 'super_admin') throw errors.forbidden();
    const a = body.attestation;
    if (!a || a.confirmed !== true || a.statement_version !== DEVICE_ATTESTATION_STATEMENT_VERSION) {
      throw new AppError(422, 'attestation_required', 'Confirm that this computer is used by your child, who is under 18.', { message_key: 'error.attestation_required' });
    }
    const child = await one(q, `SELECT 1 FROM users WHERE id = $1 AND organization_id = $2 AND org_role = 'child' AND status = 'active'`, [
      body.child_id,
      actor.organizationId,
    ]);
    if (!child) throw errors.notFound('Child');
    // S5 (§5.2), enforced here too (CR2b-9): from another network, the parent must confirm the
    // computer is in front of them, whatever the page did. Nothing is written without it.
    const mine = networkPrefix(ip);
    if (!(mine && r.network_prefix && mine === r.network_prefix) && body.nearby !== true) {
      throw new AppError(422, 'presence_required', 'Confirm that this computer is in front of you.');
    }
    // CR2c-6: every family child's request names its computer, so none skips one device one
    // child, the cross-family move rule (CCc-3) or the 90-day tombstone (FR-4). The contract
    // requires it now; an older request without one can't be approved for a child.
    if (!r.install_fingerprint_hmac) {
      throw new AppError(422, 'fingerprint_required', 'Update Clearkin on this computer, then connect it again.', { message_key: 'error.device_key_required' });
    }
    target = body.child_id;
    // One computer, one child (OK-110a AC1): this computer is already active for another child
    // of this family, or approved for one and not enrolled yet (CR1b-1), under the computer's
    // lock so two approvals at once can't both pass. The same child is a reinstall, folded at
    // enrolment (AC2), which checks again. Another family's computer is OK-110b (below).
    if (r.install_fingerprint_hmac) {
      await lockComputer(q, r.install_fingerprint_hmac);
      const pending = await one(
        q,
        `SELECT 1 FROM device_link_requests l WHERE l.organization_id = $1 AND l.install_fingerprint_hmac = $2 AND l.user_id <> $3 AND l.id <> $4
           AND ((l.status = 'approved' AND l.expires_at > $5)
             OR (l.status = 'used' AND EXISTS (SELECT 1 FROM enrollment_codes e WHERE e.link_request_id = l.id AND e.used_at IS NULL AND e.expires_at > $5)))
         LIMIT 1`,
        [actor.organizationId, r.install_fingerprint_hmac, target, r.id, now.toISOString()],
      );
      if (pending || (await activeForAnotherChild(q, actor.organizationId, r.install_fingerprint_hmac, target))) throw await deviceBound(q, actor, acceptLanguage);
    }
  } else if (body.child_id) {
    throw new AppError(422, 'not_family', 'Only a family connects a computer for a child.');
  }
  await assertCanConnect(q, target, target === actor.userId);
  if (!(await setStatus(q, r.id, 'pending', 'approved', actor.organizationId, target, actor.userId, now))) throw gone();
  if (family) {
    await q.query(
      `INSERT INTO device_attestations (organization_id, device_link_request_id, child_id, parent_id, statement_version, attested_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [actor.organizationId, r.id, target, actor.userId, DEVICE_ATTESTATION_STATEMENT_VERSION, now.toISOString()],
    );
    // OK-110b AC2: a removed teen's computer holds the new child in the category tier. CCc-3:
    // nothing of another family is touched or read here (the move waits for the enrolment).
    await holdIfTombstoned(q, actor, { id: r.id }, target, now);
  }
  await audit(q, {
    organizationId: actor.organizationId,
    actor,
    action: 'device.link_approved',
    targetType: 'user',
    targetId: target,
    targetUserId: target,
    requestId,
    // OK-140 finding: no device name in a family's audit row (it outlived the child's erasure for a
    // year); a Track approval keeps it, as before.
    metadata: { ...(family ? {} : { device_name: r.device_name }), os: r.os, ...(family ? { for_child: true, statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION } : {}) },
  });
  if (family) {
    // The other parents hear that a device was connected (R2-8): a generic security notice that
    // refers to the request, never the child's name or the device's (OK-107, S2-12).
    const others = await many<{ id: string }>(
      q,
      `SELECT id FROM users WHERE organization_id = $1 AND org_role IN ('org_admin', 'super_admin') AND status = 'active' AND id <> $2`,
      [actor.organizationId, actor.userId],
    );
    await notify(q, actor.organizationId, others.map((o) => o.id), {
      kind: 'device.link_approved',
      category: 'security',
      title: 'device.link_approved',
      body: 'device.link_approved',
      emailTemplate: 'account_security',
      ref: { type: 'device_link_request', id: r.id },
    });
  }
  return { status: 'approved' };
}

export async function denyLinkRequest(deps: Deps, q: Queryable, actor: UserActor, id: string, nonce: string): Promise<{ status: 'denied' }> {
  const r = await loadFor(deps, q, actor, id, nonce);
  const now = await dbNow(deps, q);
  if (r.status !== 'pending' || expired(r, now)) throw gone();
  if (!(await setStatus(q, r.id, 'pending', 'denied', actor.organizationId, null, null, now))) throw gone();
  return { status: 'denied' };
}

/** The app's poll. Once approved it hands out one enrollment code, once. */
export async function collectLinkToken(deps: Deps, q: Queryable, id: string, pollSecret: string): Promise<LinkTokenResponse> {
  const r = await load(q, id);
  if (!r || r.secret_hash !== sha256Hex(pollSecret)) throw errors.notFound('Connection request');
  if (r.status === 'denied') throw new AppError(403, 'link_denied', 'The connection was refused in the browser.');
  const now = await dbNow(deps, q);
  if (r.status === 'used' || expired(r, now)) throw gone();
  if (r.status === 'pending') return { status: 'pending' };
  if (!(await setStatus(q, r.id, 'approved', 'used', r.organization_id, null, null, now))) throw gone();
  // A public write (OK-155): the poll secret proved the request, whose approval names the
  // organization; the code goes to the approver's org, for the approver or the child they chose.
  await enterScope(q, r.organization_id!);
  const { code } = await issueEnrollmentCode(deps, q, r.organization_id!, r.user_id!, r.approved_by ?? r.user_id!, { linkRequestId: r.id });
  return { status: 'approved', enrollment_code: code };
}
