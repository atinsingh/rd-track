import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { KEEP_LIST, lintFamilyTables } from '../src/db/family-table-lint';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { connectChildDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, testEnv, type TestEnv } from './helpers';

/**
 * OK-161 (RC-7; FR-14, FR-78, FR-79, NFR-3, NFR-17, LQ-7, ADR-0013; architecture §3.3, §4.3):
 * the keep-list — consent records, guardian and device attestations, children's
 * acknowledgements — survives a child's erasure. FORCE RLS and organization_id like every family
 * table, but no foreign key to child_profiles or devices (a cascade would delete the legal
 * record); the same-organization rule is a BEFORE INSERT trigger raising `cross_org_reference`.
 */
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let mayaDevice: EnrolledDevice;
let boDevice: EnrolledDevice;
let owner: pg.Client;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, {
    name: 'The Alpha family',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      { name: 'Leo', birthYear: 2017, birthMonth: 3 },
    ],
  });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 1 }] });
  // Through the real link flow: the parent's device attestation is written at approval (OK-109a).
  mayaDevice = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Maya laptop' });
  boDevice = await connectChildDevice(env, b, b.children[0]!.id, { name: 'Bo laptop' });
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
  await env.close();
});
afterEach(async () => {
  await owner.query('DROP TABLE IF EXISTS lint_probe CASCADE');
});

/** As the API: rd_app, in family A's scope. */
const asA = <T>(sql: string, args: unknown[]) => withScope(a.orgId, () => withTx(env.deps.pool, (tx) => tx.query(sql, args))) as Promise<T>;
const count = async (table: string, orgId: string) => (await env.sys.query(`SELECT count(*)::int AS n FROM ${table} WHERE organization_id = $1`, [orgId])).rows[0].n as number;
const MAYA = () => a.children[0]!.id;
const ANA = () => a.parents[0]!.id;

const ack = (orgId: string, childId: string, deviceId: string | null) => [
  `INSERT INTO child_acknowledgements (organization_id, child_id, device_id, kind, version, acknowledged_at) VALUES ($1, $2, $3, 'downgrade', '2026-10', now())`,
  [orgId, childId, deviceId],
] as [string, unknown[]];
const guardian = (orgId: string, userId: string) => [
  `INSERT INTO guardian_attestations (organization_id, user_id, statement_version, context, attested_at) VALUES ($1, $2, 'guardian-v1', 'add_child', now())`,
  [orgId, userId],
] as [string, unknown[]];

describe('OK-161 AC1 the keep-list in the migration lint', () => {
  it('names the four tables, each exists, and the migrated schema passes', async () => {
    expect([...KEEP_LIST].sort()).toEqual(['child_acknowledgements', 'family_consent_records', 'device_attestations', 'guardian_attestations']);
    const t = await owner.query(`SELECT relname FROM pg_class WHERE relkind = 'r' AND relname = ANY($1) ORDER BY 1`, [[...KEEP_LIST]]);
    expect(t.rows.map((r) => r.relname)).toEqual([...KEEP_LIST].sort());
    expect(await lintFamilyTables(owner)).toEqual([]);
  });

  it('fails a keep-list table with any FK to child_profiles or devices (cascading or not), or any cascade', async () => {
    await owner.query(`
      CREATE TABLE lint_probe (id uuid PRIMARY KEY, organization_id uuid NOT NULL, child_id uuid NOT NULL, device_id uuid,
        parent_id uuid REFERENCES users (id) ON DELETE CASCADE,
        FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE RESTRICT,
        FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE SET NULL (device_id));
      ALTER TABLE lint_probe ENABLE ROW LEVEL SECURITY; ALTER TABLE lint_probe FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON lint_probe USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));`);
    expect(await lintFamilyTables(owner, { keepList: [...KEEP_LIST, 'lint_probe'] })).toEqual([
      'lint_probe: a keep-list table must have no foreign key to child_profiles',
      'lint_probe: a keep-list table must have no foreign key to devices',
      'lint_probe: a keep-list table must have no ON DELETE CASCADE foreign key',
    ]);
  });

  it('fails a keep-list table without organization_id NOT NULL, FORCE RLS or the tenant policy', async () => {
    await owner.query(`CREATE TABLE lint_probe (id uuid PRIMARY KEY, organization_id uuid, child_id uuid NOT NULL); ALTER TABLE lint_probe ENABLE ROW LEVEL SECURITY;`);
    expect(await lintFamilyTables(owner, { keepList: [...KEEP_LIST, 'lint_probe'] })).toEqual([
      'lint_probe: organization_id must be NOT NULL',
      'lint_probe: FORCE ROW LEVEL SECURITY is missing',
      'lint_probe: the tenant_isolation policy using rd_org_visible(organization_id) is missing',
    ]);
  });

  it('fails when a keep-list table is missing from the schema', async () => {
    expect(await lintFamilyTables(owner, { keepList: [...KEEP_LIST, 'lint_probe'] })).toEqual(['lint_probe: a keep-list table is missing']);
  });

  it('the API can never delete a keep-list row', async () => {
    for (const t of KEEP_LIST) {
      const g = await owner.query(`SELECT grantee FROM information_schema.role_table_grants WHERE table_name = $1 AND privilege_type = 'DELETE' AND grantee IN ('rd_app', 'rd_platform')`, [t]);
      expect(g.rows, t).toEqual([]);
    }
  });

  it('CR2b-8: the API can’t rewrite an attestation or an acknowledgement; it may only fill a device attestation’s device_id', async () => {
    for (const t of ['device_attestations', 'guardian_attestations', 'child_acknowledgements']) {
      const g = await owner.query(`SELECT grantee FROM information_schema.role_table_grants WHERE table_name = $1 AND privilege_type = 'UPDATE' AND grantee IN ('rd_app', 'rd_platform')`, [t]);
      expect(g.rows, t).toEqual([]);
    }
    await expect(asA(`UPDATE device_attestations SET child_id = $1`, [a.children[1]!.id])).rejects.toMatchObject({ code: '42501' });
    await expect(asA(`UPDATE device_attestations SET attested_at = now() - interval '1 year'`, [])).rejects.toMatchObject({ code: '42501' });
    // Enrolment's own write (the attestation names its device) still works: a column grant.
    await asA(`UPDATE device_attestations SET device_id = device_id WHERE child_id = $1`, [MAYA()]);
  });
});

describe('OK-161 AC2 the same-organization trigger', () => {
  it('refuses another family’s child, device or parent with cross_org_reference, and stores nothing', async () => {
    const before = await Promise.all(KEEP_LIST.map((t) => count(t, a.orgId)));
    const refused: [string, unknown[]][] = [
      ack(a.orgId, b.children[0]!.id, null),
      ack(a.orgId, MAYA(), boDevice.id),
      guardian(a.orgId, b.parents[0]!.id),
      [`INSERT INTO family_consent_records (organization_id, parent_id, method, status) VALUES ($1, $2, 'seeded', 'pending')`, [a.orgId, b.parents[0]!.id]],
      [
        `INSERT INTO device_attestations (organization_id, device_link_request_id, device_id, child_id, parent_id, statement_version, attested_at)
         VALUES ($1, gen_random_uuid(), $2, $3, $4, 'device-v1', now())`,
        [a.orgId, boDevice.id, MAYA(), ANA()],
      ],
    ];
    for (const [sql, args] of refused) {
      // As the API in family A's scope, and as the system role that sees every family.
      await expect(asA(sql, [...args]), sql).rejects.toThrow(/cross_org_reference/);
      await expect(env.sys.query(sql, [...args]), sql).rejects.toThrow(/cross_org_reference/);
    }
    expect(await Promise.all(KEEP_LIST.map((t) => count(t, a.orgId)))).toEqual(before);
  });

  it('refuses a device of the family that belongs to another child, and a child id that is a parent', async () => {
    await expect(asA(...ack(a.orgId, a.children[1]!.id, mayaDevice.id))).rejects.toThrow(/cross_org_reference/);
    await expect(asA(...ack(a.orgId, ANA(), null))).rejects.toThrow(/cross_org_reference/);
    await expect(asA(...guardian(a.orgId, MAYA()))).rejects.toThrow(/cross_org_reference/);
  });

  it('accepts the family’s own child, device and parent', async () => {
    const n0 = await count('child_acknowledgements', a.orgId);
    await asA(...ack(a.orgId, MAYA(), mayaDevice.id));
    await asA(...ack(a.orgId, MAYA(), null));
    await asA(...guardian(a.orgId, ANA()));
    expect(await count('child_acknowledgements', a.orgId)).toBe(n0 + 2);
  });
});

describe('OK-161 AC3 erasing a child never cascades into the keep-list', () => {
  it('deleting Maya’s profile and devices (rd_system) leaves her attestations, acknowledgements and the family’s consent records', async () => {
    await asA(...ack(a.orgId, MAYA(), mayaDevice.id));
    await asA(...guardian(a.orgId, ANA()));
    const mine = async () => ({
      device_attestations: (await env.sys.query(`SELECT count(*)::int AS n FROM device_attestations WHERE child_id = $1`, [MAYA()])).rows[0].n,
      child_acknowledgements: (await env.sys.query(`SELECT count(*)::int AS n FROM child_acknowledgements WHERE child_id = $1`, [MAYA()])).rows[0].n,
      family_consent_records: await count('family_consent_records', a.orgId),
      guardian_attestations: await count('guardian_attestations', a.orgId),
    });
    const before = await mine();
    expect(before.device_attestations).toBeGreaterThan(0);
    expect(before.child_acknowledgements).toBeGreaterThan(0);
    expect(before.family_consent_records).toBeGreaterThan(0);
    await env.sys.query(`DELETE FROM devices WHERE user_id = $1`, [MAYA()]);
    await env.sys.query(`DELETE FROM child_profiles WHERE user_id = $1`, [MAYA()]);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM child_profiles WHERE user_id = $1`, [MAYA()])).rows[0].n).toBe(0);
    expect(await mine()).toEqual(before);
  });
});

describe('OK-161 AC4 keep-list rows hold no name, birth date, device name or free text', () => {
  it('the lint refuses a keep-list column that could hold one', async () => {
    await owner.query(`
      CREATE TABLE lint_probe (id uuid PRIMARY KEY, organization_id uuid NOT NULL, child_id uuid NOT NULL,
        child_name text CHECK (length(child_name) < 60), birth_month int, device_name text, comment varchar(200), version text);
      ALTER TABLE lint_probe ENABLE ROW LEVEL SECURITY; ALTER TABLE lint_probe FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON lint_probe USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));`);
    expect(await lintFamilyTables(owner, { keepList: [...KEEP_LIST, 'lint_probe'] })).toEqual([
      'lint_probe: a keep-list column may not hold a name, birth date, device name or free text (birth_month)',
      'lint_probe: a keep-list column may not hold a name, birth date, device name or free text (child_name)',
      'lint_probe: a keep-list column may not hold a name, birth date, device name or free text (comment)',
      'lint_probe: a keep-list column may not hold a name, birth date, device name or free text (device_name)',
      'lint_probe: a keep-list text column must be constrained to a fixed form by a CHECK (version)',
    ]);
  });

  it('every text column of the four tables is constrained (ids, versions, codes and times only)', async () => {
    const cols = await owner.query(
      `SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1) ORDER BY 1, 2`,
      [[...KEEP_LIST]],
    );
    expect(cols.rows.length).toBeGreaterThan(20);
    for (const c of cols.rows) expect(c.column_name, c.table_name).not.toMatch(/name|birth|note|comment|message|content|title|email|url|domain|target|description|body|label/);
    expect(await lintFamilyTables(owner)).toEqual([]);
  });
});

describe('OK-161 AC5 retention', () => {
  it.todo('keep-list rows are deleted at account closure + 3 years, not at child erasure (the family retention job is OK-148)');
});
