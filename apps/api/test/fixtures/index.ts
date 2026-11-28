import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';
import { DEVICE_ATTESTATION_STATEMENT_VERSION, DEVICE_SIGNATURE_HEADER, deviceSignatureBase, deviceSignatureHeader } from '@rd/contracts';
import type { Deps } from '../../src/context';
import { withTx } from '../../src/db/pool';
import { withScope, withSystemScope } from '../../src/db/tenant-scope';
import { childEmail } from '../../src/email/sender';
import { hashPassword, randomToken, sha256Hex } from '../../src/lib/crypto';
import { enrolFamilyDevice } from '../../src/modules/family/removal';
import { linkNonce } from '../../src/modules/devices/links';
import { createOrganization } from '../../src/modules/platform/routes';

/**
 * Test-only fixture factory (OK-101a AC6): families and enrolled devices made directly in
 * the database, without signup or the link flow. Every later integration test uses these.
 * Both refuse to run in production.
 */

export interface ChildSpec {
  name: string;
  birthYear: number;
  birthMonth: number;
  /** ISO 3166-1/-2 code, e.g. `CA`, `CA-QC`. */
  jurisdiction?: string;
  timezone?: string;
  locale?: 'en-CA' | 'fr-CA' | 'en-US' | null;
}

export interface FamilySpec {
  /** Organisation name; usually the family's surname, so it counts as child data. */
  name?: string;
  /** Parent display names; the first is the account holder. Default: one parent. */
  parents?: string[];
  children?: ChildSpec[];
  /** A consent record for the family (OK-108). */
  consent?: 'verified' | 'pending' | 'rejected' | 'revoked' | null;
  timezone?: string;
}

export interface FamilyFixture {
  orgId: string;
  name: string;
  parents: { id: string; email: string; displayName: string; password: string }[];
  children: { id: string; displayName: string; jurisdiction: string; birthYear: number; birthMonth: number }[];
}

export const FIXTURE_PASSWORD = 'fixture-password-123';

function assertNotProduction(what: string) {
  if (process.env.NODE_ENV === 'production') throw new Error(`${what} is a test fixture and refuses to run in production`);
}

export async function makeFamily(deps: Pick<Deps, 'pool' | 'now' | 'config' | 'store' | 'email'>, spec: FamilySpec = {}): Promise<FamilyFixture> {
  assertNotProduction('makeFamily');
  const name = spec.name ?? 'The Fixture family';
  const tag = randomUUID().slice(0, 8);
  const parents = spec.parents ?? ['Parent'];
  const tz = spec.timezone ?? 'America/Toronto';
  const hash = await hashPassword(FIXTURE_PASSWORD);
  return withSystemScope('test.fixture', () =>
    withTx(deps.pool, async (tx) => {
      const first = `${parents[0]!.toLowerCase().replace(/[^a-z]+/g, '')}-${tag}@family.test`;
      const created = await createOrganization(
        deps as Deps,
        tx,
        { name, slug: `fam-${tag}`, region: 'ca-central-1', admin_email: first, admin_name: parents[0]!, seats: 0 },
        { kind: 'system' },
        { adminPasswordHash: hash, adminTracking: false, kind: 'family' },
      );
      const orgId = created.organization_id;
      await tx.query('UPDATE users SET timezone = $2 WHERE id = $1', [created.admin_user_id, tz]);
      const out: FamilyFixture = { orgId, name, parents: [{ id: created.admin_user_id, email: first, displayName: parents[0]!, password: FIXTURE_PASSWORD }], children: [] };
      for (const p of parents.slice(1)) {
        const email = `${p.toLowerCase().replace(/[^a-z]+/g, '')}-${tag}@family.test`;
        const u = await tx.query<{ id: string }>(
          `INSERT INTO users (organization_id, email, display_name, password_hash, org_role, tracking_enabled, timezone)
           VALUES ($1, $2, $3, $4, 'org_admin', false, $5) RETURNING id`,
          [orgId, email, p, hash, tz],
        );
        out.parents.push({ id: u.rows[0]!.id, email, displayName: p, password: FIXTURE_PASSWORD });
      }
      for (const c of spec.children ?? []) {
        const id = randomUUID();
        const jurisdiction = c.jurisdiction ?? 'CA';
        await tx.query(
          `INSERT INTO users (id, organization_id, email, display_name, org_role, tracking_enabled, timezone, locale)
           VALUES ($1, $2, $3, $4, 'child', false, $5, $6)`,
          [id, orgId, childEmail(id), c.name, c.timezone ?? tz, c.locale ?? null],
        );
        await insertChildProfile(tx, { id, orgId, jurisdiction, birthYear: c.birthYear, birthMonth: c.birthMonth, timezone: c.timezone ?? tz, locale: c.locale ?? null });
        out.children.push({ id, displayName: c.name, jurisdiction, birthYear: c.birthYear, birthMonth: c.birthMonth });
      }
      if (spec.consent) {
        await tx.query(
          `INSERT INTO family_consent_records (organization_id, parent_id, method, status, verified_at, created_at, updated_at)
           VALUES ($1, $2, 'seeded', $3, CASE WHEN $3 = 'verified' THEN $4::timestamptz END, $4, $4)`,
          [orgId, created.admin_user_id, spec.consent, deps.now().toISOString()],
        );
      }
      return out;
    }),
  );
}

/** Kept in one place so the child-profile schema (OK-104) changes only here. */
async function insertChildProfile(
  tx: { query(text: string, values?: unknown[]): Promise<unknown> },
  c: { id: string; orgId: string; jurisdiction: string; birthYear: number; birthMonth: number; timezone: string; locale: string | null },
) {
  // clock_timestamp(): the children keep the order of the spec, as the API lists them (CR1b-9).
  await tx.query(`INSERT INTO child_profiles (user_id, organization_id, birth_year, birth_month, jurisdiction, created_at) VALUES ($1, $2, $3, $4, $5, clock_timestamp())`, [
    c.id,
    c.orgId,
    c.birthYear,
    c.birthMonth,
    c.jurisdiction,
  ]);
}

/** The signing keys a test device pins (OK-111 replaces this with the enrollment response). */
export interface TestKeySet {
  keys: { key_id: string; public_key: string; status: 'current' | 'next' }[];
}

export interface EnrolledDevice {
  id: string;
  credential: string;
  childId: string;
  orgId: string;
  /** The device's own key pair (OK-111 stores the public half on the device row). */
  deviceKey: { publicKey: KeyObject; privateKey: KeyObject };
  keySet: TestKeySet;
  /** The 32-byte removal secret (OK-163a), as the enrolment response returns it, once. */
  removalSecret: Buffer;
}

/**
 * An active device with a credential for `child`, made without the link flow (OK-101a AC6). It
 * holds a device key like every family device (CR2b-3), so its calls are signed
 * (`signedHeaders`).
 */
export async function enrollDevice(
  deps: Pick<Deps, 'pool' | 'now' | 'config'>,
  child: { id: string; orgId?: string },
  keySet: TestKeySet = { keys: [] },
  opts: { name?: string; os?: 'windows' | 'macos' | 'linux' } = {},
): Promise<EnrolledDevice> {
  assertNotProduction('enrollDevice');
  const credential = randomToken(32);
  const deviceKey = generateKeyPairSync('ed25519');
  const id = await withSystemScope('test.fixture', async () => {
    const r = await deps.pool.query<{ id: string; organization_id: string }>(
      `INSERT INTO devices (organization_id, user_id, name, os, os_version, agent_version, credential_hash, credential_status, enrolled_at, last_seen_at, device_public_key)
       SELECT organization_id, id, $2, $3, '15.6', '0.2.0', $4, 'active', $5, $5, $6 FROM users WHERE id = $1 AND org_role = 'child'
       RETURNING id, organization_id`,
      [child.id, opts.name ?? 'Test laptop', opts.os ?? 'macos', sha256Hex(credential), deps.now().toISOString(), devicePublicKeyB64(deviceKey.publicKey)],
    );
    if (!r.rows[0]) throw new Error('enrollDevice: no such child');
    return r.rows[0];
  });
  // As the enrolment route does (CC-3): the configured default, its audit row, the first secret.
  const removalSecret = await withScope(id.organization_id, () =>
    withTx(deps.pool, (tx) => enrolFamilyDevice(deps, tx, { id: id.id, organizationId: id.organization_id, userId: child.id })),
  );
  return { id: id.id, credential, childId: child.id, orgId: id.organization_id, deviceKey, keySet, removalSecret };
}

let usageSeq = 0;
/** The next `usage.v1` sequence number (counsel F4): strictly increasing across the test run. */
export function nextSeq(): number {
  return ++usageSeq;
}

/** A family device's `POST /v1/devices/enroll` body (OK-111): the code and a fresh device key. */
export async function enrollBody(code: string, opts: { name?: string; os?: string } = {}): Promise<Record<string, unknown>> {
  const key = generateKeyPairSync('ed25519');
  return { code, device_name: opts.name ?? 'Test laptop', os: opts.os ?? 'macos', os_version: '15.6', agent_version: '0.3.0', device_public_key: devicePublicKeyB64(key.publicKey) };
}

interface AppEnv {
  app: import('fastify').FastifyInstance;
}

/** A fresh computer's install fingerprint (CR2c-6: every link request carries one). */
export function newFingerprint(): string {
  return randomBytes(32).toString('hex');
}

/** What the real link flow produced, step by step (OK-109a; the agent side is OK-157). */
export interface LinkedRequest {
  requestId: string;
  pollSecret: string;
  userCode: string;
  approveUrl: string;
  enrollmentCode?: string;
}

/**
 * Connects a computer for `childId` through the real API flow: the app opens a link request,
 * a parent of `fam` signs in and approves it for the child, the app collects the enrollment
 * code. `stopBefore` leaves the flow at that step.
 */
export async function linkChild(
  env: AppEnv,
  fam: FamilyFixture,
  childId: string,
  opts: { stopBefore?: 'approve' | 'token'; name?: string; os?: string; parent?: number; fingerprint?: string; remoteAddress?: string } = {},
): Promise<LinkedRequest> {
  const inject = async (method: 'GET' | 'POST', url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const r = await env.app.inject({ method, url, payload: payload as object | undefined, headers, ...(opts.remoteAddress ? { remoteAddress: opts.remoteAddress } : {}) });
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  };
  // CR2c-6: every link request names its computer; without one given, a fresh computer.
  const open = await inject('POST', '/v1/devices/link-requests', { device_name: opts.name ?? 'Test laptop', os: opts.os ?? 'macos', install_fingerprint: opts.fingerprint ?? newFingerprint() });
  if (open.status !== 201) throw new Error(`link request: ${open.status} ${JSON.stringify(open.body)}`);
  const out: LinkedRequest = { requestId: open.body.request_id, pollSecret: open.body.poll_secret, userCode: open.body.user_code, approveUrl: open.body.approve_url };
  if (opts.stopBefore === 'approve') return out;
  const parent = fam.parents[opts.parent ?? 0]!;
  const login = await env.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: parent.email, password: parent.password } });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const nonce = new URL(out.approveUrl).searchParams.get('n')!;
  const approved = await inject(
    'POST',
    `/v1/devices/link-requests/${out.requestId}/approve`,
    { child_id: childId, nonce, attestation: { confirmed: true, statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION } },
    { cookie, 'x-rd-csrf': '1' },
  );
  if (approved.status !== 200) throw new Error(`approve: ${approved.status} ${JSON.stringify(approved.body)}`);
  if (opts.stopBefore === 'token') return out;
  const tok = await inject('POST', `/v1/devices/link-requests/${out.requestId}/token`, { poll_secret: out.pollSecret });
  if (tok.status !== 200) throw new Error(`token: ${tok.status} ${JSON.stringify(tok.body)}`);
  out.enrollmentCode = tok.body.enrollment_code;
  return out;
}

/**
 * The approve body for link request `requestId` (OK-109a): the nonce `approve_url` carries and,
 * for a family, the child and the parent's attestation.
 */
export function approveBody(deps: Pick<Deps, 'config'>, requestId: string, childId?: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    nonce: linkNonce(deps, requestId),
    ...(childId ? { child_id: childId, attestation: { confirmed: true, statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION } } : {}),
    ...extra,
  };
}

/** A device public key as the enrol call carries it: raw Ed25519, base64 (OK-111). */
export function devicePublicKeyB64(key: KeyObject): string {
  const der = key.export({ format: 'der', type: 'spki' });
  return Buffer.from(der.subarray(der.length - 32)).toString('base64');
}

/**
 * The headers of a signed device call (OK-111 AC2): the credential and `x-ok-sig` over method,
 * path, body hash and time. `opts` breaks one part, for the refusal tests.
 */
export function signedHeaders(
  env: { clock: { t: number } },
  dev: Pick<EnrolledDevice, 'credential' | 'deviceKey'>,
  method: string,
  url: string,
  body?: unknown,
  opts: { omit?: boolean; key?: KeyObject; skewS?: number; path?: string; method?: string; raw?: string } = {},
): Record<string, string> {
  const headers: Record<string, string> = { authorization: `Device ${dev.credential}` };
  if (opts.omit) return headers;
  if (opts.raw) return { ...headers, [DEVICE_SIGNATURE_HEADER]: opts.raw };
  const t = Math.floor(env.clock.t / 1000) + (opts.skewS ?? 0);
  const raw = body === undefined ? '' : JSON.stringify(body);
  const base = deviceSignatureBase(opts.method ?? method, opts.path ?? url, createHash('sha256').update(raw).digest('hex'), t);
  const sig = sign(null, Buffer.from(base), opts.key ?? dev.deviceKey.privateKey).toString('base64');
  return { ...headers, [DEVICE_SIGNATURE_HEADER]: deviceSignatureHeader(t, sig) };
}

/**
 * `app.inject` as a family device makes the call: signed with its key (OK-111 AC2), which every
 * family device must have (CR2b-3). `payload` is sent as JSON, the bytes that were signed.
 */
export function deviceInject(
  env: AppEnv & { clock: { t: number } },
  dev: Pick<EnrolledDevice, 'credential' | 'deviceKey'>,
  opts: { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; url: string; payload?: unknown; headers?: Record<string, string> },
) {
  const raw = opts.payload === undefined ? undefined : JSON.stringify(opts.payload);
  return env.app.inject({
    method: opts.method,
    url: opts.url,
    ...(raw === undefined ? {} : { payload: raw }),
    headers: { ...(raw === undefined ? {} : { 'content-type': 'application/json' }), ...signedHeaders(env, dev, opts.method, opts.url, opts.payload), ...opts.headers },
  });
}

/**
 * A child's device enrolled through the real flow (OK-109a link, OK-111 enrol): the same shape
 * as `enrollDevice`, with the key set the enrolment returned. Its calls must be signed
 * (`signedHeaders`).
 */
export async function connectChildDevice(
  env: AppEnv & { clock: { t: number } },
  fam: FamilyFixture,
  childId: string,
  /** `remoteAddress`: the app's address, for a test that links more computers than the per-address limit allows a minute. */
  opts: { name?: string; os?: 'windows' | 'macos' | 'linux'; fingerprint?: string; remoteAddress?: string } = {},
): Promise<EnrolledDevice> {
  const link = await linkChild(env, fam, childId, opts);
  const deviceKey = generateKeyPairSync('ed25519');
  const res = await env.app.inject({
    method: 'POST',
    url: '/v1/devices/enroll',
    ...(opts.remoteAddress ? { remoteAddress: opts.remoteAddress } : {}),
    payload: { code: link.enrollmentCode, os: opts.os ?? 'macos', os_version: '15.6', device_public_key: devicePublicKeyB64(deviceKey.publicKey), device_name: opts.name ?? 'Test laptop', agent_version: '0.3.0' },
  });
  if (res.statusCode !== 201) throw new Error(`enrol: ${res.statusCode} ${res.body}`);
  const b = JSON.parse(res.body);
  return {
    id: b.device_id,
    credential: b.device_credential,
    childId,
    orgId: b.organization_id,
    deviceKey,
    keySet: { keys: b.signing_keys },
    removalSecret: Buffer.from(b.removal_secret.secret_b64, 'base64'),
  };
}
