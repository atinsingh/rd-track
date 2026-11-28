import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { ALERT_KINDS, DEVICE_SIGNATURE_HEADER, deviceSignatureBase, deviceSignatureHeader, localDateOf, type AlertKind, type UsageDayV1 } from '@rd/contracts';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import type { Deps, UserActor } from '../context';
import { one, withTx } from '../db/pool';
import { withScope, withSystemScope } from '../db/tenant-scope';
import { childEmail } from '../email/sender';
import { hashPassword, randomToken, sha256Hex } from '../lib/crypto';
import { recordConsent } from '../modules/family-consent';
import { enrolFamilyDevice } from '../modules/family/removal';
import { createOrganization } from '../modules/platform/routes';
import { alertsWriter } from '../modules/alerts';
import { childActivity, childDay, updateChild } from '../modules/family/service';
import { answerRequest, expireRequests } from '../modules/requests';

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
    // OK-147: titles (Maya's flag is on: the seed runs in development only, LQ-2).
    videos: [{ title: i % 2 ? 'How to build a redstone door' : 'Volcanoes for kids', category: 'video', minutes: 8 + i, started_at: '' }],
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
  /** OK-147: a family in each other consent state, and the Okafors' admin-account computer. */
  others: Record<string, SeededFamily>;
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
  /** OK-147: YouTube titles on for this child (LQ-2: off by default; the seed is development only). */
  titles?: boolean;
}

interface FamilySeed {
  slug: string;
  name: string;
  parents: { email: string; name: string }[];
  children: ChildSeed[];
  rules?: { family: object; children: Record<string, object> };
  /** The family's consent (OK-146 states); `verified` when absent, none at all when null. */
  consent?: 'verified' | 'pending' | 'rejected' | null;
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
    { key: 'maya', name: 'Maya', year: 2014, month: 5, jurisdiction: 'CA-QC', locale: 'fr-CA', color: 'amber', device: { name: 'Maya’s MacBook', os: 'macos' }, titles: true },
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

/**
 * OK-147 AC3: a family in each consent state the Connect devices screen shows (OK-146) — the
 * Morenos are `verified` — and AC1's computer on an admin account with a browser extension
 * missing, last seen 2 h ago (the Okafors). Each has a parent and a child.
 */
const OTHERS: Record<string, FamilySeed> = {
  garcias: { slug: 'the-garcias', name: 'The Garcias', consent: 'pending', parents: [{ email: 'luz@garcias.example', name: 'Luz Garcia' }], children: [{ key: 'tomas', name: 'Tomás', year: 2015, month: 7, jurisdiction: 'CA', locale: null, color: 'rose' }] },
  nguyens: { slug: 'the-nguyens', name: 'The Nguyens', consent: 'rejected', parents: [{ email: 'linh@nguyens.example', name: 'Linh Nguyen' }], children: [{ key: 'an', name: 'An', year: 2016, month: 1, jurisdiction: 'CA', locale: null, color: 'lime' }] },
  patels: { slug: 'the-patels', name: 'The Patels', consent: null, parents: [{ email: 'ravi@patels.example', name: 'Ravi Patel' }], children: [{ key: 'isha', name: 'Isha', year: 2014, month: 10, jurisdiction: 'CA', locale: null, color: 'indigo' }] },
  okafors: {
    slug: 'the-okafors',
    name: 'The Okafors',
    parents: [{ email: 'ola@okafors.example', name: 'Ola Okafor' }],
    children: [{ key: 'kemi', name: 'Kemi', year: 2015, month: 3, jurisdiction: 'CA', locale: null, color: 'orange', device: { name: 'Kemi’s family PC', os: 'windows' } }],
  },
};

/**
 * OK-147 with CR2c-3 (LQ-2, FR-43b): titles are stored and shown only where the child's flag AND
 * the region's are on, so the dev seed turns on the flag of Maya's region (CA-QC) as well as hers.
 * `jurisdiction_rules` is written by the owner only (no app role may): the seed's caller passes
 * the owner's connection. Development only (`seed.ts` refuses production); every region's flag
 * stays off by default (NFR-18 (e)).
 */
export const SEED_TITLE_REGIONS = ['CA-QC'] as const;
export async function enableSeedTitleRegions(ownerUrl: string): Promise<void> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query(`UPDATE jurisdiction_rules SET youtube_titles = true WHERE code = ANY($1)`, [[...SEED_TITLE_REGIONS]]);
  } finally {
    await c.end();
  }
}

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
      const consent = spec.consent === undefined ? 'verified' : spec.consent;
      if (consent && !(await one(tx, 'SELECT 1 FROM family_consent_records WHERE organization_id = $1', [orgId]))) {
        await recordConsent(deps, tx, { organizationId: orgId, parentId: holder, method: 'seeded', status: consent, actor: { kind: 'system' } });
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
        if (c.titles) await tx.query('UPDATE child_profiles SET youtube_titles = true WHERE user_id = $1', [child!.id]);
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
  // A video starts at noon UTC of its day (the template leaves the time to the seed).
  const body = {
    schema: 'usage.v1',
    seq: now.getTime(),
    sent_at: now.toISOString(),
    days: days.map((d, i) => ({ ...d, categories: d.categories ?? [], local_date: date(i), ...(d.videos ? { videos: d.videos.map((v) => ({ ...v, started_at: new Date(Math.min(Date.parse(`${date(i)}T16:00:00Z`), now.getTime() - 60_000)).toISOString() })) } : {}) })),
  };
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

/** A signed call of a seeded device through the real route (OK-111 AC2). */
async function deviceCall(app: FastifyInstance, now: Date, device: { credential: string; deviceKey: { privateKey: KeyObject } }, method: 'GET' | 'POST', url: string, body?: unknown) {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const t = Math.floor(now.getTime() / 1000);
  const sig = sign(null, Buffer.from(deviceSignatureBase(method, url, createHash('sha256').update(raw).digest('hex'), t)), device.deviceKey.privateKey).toString('base64');
  return app.inject({
    method,
    url,
    headers: { authorization: `Device ${device.credential}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), [DEVICE_SIGNATURE_HEADER]: deviceSignatureHeader(t, sig) },
    ...(body === undefined ? {} : { payload: raw }),
  });
}

/** A parent of the family as the service sees a signed-in parent. */
async function parentActor(deps: Deps, orgId: string, email: string): Promise<UserActor> {
  const u = (await withScope(orgId, () => one<{ id: string; display_name: string }>(deps.pool, 'SELECT id, display_name FROM users WHERE organization_id = $1 AND email = $2', [orgId, email])))!;
  return { kind: 'user', userId: u.id, organizationId: orgId, orgRole: 'org_admin', displayName: u.display_name, sessionId: 'seed', mfaVerified: true };
}

/**
 * Seed data v2 (OK-147 AC1): the states each E1 board shows, once (a second run adds nothing).
 * The children's asks and the device states go through the real device routes; the parents'
 * answers, views and edits through the services those routes call (the seed has no session).
 * Alerts whose real source is a device event the seed can't stage (a silence, a changed clock,
 * an age notice, …) are written by the one alerts writer, as their sources would.
 */
async function seedStates(deps: Deps, app: FastifyInstance, m: SeededFamily, o: Record<string, SeededFamily>): Promise<void> {
  const now = deps.now();
  const ana = await parentActor(deps, m.orgId, MORENOS.parents[0]!.email);
  const marc = await parentActor(deps, m.orgId, MORENOS.parents[1]!.email);
  const inScope = <T>(org: string, fn: (tx: import('../db/pool').Queryable) => Promise<T>) => withScope(org, () => withTx(deps.pool, fn));
  const ask = async (key: 'maya' | 'sam', body: Record<string, unknown>): Promise<string> => {
    const r = await deviceCall(app, now, m.devices[key]!, 'POST', '/v1/device/requests', { schema: 'device-request.v1', ...body });
    if (r.statusCode !== 201) throw new Error(`seed: ask refused (${r.statusCode} ${r.body})`);
    return JSON.parse(r.body).id as string;
  };

  // Requests: answered (Sam's unblock allowed, Maya's more time not now), one open, one expired.
  let open: string | null = null;
  if (!(await withScope(m.orgId, () => one(deps.pool, 'SELECT 1 FROM time_requests WHERE organization_id = $1 LIMIT 1', [m.orgId])))) {
    // Sam's (a teen's own ask is his to see; Maya's rules stay the document's, which the e2e rules specs compare).
    const unblock = await ask('sam', { kind: 'unblock_site', target: 'code.org', note: 'For my coding project' });
    await inScope(m.orgId, (tx) => answerRequest(deps, tx, ana, unblock, { decision: 'approve' }));
    const later = await ask('maya', { kind: 'more_time', minutes: 60 });
    await inScope(m.orgId, (tx) => answerRequest(deps, tx, marc, later, { decision: 'not_now', note: 'Dinner first' }));
    open = await ask('maya', { kind: 'more_time', minutes: 30, note: 'Finishing my Minecraft build' });
    const unanswered = await ask('sam', { kind: 'more_time', minutes: 15 });
    // Nobody answered in time (FR-36): its time is moved back, then the expiry job's own path.
    await inScope(m.orgId, async (tx) => {
      await tx.query(`UPDATE time_requests SET created_at = $2::timestamptz - interval '31 minutes', expires_at = $2::timestamptz - interval '1 minute' WHERE id = $1`, [unanswered, now.toISOString()]);
      await expireRequests(deps, tx, { orgId: m.orgId, childId: m.children.sam!, now });
    });
  }

  // Alerts of every R1 kind for Maya, Leo and Sam (Leo has no request, so no outcome); a teen's
  // limit is stored in its category form by the writer. Dedupe keys make a second run a no-op.
  // `removal_attempt` (OK-163b) is not seeded: the seed stays as the e2e specs count it.
  const data: Record<Exclude<AlertKind, 'request_outcome' | 'removal_attempt'>, Record<string, unknown>> = {
    limit_reached: { rule_kind: 'app_limit', app: 'com.roblox.client', minutes: 30, category: 'games' },
    device_silent: {},
    device_back: {},
    extension_off: { browser: 'edge', state: 'missing' },
    unsupported_browser: { browser: 'org.mozilla.firefox' },
    admin_account: {},
    clock_changed: { skew_s: 900 },
    age_notice: { notice: 'teen_soon', age: 13 },
    device_reenrolled: { device_name: 'The family PC' },
  };
  await inScope(m.orgId, async (tx) => {
    let k = 0;
    for (const child of ['maya', 'leo', 'sam'] as const) {
      for (const kind of ALERT_KINDS) {
        if (kind === 'request_outcome' || kind === 'removal_attempt') continue;
        await alertsWriter.write(deps, tx, {
          organizationId: m.orgId,
          childId: m.children[child]!,
          deviceId: m.devices[child]?.id ?? null,
          kind,
          data: child === 'sam' && kind === 'limit_reached' ? { rule_kind: 'app_limit', app: 'com.discord', minutes: 60, category: 'communication' } : data[kind],
          // A teen's limit key ends in its category, as the writer's (CR1c-3, migration 125).
          dedupeKey: kind === 'limit_reached' ? `seed:${kind}:${child}:app_limit:${child === 'sam' ? 'communication' : 'games'}` : `seed:${kind}:${child}`,
          // A day back and more, the silences oldest, so a list's first page is not all the seed's.
          at: new Date(now.getTime() - 86_400_000 - (kind === 'device_silent' ? 2 * 86_400_000 : 0) - ++k * 37 * 60_000),
        });
      }
    }
  });

  // The bell (OK-134): the seeded notices are read, but the open request's, so the count is the
  // one a parent would see after catching up (a first run only; a second adds no notice).
  if (open) {
    await inScope(m.orgId, (tx) => tx.query('UPDATE notifications SET read_at = $2 WHERE organization_id = $1 AND read_at IS NULL AND ref_id IS DISTINCT FROM $3::uuid', [m.orgId, now.toISOString(), open]));
  }

  // A pending downgrade for Sam (OK-142a): a birth-year correction that would end his teen tier.
  if (!(await withScope(m.orgId, () => one(deps.pool, 'SELECT 1 FROM pending_profile_changes WHERE child_id = $1', [m.children.sam])))) {
    await inScope(m.orgId, (tx) => updateChild(deps, tx, ana, m.children.sam!, { birth_year: 2014 }));
  }

  // Who looked (OK-132): Ana read Maya's day, Marc Sam's activity (each a view row).
  await inScope(m.orgId, async (tx) => {
    await childDay(deps, tx, ana, m.children.maya!, {});
    await childActivity(deps, tx, marc, m.children.sam!, {});
  });

  // The Okafors' computer: an admin account and Edge's extension missing (its heartbeat), last seen 2 h ago.
  const kemi = o.okafors!.devices.kemi!;
  const hb = await deviceCall(app, now, kemi, 'POST', '/v1/device/heartbeat', {
    schema: 'heartbeat.v1',
    client_version: '0.4.0',
    trigger: 'state_change',
    applied_policy_revision: null,
    revision_floor: null,
    extension_state: { chrome: { state: 'installed_enabled', alive: true }, edge: { state: 'missing', alive: false } },
    account_type: 'admin',
  });
  // A second run's heartbeat may meet the per-minute limit; the state is already stored then.
  if (hb.statusCode !== 200 && hb.statusCode !== 429) throw new Error(`seed: heartbeat refused (${hb.statusCode} ${hb.body})`);
  await withScope(o.okafors!.orgId, () => deps.pool.query('UPDATE devices SET last_seen_at = $2 WHERE id = $1', [kemi.id, new Date(now.getTime() - 2 * 3_600_000).toISOString()]));
}

/**
 * The end-of-seed coverage check (OK-147 AC2): every E1 page has something to show. Throws
 * naming the first state that is missing.
 */
export async function assertSeedCoverage(deps: Pick<Deps, 'pool'>, seeded: SeededFamilies): Promise<void> {
  const m = seeded.morenos;
  const n = async (org: string, sql: string, args: unknown[]) => (await withScope(org, () => one<{ n: number }>(deps.pool, sql, args)))!.n;
  const need = async (what: string, org: string, sql: string, args: unknown[]) => {
    if (!(await n(org, sql, args))) throw new Error(`seed coverage check failed: no ${what}`);
  };
  for (const [kind, status] of [
    ['unblock_site', 'approved'],
    ['more_time', 'not_now'],
    ['more_time', 'open'],
    ['more_time', 'expired'],
  ]) {
    await need(`${status} ${kind} request`, m.orgId, `SELECT count(*)::int AS n FROM time_requests WHERE organization_id = $1 AND kind = $2 AND status = $3`, [m.orgId, kind, status]);
  }
  for (const child of ['maya', 'leo', 'sam']) {
    for (const kind of ALERT_KINDS) {
      if (child === 'leo' && kind === 'request_outcome') continue;
      // Not seeded (OK-163b): the e2e alert lists count the seed's alerts as they are.
      if (kind === 'removal_attempt') continue;
      await need(`${kind} alert for ${child}`, m.orgId, `SELECT count(*)::int AS n FROM family_alerts WHERE child_id = $1 AND kind = $2`, [m.children[child], kind]);
    }
  }
  await need('pending downgrade for Sam', m.orgId, `SELECT count(*)::int AS n FROM pending_profile_changes WHERE child_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL`, [m.children.sam]);
  await need('YouTube title for Maya', m.orgId, `SELECT count(*)::int AS n FROM video_views WHERE child_id = $1`, [m.children.maya]);
  await need('view_log row', m.orgId, `SELECT count(*)::int AS n FROM view_log WHERE organization_id = $1`, [m.orgId]);
  for (const child of ['maya', 'sam']) {
    await need(`usage for ${child}`, m.orgId, `SELECT count(*)::int AS n FROM screen_time_days WHERE child_id = $1`, [m.children[child]]);
  }
  const ok = seeded.others.okafors!;
  await need('admin-account computer', ok.orgId, `SELECT count(*)::int AS n FROM devices WHERE organization_id = $1 AND account_type = 'admin' AND extension_state->'edge'->>'state' = 'missing'`, [ok.orgId]);
  const states = new Set<string>();
  for (const f of [m, seeded.lees, ...Object.values(seeded.others)]) {
    const r = await withScope(f.orgId, () => one<{ status: string }>(deps.pool, `SELECT status FROM family_consent_records WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1`, [f.orgId]));
    states.add(r?.status ?? 'none');
  }
  for (const s of ['none', 'pending', 'rejected', 'verified']) if (!states.has(s)) throw new Error(`seed coverage check failed: no family with consent ${s}`);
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
  const orgs = [m.orgId, seeded.lees.orgId, ...Object.values(seeded.others).map((f) => f.orgId)];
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
  const others: Record<string, SeededFamily> = {};
  for (const [key, spec] of Object.entries(OTHERS)) others[key] = await upsertFamily(deps, spec);
  await seedStates(deps, app, m, others);
  const seeded: SeededFamilies = {
    morenos: {
      ...m,
      parents: { ana: { email: MORENOS.parents[0]!.email, password: SEED_PASSWORD }, marc: { email: MORENOS.parents[1]!.email, password: SEED_PASSWORD } },
    },
    lees: l,
    others,
  };
  await assertSeedPrivacy(deps, seeded);
  await assertSeedCoverage(deps, seeded);
  return seeded;
}
