import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GLOBAL_TABLES, KEEP_LIST, LEGACY_TABLES, lintFamilyTables } from '../src/db/family-table-lint';
import { makeFamily, type FamilyFixture } from './fixtures';
import { TEST_DB, testEnv, type TestEnv } from './helpers';

/**
 * OK-103: CI refuses a family table without tenant isolation. The lint reads the migrated
 * schema (information_schema, pg_policies, pg_constraint), not the SQL text.
 */
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let owner: pg.Client;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, { name: 'Alpha', children: [{ name: 'Ada', birthYear: 2015, birthMonth: 3 }] });
  b = await makeFamily(env.deps, { name: 'Beta', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 1 }] });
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

const lint = (opts?: Parameters<typeof lintFamilyTables>[1]) => lintFamilyTables(owner, opts);

describe('OK-103 family-table migration lint', () => {
  it('passes on the migrated schema', async () => {
    expect(await lint()).toEqual([]);
  });

  it('AC1/AC4: fails a table with a child_id and no tenant isolation, naming the table and each missing item', async () => {
    await owner.query(`CREATE TABLE lint_probe (id uuid PRIMARY KEY, organization_id uuid, child_id uuid NOT NULL, minutes int)`);
    const problems = await lint();
    expect(problems).toEqual(
      expect.arrayContaining([
        'lint_probe: organization_id must be NOT NULL',
        'lint_probe: ENABLE ROW LEVEL SECURITY is missing',
        'lint_probe: FORCE ROW LEVEL SECURITY is missing',
        'lint_probe: the tenant_isolation policy using rd_org_visible(organization_id) is missing',
        'lint_probe: the composite FK (organization_id, child_id) → child_profiles(organization_id, user_id) ON DELETE CASCADE is missing',
      ]),
    );
  });

  it('AC1: passes the same table once it has every item, and checks the device FK where there is a device_id', async () => {
    await owner.query(`
      CREATE TABLE lint_probe (id uuid PRIMARY KEY, organization_id uuid NOT NULL, child_id uuid NOT NULL, device_id uuid NOT NULL,
        FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE);
      ALTER TABLE lint_probe ENABLE ROW LEVEL SECURITY; ALTER TABLE lint_probe FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON lint_probe USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));`);
    expect(await lint()).toEqual(['lint_probe: the composite FK (organization_id, device_id) → devices(organization_id, id) is missing']);
    await owner.query(`ALTER TABLE lint_probe ADD FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE`);
    expect(await lint()).toEqual([]);
  });

  it('AC1: a policy that is not rd_org_visible(organization_id) does not count', async () => {
    await owner.query(`
      CREATE TABLE lint_probe (id uuid PRIMARY KEY, organization_id uuid NOT NULL);
      ALTER TABLE lint_probe ENABLE ROW LEVEL SECURITY; ALTER TABLE lint_probe FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON lint_probe USING (true);`);
    expect(await lint()).toEqual(['lint_probe: the tenant_isolation policy using rd_org_visible(organization_id) is missing']);
  });

  it('AC1: a keep-list table needs FORCE RLS and organization_id, and must have no FK to child_profiles or devices and no cascade', async () => {
    expect(KEEP_LIST).toEqual(['consent_records', 'device_attestations']); // OK-108, OK-109a; OK-161/OK-142b add the guardian attestations and acknowledgements
    await owner.query(`
      CREATE TABLE lint_probe (id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, child_id uuid NOT NULL,
        FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE);`);
    const problems = await lint({ keepList: [...KEEP_LIST, 'lint_probe'] });
    expect(problems).toEqual(
      expect.arrayContaining([
        'lint_probe: FORCE ROW LEVEL SECURITY is missing',
        'lint_probe: a keep-list table must have no foreign key to child_profiles',
        'lint_probe: a keep-list table must have no ON DELETE CASCADE foreign key',
      ]),
    );
    expect(problems.some((p) => /composite FK/.test(p))).toBe(false);
  });

  it('AC2: global tables pass the lint, and rd_app reads only the six it may read', async () => {
    expect(GLOBAL_TABLES.map((g) => g.name)).toEqual([
      'category_map', 'signed_lists', 'protected_resources', 'config_flags', 'jurisdiction_rules', 'plan_entitlements',
      'pulse_aggregates', 'misuse_reports', 'incident_register', 'erasure_ledger', 'account_bans', 'data_access_log', 'child_tombstones',
    ]);
    // The lint checks the grants of every global table that exists.
    await owner.query(`GRANT SELECT ON data_access_log TO rd_app`);
    expect(await lint()).toEqual(['data_access_log: rd_app must have no privilege (has SELECT)']);
    await owner.query(`REVOKE SELECT ON data_access_log FROM rd_app`);
    expect(await lint()).toEqual([]);
  });

  it('AC2: data_access_log is readable only by rd_platform and rd_system, and erasing a child never cascades into it', async () => {
    const privs = await owner.query<{ grantee: string; privilege_type: string }>(
      `SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name = 'data_access_log' AND grantee LIKE 'rd\\_%' ORDER BY 1, 2`,
    );
    const readers = privs.rows.filter((r) => r.privilege_type === 'SELECT').map((r) => r.grantee);
    expect(readers).toEqual(['rd_platform', 'rd_system']);
    await expect(env.deps.pool.query('SELECT 1 FROM data_access_log')).rejects.toThrow(/permission denied/);
    const ada = a.children[0]!.id;
    await env.sys.query(
      `INSERT INTO data_access_log (actor_type, organization_id, child_id, surface, row_count) VALUES ('operator', $1, $2, 'support.people', 3)`,
      [a.orgId, ada],
    );
    await env.sys.query(`DELETE FROM child_profiles WHERE user_id = $1`, [ada]);
    const left = await env.sys.query(`SELECT count(*)::int AS n FROM data_access_log WHERE child_id = $1`, [ada]);
    expect(left.rows[0].n).toBe(1);
  });

  it('the pre-E1 Track exemptions are frozen: the list may only shrink', () => {
    const frozen: Record<string, string[]> = {
      audit_logs: ['org_not_null'],
      jobs: ['org_not_null'],
      deletion_certificates: ['enable_rls', 'force_rls', 'policy'],
      device_link_requests: ['org_not_null', 'enable_rls', 'force_rls', 'policy'],
      signup_requests: ['org_not_null', 'enable_rls', 'force_rls', 'policy'],
      sso_login_states: ['enable_rls', 'force_rls', 'policy'],
      idle_decisions: ['device_fk'],
      ingest_events: ['device_fk'],
      screenshots: ['device_fk'],
      work_sessions: ['device_fk'],
    };
    for (const [t, checks] of Object.entries(LEGACY_TABLES)) {
      expect(Object.keys(frozen), t).toContain(t);
      for (const c of checks) expect(frozen[t], `${t} ${c}`).toContain(c);
    }
  });

  it("AC3: a row pairing family A's organization with family B's child is refused by the foreign key", async () => {
    await expect(
      env.sys.query(`INSERT INTO family_rules (organization_id, child_user_id, document) VALUES ($1, $2, '{}')`, [b.orgId === a.orgId ? '' : a.orgId, b.children[0]!.id]),
    ).rejects.toThrow(/foreign key/);
    // The same child in its own family is fine.
    await env.sys.query(`INSERT INTO family_rules (organization_id, child_user_id, document) VALUES ($1, $2, '{}')`, [b.orgId, b.children[0]!.id]);
  });
});
