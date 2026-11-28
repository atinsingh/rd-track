import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KEEP_LIST } from '../src/db/family-table-lint';
import { CHILD_ERASURE_TABLES, DEVICE_ERASURE_TABLES, ERASURE_EXEMPT, unregisteredErasureTables } from '../src/modules/family/erasure';
import { connectChildDevice, deviceInject, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-144a (FR-14, FR-8, NFR-3, NFR-9; ADR-0008, ADR-0013; recheck RC-4, RC-7): removing a child
 * is the family erasure branch. The audit row first; the devices get a signed `ended` before
 * their credentials are revoked (arch §6.6, `endFamilyDevices`); every family table's rows for
 * the child are deleted in one transaction except the keep-list (OK-161); an `erasure_ledger`
 * row with a certificate id; a tombstone for a teen's computer. Two families throughout.
 */
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let ana: Client;
let bea: Client;
let owner: pg.Client;
let mayaDev: EnrolledDevice;
let samDev: EnrolledDevice;
let boDev: EnrolledDevice;
const MAYA = () => a.children[0]!.id;
const SAM = () => a.children[1]!.id;
const BO = () => b.children[0]!.id;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, {
    name: 'Alpha',
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' },
      { name: 'Sam', birthYear: 2011, birthMonth: 2, jurisdiction: 'CA' },
    ],
  });
  b = await makeFamily(env.deps, { name: 'Beta', consent: 'verified', children: [{ name: 'Bo', birthYear: 2015, birthMonth: 1 }] });
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  bea = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
  mayaDev = await connectChildDevice(env, a, MAYA(), { name: 'Maya laptop', fingerprint: 'a'.repeat(64) });
  samDev = await connectChildDevice(env, a, SAM(), { name: 'Sam laptop', fingerprint: 'b'.repeat(64) });
  boDev = await enrollDevice(env.deps, { id: BO() });
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
  for (const [orgId, child, dev] of [
    [a.orgId, MAYA(), mayaDev.id],
    [a.orgId, SAM(), samDev.id],
    [b.orgId, BO(), boDev.id],
  ] as const)
    await seed(orgId, child, dev);
});
afterAll(async () => {
  await owner.end();
  await env.close();
});

/** One row (at least) for the child in every table of the erasure registry, and keep-list rows. */
async function seed(orgId: string, child: string, dev: string) {
  const q = (sql: string, args: unknown[] = []) => env.sys.query(sql, [orgId, child, dev, ...args]);
  await q(`INSERT INTO screen_time_days (organization_id, child_id, device_id, local_date, minutes) VALUES ($1, $2, $3, '2026-10-25', 90)`);
  await q(`INSERT INTO usage_category_days (organization_id, child_id, device_id, local_date, category, minutes) VALUES ($1, $2, $3, '2026-10-25', 'games', 40)`);
  await q(`INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES ($1, $2, $3, '2026-10-25', 'site', '*', 2)`);
  if (child !== SAM()) {
    // Detail rows: under-13 only (the teen guard refuses them for Sam).
    await q(`INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, '2026-10-25', 'com.mojang.minecraft', 'Minecraft', 'games', 40)`);
    await q(`INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, minutes, visits) VALUES ($1, $2, $3, '2026-10-25', 'coolmath.example', 'games', 10, 3)`);
    await q(`INSERT INTO video_views (organization_id, child_id, device_id, local_date, title, category, minutes, started_at) VALUES ($1, $2, $3, '2026-10-25', 'Redstone door', 'video', 14, now())`);
  }
  await q(`INSERT INTO daily_bonuses (organization_id, child_id, local_date, minutes, source, updated_at) VALUES ($1, $2, '2026-10-25', 15, 'request', now()) RETURNING $3::uuid`);
  await q(`INSERT INTO rule_grants (organization_id, child_id, kind, target) VALUES ($1, $2, 'domain', 'khanacademy.org') RETURNING $3::uuid`);
  await q(`INSERT INTO time_requests (organization_id, child_id, device_id, kind, minutes, note, local_date, created_at, expires_at) VALUES ($1, $2, $3, 'more_time', 15, 'please', '2026-10-25', now(), now() + interval '1 hour')`);
  await q(`INSERT INTO family_alerts (organization_id, child_id, device_id, kind, tier_at_write, dedupe_key) VALUES ($1, $2, $3, 'extension_off', 'detail', $4)`, [`k-${child}`]);
  await q(`INSERT INTO rules_limit_history (organization_id, child_id, revision, app_limits, daily_budget) VALUES ($1, $2, 1, '[]', '{}') RETURNING $3::uuid`);
  await q(`INSERT INTO view_log (organization_id, child_id, surface, first_at) VALUES ($1, $2, 'day', now()) RETURNING $3::uuid`);
  // A withdrawn downgrade (an open one would hold an under-13 in the category tier, OK-142a).
  await q(`INSERT INTO pending_profile_changes (organization_id, child_id, changes, requested_at, cancelled_at) VALUES ($1, $2, '{"birth_year": 2014}', now(), now()) RETURNING $3::uuid`);
  await q(`INSERT INTO family_rules (organization_id, child_user_id, document) VALUES ($1, $2, '{"allow_requests": false}') RETURNING $3::uuid`);
  await q(`INSERT INTO policy_receipts (organization_id, device_id, revision) SELECT $1, $3, 7 WHERE $2::uuid IS NOT NULL`);
  await q(`INSERT INTO device_removal_events (organization_id, device_id, kind, at) SELECT $1, $3, 'uninstall', now() WHERE $2::uuid IS NOT NULL`);
  await q(`INSERT INTO device_removal_approvals (organization_id, device_id, approved_at, expires_at, via) SELECT $1, $3, now(), now() + interval '5 minutes', 'app' WHERE $2::uuid IS NOT NULL`);
  await q(`INSERT INTO device_rate_buckets (organization_id, device_id, bucket, tokens, updated_at) SELECT $1, $3, 'erasure_probe', 1, now() WHERE $2::uuid IS NOT NULL`);
  await q(`INSERT INTO device_leases (organization_id, device_id, name, holder, held_until) SELECT $1, $3, 'erasure_probe', gen_random_uuid(), now() WHERE $2::uuid IS NOT NULL`);
  // Keep-list: an acknowledgement (a device attestation exists from the real link flow for A).
  await q(`INSERT INTO child_acknowledgements (organization_id, child_id, device_id, kind, version, acknowledged_at) VALUES ($1, $2, $3, 'downgrade', '2026-10', now())`);
  // A parent's notification about the child's request (references only).
  await q(
    `INSERT INTO notifications (organization_id, user_id, kind, category, title, body, link, email_template, ref_type, ref_id)
     SELECT $1, (SELECT id FROM users WHERE organization_id = $1 AND org_role = 'org_admin' LIMIT 1), 'request', 'approvals', 'notify.family.new_request.title', 'notify.family.new_request.body', '/family/children/' || $2::text, 'new_request', 'child', $2::uuid
     WHERE $3::uuid IS NOT NULL`,
  );
}

const count = async (table: string, col: string, id: string) => (await env.sys.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${col} = $1`, [id])).rows[0].n as number;
async function childCounts(child: string, dev: string) {
  const out: Record<string, number> = {};
  for (const [t, col] of Object.entries(CHILD_ERASURE_TABLES)) out[t] = await count(t, col, child);
  for (const t of DEVICE_ERASURE_TABLES) out[t] = await count(t, 'device_id', dev);
  out.notifications = await count('notifications', 'ref_id', child);
  return out;
}
const keepCounts = async (orgId: string) =>
  Promise.all(KEEP_LIST.map(async (t) => (await env.sys.query(`SELECT count(*)::int AS n FROM ${t} WHERE organization_id = $1`, [orgId])).rows[0].n as number));
const device = (dev: EnrolledDevice, method: 'GET' | 'POST', url: string, payload?: unknown) => deviceInject(env, dev, { method, url, payload });

describe('OK-144a AC5: the erasure registry', () => {
  it('every table with a child_id is erased or kept; every device table is erased, kept or a pre-E1 Track table', async () => {
    expect(await unregisteredErasureTables(owner)).toEqual([]);
    // Nothing is both erased and kept.
    for (const t of KEEP_LIST) {
      expect(Object.keys(CHILD_ERASURE_TABLES)).not.toContain(t);
      expect(DEVICE_ERASURE_TABLES).not.toContain(t);
    }
    expect(Object.keys(ERASURE_EXEMPT)).toEqual(['data_access_log', 'consent_records']);
  });

  it('CI fails when a new table with a child_id is in neither list', async () => {
    await owner.query(`CREATE TABLE erasure_probe (id uuid PRIMARY KEY, organization_id uuid NOT NULL, child_id uuid NOT NULL)`);
    try {
      expect(await unregisteredErasureTables(owner)).toEqual(['erasure_probe: a table with child_id is in neither the erasure list nor the keep-list']);
    } finally {
      await owner.query('DROP TABLE erasure_probe');
    }
  });
});

describe('OK-144a AC7: the name must match', () => {
  it('422 `confirmation_mismatch` for another name, 400 without one, and nothing changes', async () => {
    const before = await childCounts(MAYA(), mayaDev.id);
    const wrong = await ana.req('DELETE', `/v1/family/children/${MAYA()}`, { confirm_name: 'Mia' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.code).toBe('confirmation_mismatch');
    expect((await ana.req('DELETE', `/v1/family/children/${MAYA()}`, { confirm_name: 'maya' })).status).toBe(422);
    expect((await ana.req('DELETE', `/v1/family/children/${MAYA()}`)).status).toBe(400);
    expect((await ana.req('DELETE', `/v1/family/children/${MAYA()}`, {})).status).toBe(400);
    expect(await childCounts(MAYA(), mayaDev.id)).toEqual(before);
    expect((await ana.get(`/v1/family/children/${MAYA()}`)).status).toBe(200);
    expect((await device(mayaDev, 'GET', '/v1/device/requests')).statusCode).toBe(200);
  });

  it('family B cannot remove family A’s child, even with the right name (404, nothing changes)', async () => {
    const before = await childCounts(MAYA(), mayaDev.id);
    const r = await bea.req('DELETE', `/v1/family/children/${MAYA()}`, { confirm_name: 'Maya' });
    expect(r.status).toBe(404);
    expect(await childCounts(MAYA(), mayaDev.id)).toEqual(before);
    expect((await ana.get(`/v1/family/children/${MAYA()}`)).status).toBe(200);
  });
});

describe('OK-144a AC1, AC2: removing Maya', () => {
  let ledgerBefore = 0;
  let keepBefore: number[] = [];
  let boBefore: Record<string, number> = {};
  beforeAll(async () => {
    ledgerBefore = (await owner.query(`SELECT count(*)::int AS n FROM erasure_ledger`)).rows[0].n;
    keepBefore = await keepCounts(a.orgId);
    boBefore = await childCounts(BO(), boDev.id);
    for (const v of Object.values(await childCounts(MAYA(), mayaDev.id))) expect(v).toBeGreaterThan(0);
  });

  it('204; the audit row is written before the erasure, with the actor and the child id only', async () => {
    const r = await ana.req('DELETE', `/v1/family/children/${MAYA()}`, { confirm_name: 'Maya' });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    expect(r.body).toBeNull();
    const rows = (
      await env.sys.query(`SELECT id, action, actor_id, target_user_id, metadata FROM audit_logs WHERE organization_id = $1 AND target_user_id = $2 ORDER BY id`, [a.orgId, MAYA()])
    ).rows;
    const removed = rows.find((x: { action: string }) => x.action === 'child.removed');
    expect(removed).toMatchObject({ actor_id: a.parents[0]!.id, target_user_id: MAYA() });
    // Only what the audit service adds to every row (the actor's role): no name, no data.
    expect(Object.keys(removed.metadata ?? {})).toEqual(['actor_role']);
    const erased = rows.find((x: { action: string }) => x.action === 'user.erased');
    expect(Number(removed.id)).toBeLessThan(Number(erased.id));
    // What the removal wrote names nothing (the link-approval row from before holds the device name).
    const removal = rows.filter((x: { id: number }) => Number(x.id) >= Number(removed.id));
    expect(removal.map((x: { action: string }) => x.action)).toEqual(expect.arrayContaining(['child.removed', 'user.deactivate', 'user.erased']));
    expect(JSON.stringify(removal)).not.toMatch(/Maya|coolmath|Redstone|Minecraft/);
  });

  it('every family table’s rows for Maya are gone, her devices’ rows too, and family B’s are untouched', async () => {
    const after = await childCounts(MAYA(), mayaDev.id);
    expect(Object.entries(after).filter(([, n]) => n > 0)).toEqual([]);
    expect(await childCounts(BO(), boDev.id)).toEqual(boBefore);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM child_profiles WHERE user_id = $1`, [MAYA()])).rows[0].n).toBe(0);
    const u = (await env.sys.query(`SELECT display_name, email, status, erased_at IS NOT NULL AS erased FROM users WHERE id = $1`, [MAYA()])).rows[0];
    expect(u).toEqual({ display_name: 'Erased person', email: `erased-${MAYA()}@erased.invalid`, status: 'deactivated', erased: true });
    // The device row stays (it still fetches its signed `ended`), named nothing.
    expect((await env.sys.query(`SELECT name, credential_status, lifecycle_state FROM devices WHERE id = $1`, [mayaDev.id])).rows[0]).toEqual({
      name: 'Erased device',
      credential_status: 'revoked',
      lifecycle_state: 'ended',
    });
    expect((await ana.get('/v1/family/children')).body.items.map((c: { id: string }) => c.id)).toEqual([SAM()]);
  });

  it('AC2: the keep-list stays — Maya’s device attestation and acknowledgement, the family’s consent records', async () => {
    expect(await keepCounts(a.orgId)).toEqual(keepBefore);
    expect(await count('child_acknowledgements', 'child_id', MAYA())).toBe(1);
    expect(await count('device_attestations', 'child_id', MAYA())).toBe(1);
  });

  it('an erasure_ledger row with a certificate id; the API role cannot read the ledger', async () => {
    const rows = (await owner.query(`SELECT subject_type, subject_id, organization_id, certificate_id, erased_at FROM erasure_ledger WHERE subject_id = $1`, [MAYA()])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ subject_type: 'child', organization_id: a.orgId });
    expect(rows[0].certificate_id).toMatch(/^cert_[0-9a-f-]{36}$/);
    expect((await owner.query(`SELECT count(*)::int AS n FROM erasure_ledger`)).rows[0].n).toBe(ledgerBefore + 1);
    await expect(env.deps.pool.query('SELECT 1 FROM erasure_ledger')).rejects.toThrow(/permission denied/);
    // Maya was under 13: no tombstone for her computer.
    const hmac = (await env.sys.query(`SELECT install_fingerprint_hmac AS h FROM devices WHERE id = $1`, [mayaDev.id])).rows[0].h;
    expect((await owner.query(`SELECT count(*)::int AS n FROM child_tombstones WHERE install_fingerprint_hmac = $1`, [hmac])).rows[0].n).toBe(0);
  });

  it('removing her again is a 404', async () => {
    expect((await ana.req('DELETE', `/v1/family/children/${MAYA()}`, { confirm_name: 'Maya' })).status).toBe(404);
  });
});

describe('OK-144a AC3, AC4: the device lifecycle after the removal (arch §6.6, OK-111 table)', () => {
  it('only family-rules and lifecycle-ack succeed; family-rules carries the signed `ended`', async () => {
    const rules = await device(mayaDev, 'GET', '/v1/device/family-rules');
    expect(rules.statusCode).toBe(200);
    const signed = JSON.parse(Buffer.from(JSON.parse(rules.body).payload_b64, 'base64').toString('utf8'));
    expect(signed.lifecycle).toEqual({ state: 'ended', reason: 'child_removed' });
    expect(signed).not.toHaveProperty('rules');
    for (const [method, url, payload] of [
      ['GET', '/v1/device/sync?revision=0', undefined],
      ['GET', '/v1/device/requests', undefined],
      ['POST', '/v1/device/heartbeat', { schema: 'heartbeat.v1', client_version: '0.4.0' }],
      ['POST', '/v1/device/requests', { schema: 'device-request.v1', kind: 'more_time', minutes: 15 }],
      ['POST', '/v1/device/events', { events: [{ kind: 'uninstall', at: env.clock.iso() }] }],
    ] as const) {
      const r = await device(mayaDev, method, url, payload);
      expect(r.statusCode, url).toBe(401);
      expect(JSON.parse(r.body).error.code, url).toBe('device_revoked');
    }
  });

  it('an ack of another state is refused (409) and changes nothing', async () => {
    const r = await device(mayaDev, 'POST', '/v1/device/lifecycle-ack', { schema: 'lifecycle-ack.v1', state: 'released' });
    expect(r.statusCode).toBe(409);
    expect(JSON.parse(r.body).error.code).toBe('lifecycle_state_mismatch');
    expect((await device(mayaDev, 'GET', '/v1/device/family-rules')).statusCode).toBe(200);
    expect((await device(mayaDev, 'POST', '/v1/device/lifecycle-ack', { schema: 'lifecycle-ack.v1', state: 'ended', extra: 1 })).statusCode).toBe(400);
  });

  it('after the ack every call, family-rules included, is 401 `device_revoked`', async () => {
    const r = await device(mayaDev, 'POST', '/v1/device/lifecycle-ack', { schema: 'lifecycle-ack.v1', state: 'ended', revision: 3 });
    expect(r.statusCode, r.body).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ acknowledged: true, state: 'ended' });
    for (const [method, url] of [
      ['GET', '/v1/device/family-rules'],
      ['POST', '/v1/device/lifecycle-ack'],
    ] as const) {
      const again = await device(mayaDev, method, url, method === 'POST' ? { schema: 'lifecycle-ack.v1', state: 'ended' } : undefined);
      expect(again.statusCode, url).toBe(401);
      expect(JSON.parse(again.body).error.code, url).toBe('device_revoked');
    }
    const acked = (await env.sys.query(`SELECT action FROM audit_logs WHERE organization_id = $1 AND target_id = $2 AND action = 'device.lifecycle_acked'`, [a.orgId, mayaDev.id])).rows;
    expect(acked).toHaveLength(1);
  });

  it('an active device has nothing to acknowledge (409), and stays active', async () => {
    const r = await device(boDev, 'POST', '/v1/device/lifecycle-ack', { schema: 'lifecycle-ack.v1', state: 'ended' });
    expect(r.statusCode).toBe(409);
    expect((await env.sys.query(`SELECT credential_status, lifecycle_state FROM devices WHERE id = $1`, [boDev.id])).rows[0]).toEqual({ credential_status: 'active', lifecycle_state: 'active' });
  });
});

describe('OK-144a AC3, AC6: removing a teen, and no ack (frozen clock)', () => {
  it('a child_tombstones row with the computer’s fingerprint HMAC; 401 seven days after the removal without an ack', async () => {
    const t0 = env.clock.t;
    expect((await ana.req('DELETE', `/v1/family/children/${SAM()}`, { confirm_name: 'Sam' })).status).toBe(204);
    const hmac = (await env.sys.query(`SELECT install_fingerprint_hmac AS h FROM devices WHERE id = $1`, [samDev.id])).rows[0].h;
    expect(hmac).toMatch(/^[0-9a-f]{64}$/);
    const tomb = (await owner.query(`SELECT tier, deleted_at FROM child_tombstones WHERE install_fingerprint_hmac = $1`, [hmac])).rows;
    expect(tomb).toEqual([{ tier: 'category', deleted_at: new Date(t0).toISOString() }]);
    // Never a name or an id of the child in the tombstone.
    expect(JSON.stringify((await owner.query(`SELECT * FROM child_tombstones WHERE install_fingerprint_hmac = $1`, [hmac])).rows)).not.toContain(SAM());

    env.clock.t = t0 + 7 * 86_400_000 - 60_000;
    expect((await device(samDev, 'GET', '/v1/device/family-rules')).statusCode).toBe(200);
    env.clock.t = t0 + 7 * 86_400_000 + 60_000;
    const late = await device(samDev, 'GET', '/v1/device/family-rules');
    expect(late.statusCode).toBe(401);
    expect(JSON.parse(late.body).error.code).toBe('device_revoked');
  });
});
