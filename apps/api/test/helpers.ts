import { generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { buildApp } from '../src/app';
import { loadConfig, type Config } from '../src/config';
import type { Deps } from '../src/context';
import { createPool, withTx } from '../src/db/pool';
import { withSystemScope } from '../src/db/tenant-scope';
import { migrate } from '../src/db/migrate';
import { drainJobs } from '../src/jobs/runner';
import { hashPassword } from '../src/lib/crypto';
import { createOrganization } from '../src/modules/platform/routes';
import { MemoryObjectStore } from '../src/storage/object-store';
import { MemoryEmailSender } from '../src/email/sender';
import { guardFamilyEmail } from '../src/email/family-guard';
import { devicePublicKeyB64, signedHeaders } from './fixtures';

/** A fresh device key pair and its public half as the enrol call carries it (OK-111). */
export function newDeviceKey() {
  const deviceKey = generateKeyPairSync('ed25519');
  return { deviceKey, device_public_key: devicePublicKeyB64(deviceKey.publicKey) };
}

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://rd:rd@localhost:5432/rd_track_test';
/**
 * Three database roles, none SUPERUSER or BYPASSRLS (ADR-0014): the API connects as `rd_app`,
 * platform work as `rd_platform`, and the worker as `rd_system`, the only role for which the
 * system scope '*' matches rows. Superusers would bypass RLS, so tests never use one for the app.
 */
export const DB_ROLES = ['rd_app', 'rd_platform', 'rd_system'] as const;
function roleUrl(role: string): string {
  const u = new URL(TEST_DB);
  u.username = role;
  u.password = role;
  return u.toString();
}
export const TEST_APP_DB = roleUrl('rd_app');
export const TEST_PLATFORM_DB = roleUrl('rd_platform');
export const TEST_SYSTEM_DB = roleUrl('rd_system');
export const PASSWORD = 'correct-horse-battery';

/** A controllable clock: tests move time forward explicitly. */
export class TestClock {
  constructor(public t = new Date('2026-10-26T13:00:00Z').getTime()) {}
  now = () => new Date(this.t);
  advance(ms: number) {
    this.t += ms;
  }
  iso(offsetMs = 0) {
    return new Date(this.t + offsetMs).toISOString();
  }
}

export async function resetDatabase() {
  const c = new pg.Client({ connectionString: TEST_DB });
  await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  for (const role of DB_ROLES) {
    await c.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
          CREATE ROLE ${role} LOGIN PASSWORD '${role}' NOSUPERUSER NOBYPASSRLS;
        ELSE
          ALTER ROLE ${role} LOGIN PASSWORD '${role}' NOSUPERUSER NOBYPASSRLS;
        END IF;
      END $$;`);
  }
  // Grants are made by the migrations themselves (031), so tests see production's grants.
  await migrate(TEST_DB, () => undefined);
  await c.end();
}

export interface TestEnv {
  app: FastifyInstance;
  deps: Deps;
  /** Test setup and assertions that look across families: runs in the system scope. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sys: { query<R extends pg.QueryResultRow = any>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>> };
  store: MemoryObjectStore;
  email: MemoryEmailSender;
  clock: TestClock;
  /**
   * The worker's dependencies, as in production (`worker.ts`: every connection is `rd_system`),
   * for a system job that only the worker may run (CR2c-5: `profile.apply_pending` executes the
   * worker-only definer `rd_apply_pending_change`).
   */
  worker: Deps;
  close(): Promise<void>;
  drain(): Promise<number>;
}

export async function testEnv(overrides: Partial<Config> = {}): Promise<TestEnv> {
  await resetDatabase();
  const clock = new TestClock();
  const store = new MemoryObjectStore();
  // Usage uploads, asks and request reads are not limited here (the suites make many per frozen
  // minute); heartbeat.test.ts and device-limits.test.ts run the production limits.
  const config = loadConfig({
    databaseUrl: TEST_DB,
    mfaRequiredForAdmins: false,
    authRateLimitPerMinute: 10_000,
    deviceRateLimits: { heartbeatPerMinute: 2, stateChangeHeartbeatsPerMinute: 10, usagePerMinute: 10_000, requestsPerMinute: 10_000, requestReadsPerMinute: 10_000 },
    ...overrides,
  });
  const email = new MemoryEmailSender();
  // The API's pool: rd_app for every request, plus the rd_system connection that only
  // withSystemScope can reach (registered reasons, never inside a family request).
  const pool = createPool({ app: TEST_APP_DB, system: TEST_SYSTEM_DB });
  // The operator realm's pool, as in production (CR2-7).
  const platformPool = createPool({ app: TEST_PLATFORM_DB, system: TEST_SYSTEM_DB });
  // As in production: every email to a family member must be a familyEmail() (OK-159).
  // `env.email` records what was actually delivered.
  // The database's clock (CC-1) follows the test clock, as a real database's does a correct API
  // clock; a test moves `deps.now` to skew the API, or sets `dbNow` undefined for the real one.
  const deps: Deps = { pool, platformPool, config, store, email: guardFamilyEmail(email, pool), now: clock.now, dbNow: async () => clock.now() };
  const app = await buildApp(deps, { logger: Boolean(process.env.DEBUG_API) });
  const workerPool = createPool({ app: TEST_SYSTEM_DB, system: TEST_SYSTEM_DB });
  return {
    app,
    deps,
    worker: { ...deps, pool: workerPool },
    sys: { query: (text: string, values?: unknown[]) => withSystemScope('test.fixture', () => deps.pool.query(text, values)) },
    store,
    email,
    clock,
    drain: () => drainJobs(deps),
    async close() {
      await app.close();
      await deps.pool.end();
      await platformPool.end();
      await workerPool.end();
    },
  };
}

/** Cookie-authenticated client for one user. */
export class Client {
  constructor(
    private readonly app: FastifyInstance,
    public cookie: string,
  ) {}
  async req(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown) {
    const res = await this.app.inject({
      method,
      url,
      payload: body as object | undefined,
      headers: { cookie: this.cookie, ...(method === 'GET' ? {} : { 'x-rd-csrf': '1' }) },
    });
    return { status: res.statusCode, body: res.body ? (JSON.parse(res.body) as any) : null };
  }
  get(url: string) {
    return this.req('GET', url);
  }
  post(url: string, body: unknown = {}) {
    return this.req('POST', url, body);
  }
  put(url: string, body: unknown) {
    return this.req('PUT', url, body);
  }
}

export async function login(app: FastifyInstance, email: string, password = PASSWORD): Promise<Client> {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`login failed for ${email}: ${res.statusCode} ${res.body}`);
  const setCookie = res.headers['set-cookie'];
  const raw = Array.isArray(setCookie) ? setCookie[0]! : setCookie!;
  return new Client(app, raw.split(';')[0]!);
}

export interface Org {
  id: string;
  admin: Client;
  adminId: string;
  users: Record<string, { id: string; client: Client }>;
  teamId: string;
  projectId: string;
}

/**
 * An organization on `plan` with an admin, a team manager and two employees in one team,
 * and one project. Names are prefixed so two orgs can coexist.
 */
export async function makeOrg(env: TestEnv, prefix: string, plan: 'free' | 'standard' | 'pro' = 'pro', seats = 10): Promise<Org> {
  const { app, deps } = env;
  const created = await withSystemScope('test.fixture', () => withTx(deps.pool, (tx) => createOrganization(
    deps,
    tx,
    {
      name: `${prefix} Inc`,
      slug: `${prefix}-${randomUUID().slice(0, 6)}`,
      region: 'ca-central-1',
      admin_email: `admin@${prefix}.test`,
      admin_name: `${prefix} Admin`,
      plan,
      seats,
    },
    { kind: 'system' },
  )));
  const hash = await hashPassword(PASSWORD);
  await withSystemScope('test.fixture', () => deps.pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [created.admin_user_id, hash]));
  const admin = await login(app, `admin@${prefix}.test`);

  const users: Org['users'] = {};
  const people: [string, boolean][] = plan === 'free' ? [['manager', true], ['emp', true]] : [['manager', true], ['emp', true], ['emp2', true]];
  for (const [name, tracking] of people) {
    const r = await admin.post('/v1/admin/users', {
      email: `${name}@${prefix}.test`,
      display_name: `${prefix} ${name}`,
      password: PASSWORD,
      tracking_enabled: tracking,
    });
    if (r.status !== 201) throw new Error(`create user: ${r.status} ${JSON.stringify(r.body)}`);
    users[name] = { id: r.body.user.id, client: await login(app, `${name}@${prefix}.test`) };
  }
  const team = await admin.post('/v1/admin/teams', { name: `${prefix} Team` });
  await admin.post(`/v1/admin/teams/${team.body.id}/members`, { user_id: users.manager!.id, role: 'manager' });
  for (const name of Object.keys(users)) {
    if (name !== 'manager') await admin.post(`/v1/admin/teams/${team.body.id}/members`, { user_id: users[name]!.id, role: 'member' });
  }
  const project = await admin.post('/v1/admin/projects', { name: `${prefix} Project` });
  return { id: created.organization_id, admin, adminId: created.admin_user_id, users, teamId: team.body.id, projectId: project.body.id };
}

export interface Device {
  id: string;
  credential: string;
  userId: string;
  orgId: string;
  seq: number;
  publicKeyB64: string;
  /** A family device enrolled with a key (OK-111): `deviceReq` signs its calls. */
  deviceKey?: { publicKey: KeyObject; privateKey: KeyObject };
}

/**
 * Enrolls a computer for `userKey`. By default the person then accepts the monitoring agreement,
 * as the app asks before tracking; `{ consent: false }` leaves it unanswered.
 */
export async function enrollDevice(env: TestEnv, org: Org, userKey: string, opts: { consent?: boolean } = {}): Promise<Device> {
  const code = await org.admin.post('/v1/admin/enrollment-codes', { user_id: org.users[userKey]!.id });
  if (code.status !== 201) throw new Error(`enrollment code: ${code.status} ${JSON.stringify(code.body)}`);
  const res = await env.app.inject({
    method: 'POST',
    url: '/v1/devices/enroll',
    payload: { enrollment_code: code.body.code, device_name: 'Test laptop', os: 'macos', os_version: '15.6', agent_version: '0.1.0' },
  });
  if (res.statusCode !== 201) throw new Error(`enroll: ${res.statusCode} ${res.body}`);
  const b = JSON.parse(res.body);
  const d: Device = { id: b.device_id, credential: b.device_credential, userId: b.user_id, orgId: b.organization_id, seq: 0, publicKeyB64: b.policy_signing_key.public_key_b64 };
  if (opts.consent !== false) await answerConsent(env, d, 'accepted');
  return d;
}

/** The person answers the agreement currently shown on `d`. */
export async function answerConsent(env: TestEnv, d: Device, decision: 'accepted' | 'declined') {
  const shown = await deviceReq(env, d, 'GET', '/v1/device/consent');
  if (shown.status !== 200) throw new Error(`consent: ${shown.status} ${JSON.stringify(shown.body)}`);
  const r = await deviceReq(env, d, 'POST', '/v1/device/consent', { version: shown.body.version, text_sha256: shown.body.text_sha256, decision });
  if (r.status !== 200) throw new Error(`consent answer: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

export async function deviceReq(env: TestEnv, d: Device, method: 'GET' | 'POST', url: string, body?: unknown) {
  const headers = d.deviceKey ? signedHeaders(env, { credential: d.credential, deviceKey: d.deviceKey }, method, url, body) : { authorization: `Device ${d.credential}` };
  const res = await env.app.inject({ method, url, ...(body === undefined ? {} : { payload: JSON.stringify(body) }), headers: { 'content-type': 'application/json', ...headers } });
  return { status: res.statusCode, body: res.body ? (JSON.parse(res.body) as any) : null };
}

export function event(d: Device, sessionId: string, type: string, payload: object, occurredAt: string) {
  return {
    event_id: randomUUID(),
    organization_id: d.orgId,
    device_id: d.id,
    session_id: sessionId,
    policy_version: 0,
    event_type: type,
    occurred_at: occurredAt,
    sequence: d.seq++,
    payload,
  };
}

export function bucket(d: Device, sessionId: string, minuteIso: string, active = 45, idle = 15) {
  const occurred = new Date(new Date(minuteIso).getTime() + 60_000).toISOString();
  return event(d, sessionId, 'activity_bucket.v1', {
    bucket_start: minuteIso,
    active_seconds: active,
    idle_seconds: idle,
    keyboard_count: 100,
    mouse_count: 40,
    data_quality: 'ok',
  }, occurred);
}

export async function sendBatch(env: TestEnv, d: Device, events: object[], sentAt = env.clock.iso()) {
  return deviceReq(env, d, 'POST', '/v1/ingestion/event-batches', { batch_id: randomUUID(), sent_at: sentAt, events });
}

/** Minute-aligned ISO timestamps starting at `startIso`. */
export function minutes(startIso: string, n: number): string[] {
  const t0 = new Date(startIso).getTime();
  return Array.from({ length: n }, (_, i) => new Date(t0 + i * 60_000).toISOString());
}
