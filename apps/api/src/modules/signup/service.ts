import { randomBytes } from 'node:crypto';
import { TERMS_VERSION, type OrgKind } from '@rd/contracts';
import type { Deps } from '../../context';
import { one, type Queryable } from '../../db/pool';
import { hashPassword, randomToken, sha256Hex } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { createOrganization } from '../platform/routes';
import { createSession } from '../auth/service';

/**
 * Self-serve signup (commercial model §2): a 14-day Pro trial that exists only after the
 * email address is verified. Responses never reveal whether an email is registered.
 */

const TOKEN_TTL_MS = 24 * 3600_000;

export async function requestSignup(
  deps: Deps,
  q: Queryable,
  input: { org_name?: string | undefined; display_name?: string | undefined; email: string; password: string; accept_terms: true; kind?: OrgKind },
): Promise<{ to: string; subject: string; text: string }> {
  // One API serves both products (ADR-0019): the product's own signup page says which.
  const kind: OrgKind = input.kind ?? 'business';
  const family = kind === 'family';
  const webUrl = family ? deps.config.openkinWebUrl : deps.config.webUrl;
  const existing = (await one<{ e: boolean }>(q, 'SELECT rd_email_exists($1) AS e', [input.email]))!.e;
  if (existing) {
    return {
      to: input.email,
      subject: family ? 'You already have an Openkin account' : 'You already have a RoundDigital Track account',
      text: `Someone (hopefully you) tried to create a new organization with this email address.\n\nYou already have an account — sign in at ${webUrl}/login.\nIf this wasn't you, you can ignore this email.`,
    };
  }
  const token = randomToken(32);
  await q.query(
    `INSERT INTO signup_requests (email, display_name, org_name, password_hash, token_hash, expires_at, created_at, terms_version, kind)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      input.email,
      // Empty until the confirmation step supplies them.
      input.display_name ?? '',
      input.org_name ?? '',
      await hashPassword(input.password),
      sha256Hex(token),
      new Date(deps.now().getTime() + TOKEN_TTL_MS).toISOString(),
      deps.now().toISOString(),
      TERMS_VERSION,
      kind,
    ],
  );
  if (input.kind === 'family') {
    return {
      to: input.email,
      subject: 'Confirm your RoundDigital Family account',
      text: `Welcome to RoundDigital Family.\n\nConfirm your email address to set up ${input.org_name}:\n${deps.config.webUrl}/signup/verify?token=${token}\n\nThe link expires in 24 hours. If you didn't sign up, ignore this email.`,
    };
  }
  return {
    to: input.email,
    subject: family ? 'Confirm your Openkin account' : 'Confirm your RoundDigital Track account',
    // CR2-5: a family's email never carries the family's name (the address is not a user yet, so no guard can see it).
    text: family
      ? `Welcome to Openkin.\n\nConfirm your email address to set up your family:\n${webUrl}/signup/verify?token=${token}\n\nThe link expires in 24 hours. If you didn't sign up, ignore this email.`
      : `Welcome to RoundDigital Track.\n\nConfirm your email address to start a 14-day Pro trial${input.org_name ? ` for ${input.org_name}` : ''}:\n${webUrl}/signup/verify?token=${token}\n\nThe link expires in 24 hours. If you didn't sign up, ignore this email.`,
  };
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'org'}-${randomBytes(3).toString('hex')}`;
}

/** Verifies the token once and creates the organization (Pro trial) with its first admin. */
export async function completeSignup(
  deps: Deps,
  q: Queryable,
  token: string,
  names: { org_name?: string | undefined; display_name?: string | undefined } = {},
): Promise<{ userId: string; organizationId: string }> {
  // Public write path (OK-155, ADR-0014): the named definer write function consumes the request
  // and returns the new organization's id; everything below runs in that organization's scope.
  const req = await one<{
    organization_id: string;
    request_id: string;
    email: string;
    display_name: string;
    org_name: string;
    password_hash: string;
    terms_version: string | null;
    kind: OrgKind;
  }>(q, 'SELECT * FROM rd_signup_create_org($1, $2)', [sha256Hex(token), deps.now().toISOString()]);
  if (!req) throw new AppError(400, 'signup_link_invalid', 'This link is invalid, expired or already used. Sign up again to get a new one.');
  // Track asks for the names at confirmation (the shorter signup form); a family gave them up front.
  // Thrown inside the caller's transaction, so the link is not used up and can be retried.
  const orgName = names.org_name || req.org_name;
  const displayName = names.display_name || req.display_name;
  if (!orgName || !displayName) throw new AppError(400, 'signup_details_required', 'Add your name and your organization’s name to finish.');
  const taken = (await one<{ e: boolean }>(q, 'SELECT rd_email_exists($1) AS e', [req.email]))!.e;
  if (taken) throw new AppError(400, 'signup_link_invalid', 'An account with this email already exists. Sign in instead.');

  const created = await createOrganization(
    deps,
    q,
    { name: orgName, slug: slugify(orgName), region: 'ca-central-1', admin_email: req.email, admin_name: displayName, seats: 0 },
    { kind: 'system' },
    // The person signing up usually tracks their own time too; that's one of the two free seats.
    // A parent never does: in a family, only children's devices are tracked.
    { adminPasswordHash: req.password_hash, adminTracking: req.kind !== 'family', kind: req.kind, id: req.organization_id },
  );
  await q.query('UPDATE signup_requests SET organization_id = $2 WHERE id = $1', [req.request_id, created.organization_id]);
  // The terms and DPA accepted when signing up, recorded against the organization.
  await q.query('UPDATE organizations SET terms_version = $2, terms_accepted_at = $3, terms_accepted_by = $4 WHERE id = $1', [
    created.organization_id,
    req.terms_version ?? TERMS_VERSION,
    deps.now().toISOString(),
    created.admin_user_id,
  ]);
  return { userId: created.admin_user_id, organizationId: created.organization_id };
}

/**
 * Starts a signed-in session for the new admin (no MFA yet; they're prompted to enroll). The
 * password was just set and the address proven, so it is a fresh authentication (CR2v-7).
 */
export async function startSession(deps: Deps, q: Queryable, userId: string, organizationId: string): Promise<string> {
  return createSession(deps, q, userId, organizationId, !deps.config.mfaRequiredForAdmins);
}
