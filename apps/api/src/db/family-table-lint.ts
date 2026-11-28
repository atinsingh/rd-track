import type { Queryable } from './pool';

/**
 * The family-table migration lint (OK-103, ADR-0013/0014). It reads the migrated schema, not
 * the SQL text, and returns one message per problem (`table: what is missing`). CI runs it in
 * `test/migration-lint.test.ts`; any message fails the build.
 *
 * A table with `child_id`, `device_id` or `organization_id` must have `organization_id NOT
 * NULL`, ENABLE and FORCE row-level security, the `tenant_isolation` policy using
 * `rd_org_visible(organization_id)`, and the composite foreign keys to `child_profiles` and
 * `devices` — unless it is a global table, on the keep-list, or a pre-E1 Track table.
 */

/** Global tables: no family rows. `select`: rd_app may read them; `none`: no rd_app grant at all. */
export const GLOBAL_TABLES: readonly { name: string; app: 'select' | 'none' }[] = [
  { name: 'category_map', app: 'select' },
  { name: 'signed_lists', app: 'select' },
  { name: 'protected_resources', app: 'select' },
  { name: 'config_flags', app: 'select' },
  { name: 'jurisdiction_rules', app: 'select' },
  { name: 'plan_entitlements', app: 'select' },
  { name: 'pulse_aggregates', app: 'none' },
  { name: 'misuse_reports', app: 'none' },
  { name: 'incident_register', app: 'none' },
  { name: 'erasure_ledger', app: 'none' },
  { name: 'account_bans', app: 'none' },
  // RC-11: readable only by rd_platform and rd_system; erasing a child never cascades into it.
  { name: 'data_access_log', app: 'none' },
  { name: 'child_tombstones', app: 'none' },
];

/**
 * Records that must outlive a child's erasure (OK-161, RC-7; architecture §4.3): organization_id
 * NOT NULL, FORCE RLS and the tenant policy, but no foreign key to child_profiles or devices and
 * no cascade (the same-organization rule is the `family_assert_same_org` trigger). Pseudonymous:
 * no column may hold a name, a birth date, a device name or free text (NFR-1). Deleted by
 * retention at account closure + 3 years (OK-148), never at a child's erasure.
 */
export const KEEP_LIST: readonly string[] = ['family_consent_records', 'guardian_attestations', 'device_attestations', 'child_acknowledgements'];

/** A keep-list column whose name says it could hold a person's or device's name, a birth date or free text. */
const KEEP_LIST_DENIED_COLUMN = /name|birth|note|comment|message|content|title|email|url|domain|target|description|body|label/;

/**
 * Track tables that existed before E1 (migrations 001–030) and predate the composite-key rule.
 * Frozen: this list may only shrink (the Track trim, OK-404, drops most of them). Each is
 * exempt only from the checks named; every other rule still applies.
 */
export const LEGACY_TABLES: Readonly<Record<string, readonly Check[]>> = {
  // System rows (platform actions, rd_audit_purge) have no organization.
  audit_logs: ['org_not_null'],
  // Org-less rows are the registered system jobs (OK-101b).
  jobs: ['org_not_null'],
  // Kept outside the tenant by design: the certificate outlives the organization (E3 rework).
  deletion_certificates: ['enable_rls', 'force_rls', 'policy'],
  // Pre-auth rows: FORCE RLS since OK-109a, read and written through the rd_link_request*
  // definer functions; a pending request has no organization yet.
  device_link_requests: ['org_not_null'],
  // Pre-auth rows before the organization exists; OK-155 (rd_signup_create_org) replaces the path.
  signup_requests: ['org_not_null', 'enable_rls', 'force_rls', 'policy'],
  // Track SSO, pre-auth (removed by the Track trim, OK-404).
  sso_login_states: ['enable_rls', 'force_rls', 'policy'],
  // Track capture tables, unreachable for families (OK-102) and dropped by the Track trim (OK-404).
  idle_decisions: ['device_fk'],
  ingest_events: ['device_fk'],
  screenshots: ['device_fk'],
  work_sessions: ['device_fk'],
};

export type Check = 'org_not_null' | 'enable_rls' | 'force_rls' | 'policy' | 'child_fk' | 'device_fk';

const CHILD_COLUMNS = ['child_id', 'child_user_id'];

interface TableInfo {
  name: string;
  columns: Map<string, boolean>; // column → nullable
  rls: boolean;
  force: boolean;
  policy: boolean;
}
interface Fk {
  table: string;
  ref: string;
  cols: string[];
  refCols: string[];
  cascade: boolean;
}

export async function lintFamilyTables(q: Queryable, opts: { keepList?: readonly string[] } = {}): Promise<string[]> {
  const keep = new Set(opts.keepList ?? KEEP_LIST);
  const cols = await q.query<{ table_name: string; column_name: string; is_nullable: string; data_type: string }>(
    `SELECT c.table_name, c.column_name, c.is_nullable, c.data_type FROM information_schema.columns c
     JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'`,
  );
  const rel = await q.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
    `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`,
  );
  const pol = await q.query<{ tablename: string; qual: string | null; with_check: string | null }>(
    `SELECT tablename, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND policyname = 'tenant_isolation'`,
  );
  const fkRows = await q.query<{ tbl: string; ref: string; cols: string[]; ref_cols: string[]; deltype: string }>(
    `SELECT c.conrelid::regclass::text AS tbl, c.confrelid::regclass::text AS ref,
            ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY k.i) AS cols,
            ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY k.i) AS ref_cols,
            c.confdeltype AS deltype
     FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public' AND c.contype = 'f'`,
  );
  // Which columns a CHECK constraint constrains (a keep-list text column needs one, OK-161 AC4).
  const checks = await q.query<{ tbl: string; col: string }>(
    `SELECT c.conrelid::regclass::text AS tbl, a.attname::text AS col
     FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
     JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
     WHERE n.nspname = 'public' AND c.contype = 'c'`,
  );
  const grants = await q.query<{ table_name: string; privilege_type: string }>(
    `SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE table_schema = 'public' AND grantee = 'rd_app'`,
  );

  const tables = new Map<string, TableInfo>();
  for (const r of rel.rows) tables.set(r.relname, { name: r.relname, columns: new Map(), rls: r.relrowsecurity, force: r.relforcerowsecurity, policy: false });
  for (const c of cols.rows) tables.get(c.table_name)?.columns.set(c.column_name, c.is_nullable === 'YES');
  const isolating = (expr: string | null) => Boolean(expr && /^\(?rd_org_visible\(organization_id\)\)?$/.test(expr.trim()));
  for (const p of pol.rows) {
    const t = tables.get(p.tablename);
    if (t && isolating(p.qual) && (p.with_check === null || isolating(p.with_check))) t.policy = true;
  }
  const fks: Fk[] = fkRows.rows.map((f) => ({ table: f.tbl, ref: f.ref, cols: f.cols, refCols: f.ref_cols, cascade: f.deltype === 'c' }));
  const fksOf = (t: string) => fks.filter((f) => f.table === t);
  const has = (t: string, cols: string[], ref: string, refCols: string[]) =>
    fksOf(t).some((f) => f.ref === ref && f.cols.join() === cols.join() && f.refCols.join() === refCols.join());

  const globals = new Map(GLOBAL_TABLES.map((g) => [g.name, g]));
  const problems: string[] = [];
  // Every keep-list table must exist: dropping or renaming one would silently lose the rule.
  for (const k of [...keep].sort()) if (!tables.has(k)) problems.push(`${k}: a keep-list table is missing`);
  const constrained = new Set(checks.rows.map((c) => `${c.tbl}.${c.col}`));
  for (const t of [...tables.values()].sort((x, y) => x.name.localeCompare(y.name))) {
    const g = globals.get(t.name);
    if (g) {
      const privs = grants.rows.filter((r) => r.table_name === t.name).map((r) => r.privilege_type).sort();
      const want = g.app === 'select' ? ['SELECT'] : [];
      if (privs.join() !== want.join()) {
        problems.push(g.app === 'select' ? `${t.name}: rd_app must have SELECT only (has ${privs.join(', ') || 'nothing'})` : `${t.name}: rd_app must have no privilege (has ${privs.join(', ')})`);
      }
      continue;
    }
    const childCol = CHILD_COLUMNS.find((c) => t.columns.has(c));
    const relevant = Boolean(childCol) || t.columns.has('device_id') || t.columns.has('organization_id');
    if (!relevant) continue;
    const exempt = new Set(LEGACY_TABLES[t.name] ?? []);
    const need = (check: Check, ok: boolean, message: string) => {
      if (!ok && !exempt.has(check)) problems.push(`${t.name}: ${message}`);
    };
    need('org_not_null', t.columns.get('organization_id') === false, 'organization_id must be NOT NULL');
    need('enable_rls', t.rls, 'ENABLE ROW LEVEL SECURITY is missing');
    need('force_rls', t.force, 'FORCE ROW LEVEL SECURITY is missing');
    if (keep.has(t.name)) {
      need('policy', t.policy, 'the tenant_isolation policy using rd_org_visible(organization_id) is missing');
      const names = [...t.columns.keys()].sort();
      for (const c of names) {
        if (KEEP_LIST_DENIED_COLUMN.test(c)) problems.push(`${t.name}: a keep-list column may not hold a name, birth date, device name or free text (${c})`);
      }
      for (const c of names) {
        if (KEEP_LIST_DENIED_COLUMN.test(c)) continue;
        const type = cols.rows.find((r) => r.table_name === t.name && r.column_name === c)!.data_type;
        const textual = type === 'text' || type === 'character varying' || type === 'jsonb' || type === 'json';
        if (textual && !constrained.has(`${t.name}.${c}`)) problems.push(`${t.name}: a keep-list text column must be constrained to a fixed form by a CHECK (${c})`);
      }
      if (fksOf(t.name).some((f) => f.ref === 'child_profiles')) problems.push(`${t.name}: a keep-list table must have no foreign key to child_profiles`);
      if (fksOf(t.name).some((f) => f.ref === 'devices')) problems.push(`${t.name}: a keep-list table must have no foreign key to devices`);
      if (fksOf(t.name).some((f) => f.cascade)) problems.push(`${t.name}: a keep-list table must have no ON DELETE CASCADE foreign key`);
      continue;
    }
    need('policy', t.policy, 'the tenant_isolation policy using rd_org_visible(organization_id) is missing');
    if (childCol) {
      const ok = fksOf(t.name).some(
        (f) => f.ref === 'child_profiles' && f.cols.join() === `organization_id,${childCol}` && f.refCols.join() === 'organization_id,user_id' && f.cascade,
      );
      need('child_fk', ok, `the composite FK (organization_id, ${childCol}) → child_profiles(organization_id, user_id) ON DELETE CASCADE is missing`);
    }
    if (t.columns.has('device_id')) {
      need('device_fk', has(t.name, ['organization_id', 'device_id'], 'devices', ['organization_id', 'id']), 'the composite FK (organization_id, device_id) → devices(organization_id, id) is missing');
    }
  }
  return problems;
}
