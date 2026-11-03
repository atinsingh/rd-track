import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { DEVICE_SIGNATURE_HEADER, deviceSignatureBase, deviceSignatureHeader, localDateOf, type UsageDayV1 } from '@openkin/contracts';
import type { FastifyInstance } from 'fastify';
import type { Deps } from '../context';
import { one, withTx } from '../db/pool';
import { withScope, withSystemScope } from '../db/tenant-scope';
import { childEmail } from '../email/sender';
import { hashPassword, randomToken, sha256Hex } from '../lib/crypto';
import { recordConsent } from '../modules/consent';
import { enrolFamilyDevice } from '../modules/family/removal';
import { createOrganization } from '../modules/platform/routes';

/**
 * Seed data v1 (OK-119, FR-48): "The Morenos" — Ana and Marc, Maya (12, Québec, French), Leo
 * (9), Sam (15, a teen) — and a smaller second family, "The Lees", for isolation tests. Seven
 * days of usage are **posted through `POST /v1/device/usage`** with real device credentials, so
 * the seed obeys the same privacy rules as production: it posts Sam's apps, a help-line visit
 * and a sexual-health site for Maya, and the ingestion filter must drop them (checked at the
 * end). Idempotent: a second run finds what exists, renews the device credentials and posts
 * the same day snapshots again. Refuses to run in production.
 */

export const SEED_PASSWORD = process.env.DEMO_PASSWORD ?? 'openkin-demo-2026';

type DayTemplate = Omit<UsageDayV1, 'local_date' | 'categories'> & { categories?: UsageDayV1['categories'] };

/** Index 0 is six days ago, index 6 is today (in the child's timezone). */
function week(make: (i: number) => DayTemplate): DayTemplate[] {
  return Array.from({ length: 7 }, (_, i) => make(i));
}

/** What the seed posts. Some of it must never be stored (asserted at the end of the seed). */
export const MORENO_USAGE: { maya: DayTemplate[]; sam: DayTemplate[]; ada: DayTemplate[] } = {
  maya: week((i) => ({
    total_minutes: 95 + i * 7,
    categories: [
      { category: 'games', minutes: 40 + i * 3 },
      { category: 'school', minutes: 25 },
      { category: 'browsing', minutes: 15 + i },
      { category: 'video', minutes: 15 + i * 3 },
    ],
    apps: [
      { app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 40 + i * 3 },
      { app_id: 'org.khanacademy.app', name: 'Khan Academy', category: 'school', minutes: 25 },
      { app_id: 'com.google.chrome', name: 'Chrome', minutes: 15 + i },
      { app_id: 'com.roblox.client', name: 'Roblox', minutes: i % 2 ? 15 : 5 },
    ],
    sites: [
      { domain: 'khanacademy.org', minutes: 20, visits: 3 },
      { domain: 'youtube.com', minutes: 15 + i * 3, visits: 4 + i },
      { domain: 'roblox.com', minutes: null, visits: 2 },
      // Protected (FR-77): posted on purpose, never stored.
      ...(i === 2 ? [{ domain: 'kidshelpphone.ca', minutes: 12, visits: 1 }] : []),
      ...(i === 4 ? [{ domain: 'sexandu.ca', minutes: 6, visits: 1 }, { domain: 'youthline.ca', minutes: 3, visits: 1 }] : []),
    ],
    blocked: [
      { kind: 'site', target: 'casino.example', count: 1 + (i % 3) },
      ...(i === 5 ? [{ kind: 'site' as const, target: 'kidshelpphone.ca', count: 1 }] : []),
    ],
  })),
  // Sam is a teen: his device still sends apps and sites here (as a buggy client might); none is stored.
  sam: week((i) => ({
    total_minutes: 150 + i * 10,
    categories: [
      { category: 'games', minutes: 70 + i * 5 },
      { category: 'social', minutes: 45 + i * 3 },
      { category: 'communication', minutes: 20 },
      { category: 'school', minutes: 15 + i * 2 },
    ],
    apps: [
      { app_id: 'com.epicgames.fortnite', name: 'Fortnite', category: 'games', minutes: 70 + i * 5 },
      { app_id: 'com.discord', name: 'Discord', minutes: 20 },
    ],
    sites: [{ domain: 'reddit.com', category: 'social', minutes: 30, visits: 8 }],
    blocked: [
      { kind: 'site', target: 'adult.example', count: 1 },
      { kind: 'app', target: 'com.tiktok', count: i % 2 },
    ],
  })),
  ada: week((i) => ({
    total_minutes: 60 + i * 5,
    categories: [
      { category: 'creativity', minutes: 30 + i * 3 },
      { category: 'school', minutes: 30 },
    ],
    apps: [{ app_id: 'com.spotify.client', name: 'Spotify', minutes: 30 + i * 3 }],
    sites: [{ domain: 'wikipedia.org', minutes: 30, visits: 5 }],
  })),
};

export interface SeededFamily {
  orgId: string;
  children: Record<string, string>;
  /** Each seeded computer, with a fresh credential and device key per run (CR2b-3: it signs). */
  devices: Record<string, { id: string; credential: string; deviceKey: { publicKey: KeyObject; privateKey: KeyObject } }>;
}
export interface SeededFamilies {
  morenos: SeededFamily & { parents: { ana: { email: string; password: string }; marc: { email: string; password: string } } };
  lees: SeededFamily;
}

interface ChildSeed {
  key: string;
  name: string;
  year: number;
  month: number;
  jurisdiction: string;
  locale: string | null;
  color: string;
  device?: { name: string; os: 'macos' | 'windows' | 'linux' };
}

interface FamilySeed {
  slug: string;
  name: string;
  parents: { email: string; name: string }[];
  children: ChildSeed[];
  rules?: { family: object; children: Record<string, object> };
}

const TZ = 'America/Toronto';

const MORENOS: FamilySeed = {
  slug: 'the-morenos',
  name: 'The Morenos',
  parents: [
    { email: 'ana@morenos.example', name: 'Ana Moreno' },
    { email: 'marc@morenos.example', name: 'Marc Moreno' },
  ],
  children: [
    { key: 'maya', name: 'Maya', year: 2014, month: 5, jurisdiction: 'CA-QC', locale: 'fr-CA', color: 'amber', device: { name: 'Maya’s MacBook', os: 'macos' } },
    { key: 'leo', name: 'Leo', year: 2017, month: 9, jurisdiction: 'CA', locale: null, color: 'teal' },
    { key: 'sam', name: 'Sam', year: 2011, month: 3, jurisdiction: 'CA', locale: null, color: 'sky', device: { name: 'Sam’s Windows laptop', os: 'windows' } },
  ],
  rules: {
    family: {
      daily_budget: { mon: 90, tue: 90, wed: 90, thu: 90, fri: 120, sat: 180, sun: 150 },
      routines: [
        { id: 'bedtime', kind: 'bedtime', name: 'Bedtime', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '20:30', end: '07:00', allow_apps: [] },
        { id: 'school', kind: 'school', name: 'School', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '08:30', end: '15:00', allow_apps: ['org.khanacademy.app'] },
      ],
      web: { block_adult: true, safe_search: true, blocked_domains: [], allowed_domains: ['khanacademy.org'] },
    },
    children: {
      maya: { daily_budget: { mon: 120, tue: 120, wed: 120, thu: 120, fri: 150 } },
      leo: { blocked_apps: ['com.roblox.client'] },
      sam: { daily_budget: { sat: 240, sun: 240 } },
    },
  },
};

const LEES: FamilySeed = {
  slug: 'the-lees',
  name: 'The Lees',
  parents: [{ email: 'jin@lees.example', name: 'Jin Lee' }],
  children: [{ key: 'ada', name: 'Ada', year: 2016, month: 2, jurisdiction: 'CA', locale: null, color: 'violet', device: { name: 'Ada’s laptop', os: 'windows' } }],
};

/** Creates the family (or finds it) with its parents, children, consent and rules; renews device credentials. */
async function upsertFamily(deps: Deps, spec: FamilySeed): Promise<SeededFamily> {
  const hash = await hashPassword(SEED_PASSWORD);
  return withSystemScope('seed.dev', () =>
    withTx(deps.pool, async (tx) => {
      let org = await one<{ id: string }>(tx, 'SELECT id FROM organizations WHERE slug = $1', [spec.slug]);
      if (!org) {
        const first = spec.parents[0]!;
        const created = await createOrganization(
          deps,
          tx,
          { name: spec.name, slug: spec.slug, region: 'ca-central-1', admin_email: first.email, admin_name: first.name, seats: 0 },
          { kind: 'system' },
          { adminPasswordHash: hash, adminTracking: false, kind: 'family' },
        );
        org = { id: created.organization_id };
        await tx.query(`UPDATE users SET timezone = $2 WHERE id = $1`, [created.admin_user_id, TZ]);
      }
      const orgId = org.id;
      for (const p of spec.parents) {
        await tx.query(
          `INSERT INTO users (organization_id, email, display_name, password_hash, org_role, tracking_enabled, timezone)
           VALUES ($1, $2, $3, $4, 'org_admin', false, $5) ON CONFLICT DO NOTHING`,
          [orgId, p.email, p.name, hash, TZ],
        );
      }
      const holder = (await one<{ id: string }>(tx, 'SELECT id FROM users WHERE organization_id = $1 AND email = $2', [orgId, spec.parents[0]!.email]))!.id;
      if (!(await one(tx, 'SELECT 1 FROM consent_records WHERE organization_id = $1', [orgId]))) {
        await recordConsent(deps, tx, { organizationId: orgId, parentId: holder, method: 'seeded', status: 'verified', actor: { kind: 'system' } });
      }
      const out: SeededFamily = { orgId, children: {}, devices: {} };
      for (const c of spec.children) {
        let child = await one<{ id: string }>(tx, `SELECT id FROM users WHERE organization_id = $1 AND org_role = 'child' AND display_name = $2 AND status = 'active'`, [orgId, c.name]);
        if (!child) {
          child = await one<{ id: string }>(
            tx,
            `INSERT INTO users (organization_id, email, display_name, org_role, tracking_enabled, timezone, locale)
             VALUES ($1, 'pending-' || gen_random_uuid() || '@family.invalid', $2, 'child', false, $3, $4) RETURNING id`,
            [orgId, c.name, TZ, c.locale],
          );
          await tx.query('UPDATE users SET email = $2 WHERE id = $1', [child!.id, childEmail(child!.id)]);
          // clock_timestamp(): one transaction, yet the children keep the order they are listed in (CR1b-9).
          await tx.query(`INSERT INTO child_profiles (user_id, organization_id, birth_year, birth_month, jurisdiction, color, created_at) VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())`, [
            child!.id,
            orgId,
            c.year,
            c.month,
            c.jurisdiction,
            c.color,
          ]);
        }
        out.children[c.key] = child!.id;
        if (c.device) {
          // A fresh credential and device key each run (only the hash and the public key are
          // stored), as the fixture does (OK-101a, OK-111): a family device signs every call.
          const credential = randomToken(32);
          const key = generateKeyPairSync('ed25519');
          const publicKey = key.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
          const now = deps.now().toISOString();
          const dev =
            (await one<{ id: string }>(
              tx,
              `UPDATE devices SET credential_hash = $3, credential_status = 'active', last_seen_at = $4, device_public_key = $5 WHERE user_id = $1 AND name = $2 RETURNING id`,
              [child!.id, c.device.name, sha256Hex(credential), now, publicKey],
            )) ??
            (await one<{ id: string }>(
              tx,
              `INSERT INTO devices (organization_id, user_id, name, os, os_version, agent_version, credential_hash, credential_status, enrolled_at, last_seen_at, device_public_key)
               VALUES ($1, $2, $3, $4, $5, '0.2.0', $6, 'active', $7, $7, $8) RETURNING id`,
              [orgId, child!.id, c.device.name, c.device.os, c.device.os === 'macos' ? '15.6' : 'Windows 11 24H2', sha256Hex(credential), now, publicKey],
            ));
          // OK-164: enrolled as the enrolment route does (CC-3): REMOVAL_PROTECTION_DEFAULT with
          // its audit row, and a removal secret (OK-163a) so the parent can be shown a one-time
          // code for this computer. Once: a second run neither rotates nor re-applies it.
          if ((await one<{ missing: boolean }>(tx, 'SELECT removal_secret_enc IS NULL AS missing FROM devices WHERE id = $1', [dev!.id]))!.missing) {
            await enrolFamilyDevice(deps, tx, { id: dev!.id, organizationId: orgId, userId: child!.id });
          }
          out.devices[c.key] = { id: dev!.id, credential, deviceKey: key };
        }
      }
      if (spec.rules && !(await one(tx, 'SELECT 1 FROM family_rules WHERE organization_id = $1', [orgId]))) {
        const put = (child: string | null, document: object) =>
          tx.query(`INSERT INTO family_rules (organization_id, child_user_id, document, updated_by) VALUES ($1, $2, $3, $4)`, [orgId, child, JSON.stringify(document), holder]);
        await put(null, spec.rules.family);
        for (const [key, doc] of Object.entries(spec.rules.children)) await put(out.children[key]!, doc);
        await tx.query('UPDATE organizations SET policy_revision = policy_revision + 1 WHERE id = $1', [orgId]);
      }
      return out;
    }),
  );
}

/** Posts a week of usage for one device through the real route, signed as the device would. */
async function postWeek(deps: Deps, app: FastifyInstance, device: { credential: string; deviceKey: { privateKey: KeyObject } }, days: DayTemplate[]): Promise<void> {
  const now = deps.now();
  const today = localDateOf(now, TZ);
  const date = (i: number) => new Date(Date.parse(`${today}T12:00:00Z`) - (6 - i) * 86_400_000).toISOString().slice(0, 10);
  // seq: the clock, so a second seed run is a newer snapshot of the same days.
  const body = { schema: 'usage.v1', seq: now.getTime(), sent_at: now.toISOString(), days: days.map((d, i) => ({ ...d, categories: d.categories ?? [], local_date: date(i) })) };
  const raw = JSON.stringify(body);
  const t = Math.floor(now.getTime() / 1000);
  const sig = sign(null, Buffer.from(deviceSignatureBase('POST', '/v1/device/usage', createHash('sha256').update(raw).digest('hex'), t)), device.deviceKey.privateKey).toString('base64');
  const r = await app.inject({
    method: 'POST',
    url: '/v1/device/usage',
    headers: { authorization: `Device ${device.credential}`, 'content-type': 'application/json', [DEVICE_SIGNATURE_HEADER]: deviceSignatureHeader(t, sig) },
    payload: raw,
  });
  if (r.statusCode !== 200) throw new Error(`seed: usage upload refused (${r.statusCode} ${r.body})`);
}

/**
 * The end-of-seed assertions (AC2): the teen has no detail row and nothing anywhere mentions a
 * protected resource, although the seed posted both.
 */
export async function assertSeedPrivacy(deps: Pick<Deps, 'pool'>, seeded: SeededFamilies): Promise<void> {
  const m = seeded.morenos;
  const n = async (sql: string, args: unknown[]) => (await one<{ n: number }>(deps.pool, sql, args))!.n;
  await withScope(m.orgId, async () => {
    const sam = m.children.sam!;
    const detail =
      (await n(`SELECT count(*)::int AS n FROM usage_app_days WHERE child_id = $1`, [sam])) +
      (await n(`SELECT count(*)::int AS n FROM activity_sites WHERE child_id = $1`, [sam])) +
      (await n(`SELECT count(*)::int AS n FROM video_views WHERE child_id = $1`, [sam])) +
      (await n(`SELECT count(*)::int AS n FROM blocked_attempts WHERE child_id = $1 AND target <> '*'`, [sam]));
    if (detail) throw new Error(`seed privacy check failed: Sam (category tier) has ${detail} detail rows`);
  });
  // CR1-11: every seeded family, protected domains and protected app ids, sites and blocked attempts.
  const orgs = [m.orgId, seeded.lees.orgId];
  const protectedRows = await withSystemScope('seed.dev', async () => {
    const domain = (col: string) => `EXISTS (SELECT 1 FROM protected_resources p WHERE p.domain IS NOT NULL AND (${col} = p.domain OR ${col} LIKE '%.' || p.domain))`;
    const app = (col: string) => `EXISTS (SELECT 1 FROM protected_resources p WHERE p.app_id IS NOT NULL AND lower(${col}) = lower(p.app_id))`;
    return (
      (await n(`SELECT count(*)::int AS n FROM activity_sites a WHERE a.organization_id = ANY($1) AND ${domain('a.domain')}`, [orgs])) +
      (await n(`SELECT count(*)::int AS n FROM usage_app_days a WHERE a.organization_id = ANY($1) AND ${app('a.app_id')}`, [orgs])) +
      (await n(`SELECT count(*)::int AS n FROM blocked_attempts b WHERE b.organization_id = ANY($1) AND b.kind = 'site' AND ${domain('b.target')}`, [orgs])) +
      (await n(`SELECT count(*)::int AS n FROM blocked_attempts b WHERE b.organization_id = ANY($1) AND b.kind = 'app' AND ${app('b.target')}`, [orgs]))
    );
  });
  if (protectedRows) throw new Error(`seed privacy check failed: ${protectedRows} rows mention a protected resource`);
}

export async function seedFamilies(deps: Deps, app: FastifyInstance): Promise<SeededFamilies> {
  if (process.env.NODE_ENV === 'production') throw new Error('The seed refuses to run in production');
  const m = await upsertFamily(deps, MORENOS);
  const l = await upsertFamily(deps, LEES);
  await postWeek(deps, app, m.devices.maya!, MORENO_USAGE.maya);
  await postWeek(deps, app, m.devices.sam!, MORENO_USAGE.sam);
  await postWeek(deps, app, l.devices.ada!, MORENO_USAGE.ada);
  const seeded: SeededFamilies = {
    morenos: {
      ...m,
      parents: { ana: { email: MORENOS.parents[0]!.email, password: SEED_PASSWORD }, marc: { email: MORENOS.parents[1]!.email, password: SEED_PASSWORD } },
    },
    lees: l,
  };
  await assertSeedPrivacy(deps, seeded);
  return seeded;
}
