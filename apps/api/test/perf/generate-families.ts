import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import pg from 'pg';

/**
 * The 10k-family data generator (OK-153; NFR-10, NFR-11; architecture §7.1). Opt-in only: it is
 * run by `test/perf-budget.test.ts` when `PERF_FAMILIES` is set (CI: 1k families on every merge
 * to `main`; staging: 10k before the k6 run), never by the normal suites, and refuses to run in
 * production.
 *
 * The model (story AC1): `n` families, each with two parents, 2.2 children on average (every
 * fifth family has a third), two devices per child and 30 days of usage ending `today`:
 * - every device-day: screen time and three category rows;
 * - an under-13's device-day also has three app rows and two sites (a teen's never: the detail
 *   guard would refuse them, as ingestion does, FR-6);
 * - consent verified; birth years 2011–2019 (about a third are teens).
 *
 * It writes with set-based SQL (`generate_series`) on the owner connection (it bypasses RLS, as
 * a migration does), with deterministic ids (`pg_temp.perf_uuid(...)`), so 10k families take minutes,
 * not hours. Every row is one the API would have written; the triggers stay on.
 */
export interface GenerateOptions {
  /** Owner (superuser) connection string of an empty, migrated database. */
  databaseUrl: string;
  families: number;
  /** The last of the 30 days (YYYY-MM-DD). */
  today: string;
  /** A password hash every generated parent signs in with (a test hashes one password once). */
  passwordHash: string;
  /** Families per batch (each batch one transaction). */
  batch?: number;
  log?: (line: string) => void;
}

export interface GeneratedCounts {
  families: number;
  children: number;
  devices: number;
  usageRows: number;
  ms: number;
}

/**
 * Every generated device holds this one Ed25519 key (a public test seed, as the CI signing keys),
 * so a load driver can sign device calls (OK-111 AC2) for any of them; its credential is
 * `perfIds.credential(i, k, d)`. Test-only.
 */
export const PERF_DEVICE_KEY: { privateKey: KeyObject; publicKey: KeyObject; publicKeyB64: string } = (() => {
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 0x53)]);
  const privateKey = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  const publicKey = createPublicKey(privateKey);
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return { privateKey, publicKey, publicKeyB64: Buffer.from(spki.subarray(spki.length - 32)).toString('base64') };
})();

/** The email of parent `p` (0 or 1) of family `i`: how the perf test signs in. */
export const perfParentEmail = (i: number, p = 0) => `perf-${i}-${p}@perf.test`;

export async function generateFamilies(o: GenerateOptions): Promise<GeneratedCounts> {
  if (process.env.NODE_ENV === 'production') throw new Error('generateFamilies is a test generator and refuses to run in production');
  const started = Date.now();
  const c = new pg.Client({ connectionString: o.databaseUrl });
  await c.connect();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.today)) throw new Error('today: YYYY-MM-DD');
  const batch = o.batch ?? 500;
  try {
    for (let from = 0; from < o.families; from += batch) {
      const to = Math.min(o.families, from + batch) - 1;
      await c.query('BEGIN');
      // The owner sees every row (no tenant scope needed for set-based writes).
      await c.query(`SELECT set_config('rd.org_id', '*', true)`);
      // md5 as an RFC 4122 v4 id (the API's zod uuid checks the version and variant).
      await c.query(`CREATE OR REPLACE FUNCTION pg_temp.perf_uuid(t text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$ SELECT overlay(overlay(md5(t) placing '4' from 13) placing '8' from 17)::uuid $f$`);
      for (const sql of GENERATE_SQL.split(/;\s*\n/).map((x) => x.trim()).filter(Boolean)) {
        // $1, $2: the batch; the hash and the date as literals (escaped).
        // (A function replacer: a hash holds `$`, which a replacement string would expand.)
        const lit = { ':hash': c.escapeLiteral(o.passwordHash), ':today': c.escapeLiteral(o.today), ':device_key': c.escapeLiteral(PERF_DEVICE_KEY.publicKeyB64) };
        const text = sql.replace(/:hash|:today|:device_key/g, (k) => lit[k as keyof typeof lit]);
        await c.query(text, text.includes("$1") ? [from, to] : []);
      }
      await c.query('COMMIT');
      o.log?.(`perf: families ${from}..${to} written (${Math.round((Date.now() - started) / 1000)} s)`);
    }
    await c.query('ANALYZE');
    const n = async (sql: string) => Number((await c.query<{ n: string }>(sql)).rows[0]!.n);
    return {
      families: await n(`SELECT count(*) AS n FROM organizations WHERE slug LIKE 'perf-%'`),
      children: await n(`SELECT count(*) AS n FROM child_profiles c JOIN organizations o ON o.id = c.organization_id WHERE o.slug LIKE 'perf-%'`),
      devices: await n(`SELECT count(*) AS n FROM devices d JOIN organizations o ON o.id = d.organization_id WHERE o.slug LIKE 'perf-%'`),
      usageRows:
        (await n(`SELECT count(*) AS n FROM screen_time_days`)) +
        (await n(`SELECT count(*) AS n FROM usage_category_days`)) +
        (await n(`SELECT count(*) AS n FROM usage_app_days`)) +
        (await n(`SELECT count(*) AS n FROM activity_sites`)),
      ms: Date.now() - started,
    };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}

/** The ids, by family index `i`, child `k` and device `d` (deterministic, so a test can find them). */
export const perfIds = {
  org: (i: number) => uuidOf(`perf-org-${i}`),
  child: (i: number, k: number) => uuidOf(`perf-child-${i}-${k}`),
  device: (i: number, k: number, d: number) => uuidOf(`perf-device-${i}-${k}-${d}`),
  credential: (i: number, k: number, d: number) => `perf-device-credential-${i}-${k}-${d}`,
};

/** `pg_temp.perf_uuid(text)`, as the SQL below computes it. */
function uuidOf(s: string): string {
  const m = createHash('md5').update(s).digest('hex');
  const h = `${m.slice(0, 12)}4${m.slice(13, 16)}8${m.slice(17)}`;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

const GENERATE_SQL = `
INSERT INTO organizations (id, name, slug, region, kind)
SELECT pg_temp.perf_uuid('perf-org-' || i), 'Perf family ' || i, 'perf-' || i, 'ca-central-1', 'family' FROM generate_series($1::int, $2::int) i;

INSERT INTO subscriptions (organization_id, plan, status, seats, current_period_start)
SELECT pg_temp.perf_uuid('perf-org-' || i), 'family', 'active', 0, now() FROM generate_series($1::int, $2::int) i;

INSERT INTO users (id, organization_id, email, display_name, password_hash, org_role, tracking_enabled, timezone)
SELECT pg_temp.perf_uuid('perf-parent-' || i || '-' || p), pg_temp.perf_uuid('perf-org-' || i), 'perf-' || i || '-' || p || '@perf.test',
       CASE p WHEN 0 THEN 'Ana' ELSE 'Marc' END, :hash, 'org_admin', false, 'America/Toronto'
FROM generate_series($1::int, $2::int) i, generate_series(0, 1) p;

INSERT INTO users (id, organization_id, email, display_name, org_role, tracking_enabled, timezone)
SELECT pg_temp.perf_uuid('perf-child-' || i || '-' || k), pg_temp.perf_uuid('perf-org-' || i), 'perf-child-' || i || '-' || k || '@child.perf.test',
       (ARRAY['Maya', 'Sam', 'Leo'])[k + 1], 'child', false, 'America/Toronto'
FROM generate_series($1::int, $2::int) i, generate_series(0, 2) k WHERE k < 2 OR i % 5 = 0;

INSERT INTO child_profiles (user_id, organization_id, birth_year, birth_month, jurisdiction)
SELECT pg_temp.perf_uuid('perf-child-' || i || '-' || k), pg_temp.perf_uuid('perf-org-' || i), 2011 + ((i * 3 + k * 5) % 9), 1 + ((i + k) % 12), 'CA'
FROM generate_series($1::int, $2::int) i, generate_series(0, 2) k WHERE k < 2 OR i % 5 = 0;

INSERT INTO family_consent_records (organization_id, parent_id, method, status, verified_at)
SELECT pg_temp.perf_uuid('perf-org-' || i), pg_temp.perf_uuid('perf-parent-' || i || '-0'), 'seeded', 'verified', now() FROM generate_series($1::int, $2::int) i;

INSERT INTO devices (id, organization_id, user_id, name, os, os_version, agent_version, credential_hash, credential_status, last_seen_at, removal_protection, device_public_key)
SELECT pg_temp.perf_uuid('perf-device-' || i || '-' || k || '-' || d), pg_temp.perf_uuid('perf-org-' || i), pg_temp.perf_uuid('perf-child-' || i || '-' || k),
       CASE d WHEN 0 THEN 'Laptop' ELSE 'Desktop' END, CASE d WHEN 0 THEN 'macos' ELSE 'windows' END, '15.6', '0.4.0',
       encode(sha256(convert_to('perf-device-credential-' || i || '-' || k || '-' || d, 'UTF8')), 'hex'), 'active', now(), 'on', :device_key
FROM generate_series($1::int, $2::int) i, generate_series(0, 2) k, generate_series(0, 1) d WHERE k < 2 OR i % 5 = 0;

CREATE TEMP TABLE perf_dd ON COMMIT DROP AS
SELECT pg_temp.perf_uuid('perf-org-' || i) AS org, pg_temp.perf_uuid('perf-child-' || i || '-' || k) AS child, pg_temp.perf_uuid('perf-device-' || i || '-' || k || '-' || d) AS device,
       (:today::date - g) AS day, i, k, d, g, c.category_tier_from > :today::date AS detail
FROM generate_series($1::int, $2::int) i, generate_series(0, 2) k, generate_series(0, 1) d, generate_series(0, 29) g,
     LATERAL (SELECT category_tier_from FROM child_profiles WHERE user_id = pg_temp.perf_uuid('perf-child-' || i || '-' || k)) c
WHERE k < 2 OR i % 5 = 0;

INSERT INTO screen_time_days (organization_id, child_id, device_id, local_date, minutes)
SELECT org, child, device, day, 30 + ((i * 7 + k * 11 + d * 13 + g * 17) % 150) FROM perf_dd;

INSERT INTO usage_category_days (organization_id, child_id, device_id, local_date, category, minutes)
SELECT org, child, device, day, cat, 5 + ((i + g + length(cat)) % 50) FROM perf_dd, unnest(ARRAY['games', 'video', 'school']) cat;

INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes)
SELECT org, child, device, day, a.app, a.name, a.cat, 5 + ((i + g + length(a.app)) % 40)
FROM perf_dd, (VALUES ('com.mojang.minecraft', 'Minecraft', 'games'), ('com.google.youtube', 'YouTube', 'video'), ('org.khanacademy', 'Khan Academy', 'school')) a(app, name, cat)
WHERE detail;

INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, minutes, visits)
SELECT org, child, device, day, s.domain, s.cat, 3 + ((i + g) % 20), 1 + (g % 5)
FROM perf_dd, (VALUES ('scratch.mit.edu', 'creativity'), ('khanacademy.org', 'school')) s(domain, cat)
WHERE detail;
`;
