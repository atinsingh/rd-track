import { createPublicKey, verify } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { FAMILY_EMAIL_TEMPLATE_KEYS, FAMILY_EMAIL_TEMPLATES } from '@openkin/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routeTable } from '../../src/app';
import { familyEmail } from '../../src/email/templates';
import { lang } from '../../src/i18n';
import { MORENO_USAGE, enableSeedTitleRegions, seedFamilies, type SeededFamilies } from '../../src/seed/families';
import { CI_KEY_SET, CI_SIGNING_KEY } from '../fixtures/ci-keys';
import { deviceInject, approveBody, enrollDevice, makeFamily, nextSeq, newFingerprint } from '../fixtures';
import { Client, TEST_DB, login, testEnv, type TestEnv } from '../helpers';

/**
 * The Batch 1 exit test (stories §10.4): one file, run by the `batch1-exit` CI job together
 * with the Rust verifier step. It drives the seeded Moreno family (OK-119) through the four
 * safety-critical server rules — teen category-only, crisis/health exclusion, fail-closed
 * tenancy, no child data in email — plus the consent gate and rules to the device channel.
 *
 * Step 1 writes the envelope the device fetched to `OPENKIN_EXIT_ENVELOPE` (default
 * `apps/api/test/.out/batch1-exit-family-rules.json`); the next CI step runs
 * `cargo test -p rd-agent-core --test family_rules_fixture` on it.
 */

const ENVELOPE_OUT = process.env.OPENKIN_EXIT_ENVELOPE ?? resolve(__dirname, '../.out/batch1-exit-family-rules.json');

let env: TestEnv;
let seeded: SeededFamilies;
let ana: Client;

afterAll(() => env.close());
beforeAll(async () => {
  // Signed with the CI key set, so the Rust verifier can pin the same keys.
  env = await testEnv({ policySigningKey: CI_SIGNING_KEY, syncHoldMs: 5_000 });
  // Monday 26 Oct 2026, 18:00 in Toronto.
  env.clock.t = new Date('2026-10-26T22:00:00Z').getTime();
  // CR2c-3: titles show where Maya's region's flag is on too (the owner sets it, as seed.ts does).
  await enableSeedTitleRegions(TEST_DB);
  seeded = await seedFamilies(env.deps, env.app);
  ana = await login(env.app, seeded.morenos.parents.ana.email, seeded.morenos.parents.ana.password);
});

/** Unsigned: refused before any signature check (consent gate, route audience). */
const device = (credential: string) => ({ authorization: `Device ${credential}` });
/** A seeded family device's call, signed with its key (OK-111, CR2b-3). */
type Dev = Parameters<typeof deviceInject>[1];
const usage = (d: Dev, days: object[]) => deviceInject(env, d, { method: 'POST', url: '/v1/device/usage', payload: { schema: 'usage.v1', seq: nextSeq(), sent_at: env.clock.iso(), days } });
const count = async (sql: string, args: unknown[]) => (await env.sys.query(sql, args)).rows[0].n as number;

describe('Batch 1 exit (§10.4)', () => {
  it('1. rules to the device channel: a parent PUT wakes a held sync within 2 s; the fetched document is signed for the Rust verifier', async () => {
    const maya = seeded.morenos.devices.maya!;
    const rev = (await ana.get('/v1/family/rules')).body.revision;
    const held = deviceInject(env, maya, { method: 'GET', url: `/v1/device/sync?revision=${rev}` });
    await new Promise((r) => setTimeout(r, 100));
    const t0 = Date.now();
    const v = (await ana.get(`/v1/family/children/${seeded.morenos.children.maya}/rules`)).body.version;
    const put = await ana.put(`/v1/family/children/${seeded.morenos.children.maya}/rules`, { rules: { daily_budget: { sat: 200 } }, version: v });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const woke = await held;
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(woke.statusCode).toBe(200);
    expect(JSON.parse(woke.body)).toEqual({ policy_revision: put.body.revision, inbox: false });

    const fetched = await deviceInject(env, maya, { method: 'GET', url: '/v1/device/family-rules' });
    expect(fetched.statusCode).toBe(200);
    const envelope = JSON.parse(fetched.body);
    const payload = JSON.parse(Buffer.from(envelope.payload_b64, 'base64').toString('utf8'));
    expect(payload).toMatchObject({ type: 'family-rules', schema: 'family-rules.v1', revision: put.body.revision, device_id: maya.id });
    expect(payload.rules.daily_budget.sat).toBe(200);
    expect(payload.protected_domains).toContain('kidshelpphone.ca');
    // The same check the agent makes, here in Node; the Rust step repeats it with rd-agent-core.
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(CI_KEY_SET.keys[0]!.public_key, 'base64')]);
    const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    const bytes = Buffer.from(envelope.payload_b64, 'base64');
    expect(verify(null, bytes, key, Buffer.from(envelope.signature_b64, 'base64'))).toBe(true);
    const changed = Buffer.from(bytes);
    const mid = changed.length >> 1;
    changed[mid] = changed[mid]! ^ 0x01;
    expect(verify(null, changed, key, Buffer.from(envelope.signature_b64, 'base64'))).toBe(false);
    mkdirSync(dirname(ENVELOPE_OUT), { recursive: true });
    writeFileSync(ENVELOPE_OUT, `${JSON.stringify({ now: env.clock.iso(), device_id: maya.id, key_set: CI_KEY_SET, envelope }, null, 2)}\n`);
  });

  it('2. teen category-only at ingestion: usage.v1 with apps and sites for Sam stores 0 detail rows', async () => {
    const sam = seeded.morenos.devices.sam!;
    const r = await usage(sam, [
      { local_date: '2026-10-26', total_minutes: 200, categories: [{ category: 'games', minutes: 120 }], apps: [{ app_id: 'com.epicgames.fortnite', name: 'Fortnite', minutes: 120 }], sites: [{ domain: 'reddit.com', minutes: 40, visits: 9 }], blocked: [{ kind: 'site', target: 'adult.example', count: 2 }] },
    ]);
    expect(r.statusCode, r.body).toBe(200);
    const id = seeded.morenos.children.sam;
    for (const t of ['usage_app_days', 'activity_sites', 'video_views']) expect(await count(`SELECT count(*)::int AS n FROM ${t} WHERE child_id = $1`, [id]), t).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM blocked_attempts WHERE child_id = $1 AND target <> '*'`, [id])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM screen_time_days WHERE child_id = $1 AND local_date = '2026-10-26'`, [id])).toBe(1);
  });

  it('3. crisis/health exclusion: kidshelpphone.ca and the seeded sexual-health site store 0 rows; blocking kidshelpphone.ca → 422', async () => {
    const maya = seeded.morenos.devices.maya!;
    expect(MORENO_USAGE.maya.flatMap((d) => (d.sites ?? []).map((s) => s.domain))).toEqual(expect.arrayContaining(['kidshelpphone.ca', 'sexandu.ca']));
    const r = await usage(maya, [
      // A whole-day snapshot (it replaces the seeded day): Minecraft stays on Today.
      { local_date: '2026-10-26', total_minutes: 150, categories: [], apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 60 }], sites: [{ domain: 'kidshelpphone.ca', minutes: 15, visits: 1 }, { domain: 'sexandu.ca', minutes: 5, visits: 1 }, { domain: 'khanacademy.org', minutes: 20, visits: 2 }] },
    ]);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.body).not.toMatch(/kidshelpphone|sexandu/);
    expect(await count(`SELECT count(*)::int AS n FROM activity_sites WHERE domain IN ('kidshelpphone.ca', 'sexandu.ca')`, [])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM blocked_attempts WHERE target IN ('kidshelpphone.ca', 'sexandu.ca')`, [])).toBe(0);
    const v = (await ana.get('/v1/family/rules')).body.version;
    const block = await ana.put('/v1/family/rules', { rules: { web: { blocked_domains: ['kidshelpphone.ca'] } }, version: v });
    expect(block.status).toBe(422);
    expect(block.body.error.code).toBe('protected_resource');
  });

  it('4. Today shaping: category cards for Sam, app cards for Maya', async () => {
    const today = (await ana.get('/v1/family/today')).body;
    const card = (id: string) => today.children.find((c: { child_id: string }) => c.child_id === id);
    const sam = card(seeded.morenos.children.sam!);
    const maya = card(seeded.morenos.children.maya!);
    expect(sam.tier).toBe('category');
    expect(sam).not.toHaveProperty('top_apps');
    expect(sam.categories.length).toBeGreaterThan(0);
    expect(JSON.stringify(sam)).not.toMatch(/Fortnite|Discord|reddit/);
    expect(maya.tier).toBe('detail');
    expect(maya.top_apps.length).toBeGreaterThan(0);
  });

  it('5. consent gate: every device call without consent returns 403', async () => {
    const f = await makeFamily(env.deps, { name: 'No consent yet', children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
    const d = await enrollDevice(env.deps, f.children[0]!);
    const routes = routeTable(env.app).filter((r) => r.auth === 'device' && r.vpc && r.method !== 'HEAD');
    expect(routes.length).toBeGreaterThanOrEqual(4);
    for (const r of routes) {
      const res = await env.app.inject({ method: r.method as 'GET', url: r.url, headers: device(d.credential), ...(r.method === 'POST' ? { payload: {} } : {}) });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(403);
      expect(JSON.parse(res.body).error.code).toBe('consent_required');
    }
  });

  it('6. isolation: every endpoint with another family’s ids → 404; a family device on a Track route → 403 not_available', async () => {
    const lees = seeded.lees;
    const jin = await login(env.app, 'jin@lees.example', seeded.morenos.parents.ana.password);
    const open = JSON.parse((await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: 'Ada’s tablet', os: 'windows', install_fingerprint: newFingerprint() } })).body);
    expect((await jin.post(`/v1/devices/link-requests/${open.request_id}/approve`, approveBody(env.deps, open.request_id, lees.children.ada))).status).toBe(200);
    const jinId = (await env.sys.query(`SELECT id FROM users WHERE email = 'jin@lees.example'`)).rows[0].id;
    const op = await env.sys.query(`INSERT INTO platform_admins (email, display_name, password_hash, mfa_enabled) VALUES ('exit-op@vendor.test', 'Op', 'x', false) RETURNING id`);
    const grant = await env.sys.query(`INSERT INTO support_access_grants (organization_id, platform_admin_id, reason, requested_hours) VALUES ($1, $2, 'help', 4) RETURNING id`, [lees.orgId, op.rows[0].id]);
    const note = await env.sys.query(
      `INSERT INTO notifications (organization_id, user_id, kind, title, body, email_template, ref_type, ref_id)
       VALUES ($1, $2, 'test', 'notify.family.needs_attention.title', 'notify.family.needs_attention.body', 'needs_attention', 'event', $2) RETURNING id`,
      [lees.orgId, jinId],
    );
    // OK-123: an open request from Ada; the answer route takes a request id.
    const req = await env.sys.query(
      `INSERT INTO time_requests (organization_id, child_id, kind, minutes, local_date, created_at, expires_at)
       VALUES ($1, $2, 'more_time', 15, '2026-10-26', now(), now() + interval '1 day') RETURNING id`,
      [lees.orgId, lees.children.ada],
    );
    // OK-128 AC6: a grant Ada has from an approved request (DELETE …/grants/:grantId).
    const g = await env.sys.query(`INSERT INTO rule_grants (organization_id, child_id, kind, target) VALUES ($1, $2, 'domain', 'code.org') RETURNING id`, [
      lees.orgId,
      lees.children.ada,
    ]);
    const ids: Record<string, string> = {
      'grants/:grantId': g.rows[0].id,
      'requests/:id': req.rows[0].id,
      'children/:id': lees.children.ada!,
      'link-requests/:id': open.request_id,
      'support-grants/:id': grant.rows[0].id,
      'notifications/:id': note.rows[0].id,
      // OK-163a: the removal-protection routes take a device id.
      'devices/:id': lees.devices.ada!.id,
    };
    const fill = (url: string) =>
      url.replace(/\/([a-z-]+)\/:([a-z_]+)/gi, (_m, seg: string, param: string) => {
        const v = ids[`${seg}/:${param}`];
        if (!v) throw new Error(`no other-family id for ${seg}/:${param}`);
        return `/${seg}/${v}`;
      });
    const bodies: Record<string, unknown> = {
      'PATCH /v1/family/children/:id': { display_name: 'Renamed' },
      // OK-144a: the other family's child's right name; still 404.
      'DELETE /v1/family/children/:id': { confirm_name: 'Ada' },
      'PUT /v1/family/children/:id/rules': { rules: {}, version: 0 },
      // With the other family's real nonce (OK-109a), so the 404 comes from ownership, not validation.
      'POST /v1/devices/link-requests/:id/approve': approveBody(env.deps, open.request_id, seeded.morenos.children.maya),
      'POST /v1/devices/link-requests/:id/deny': approveBody(env.deps, open.request_id),
      'PUT /v1/family/devices/:id/removal-protection': { state: 'off' },
      'POST /v1/family/requests/:id/answer': { decision: 'approve', minutes: 15 },
    };
    const routes = routeTable(env.app).filter((r) => r.auth === 'user' && /:/.test(r.url) && (r.audience === 'family' || r.audience === 'shared') && r.method !== 'HEAD');
    expect(routes.length).toBeGreaterThanOrEqual(10);
    const failures: string[] = [];
    for (const r of routes) {
      const res = await ana.req(r.method as 'GET', fill(r.url), r.method === 'GET' ? undefined : (bodies[`${r.method} ${r.url}`] ?? {}));
      if (res.status !== 404 || res.body?.error?.code !== 'not_found') failures.push(`${r.method} ${r.url} → ${res.status}`);
    }
    expect(failures).toEqual([]);
    expect((await env.sys.query(`SELECT display_name FROM users WHERE id = $1`, [lees.children.ada])).rows[0].display_name).toBe('Ada');

    for (const [method, url] of [['GET', '/v1/device/policy'], ['POST', '/v1/ingestion/event-batches'], ['GET', '/v1/device/projects'], ['POST', '/v1/sessions']] as const) {
      const res = await env.app.inject({ method, url, headers: device(seeded.morenos.devices.maya!.credential), ...(method === 'POST' ? { payload: {} } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(JSON.parse(res.body).error.code).toBe('not_available');
    }
  });

  it('7. email: every sendable family email, EN and FR, including the deletion certificate, carries no child data', async () => {
    const sendable = FAMILY_EMAIL_TEMPLATE_KEYS.filter((k) => FAMILY_EMAIL_TEMPLATES[k].sendable);
    expect(sendable).toContain('deletion_certificate');
    env.email.sent.length = 0;
    for (const template of sendable) {
      for (const [to, locale] of [
        [seeded.morenos.parents.ana.email, 'en-CA'],
        [seeded.morenos.parents.marc.email, 'fr-CA'],
      ] as const) {
        await env.deps.email.send(
          familyEmail(to, { template, l: lang(locale), webUrl: env.deps.config.webUrl, ...(template === 'deletion_certificate' ? { certificateId: 'cert_00000000-0000-4000-8000-000000000000' as const } : {}) }),
        );
      }
    }
    expect(env.email.sent).toHaveLength(sendable.length * 2);
    const never = [
      'Moreno', 'Maya', 'Leo', 'Sam', 'Ana', 'Marc', 'MacBook', 'Windows laptop', 'Minecraft', 'com.mojang.minecraft', 'Fortnite', 'khanacademy.org', 'youtube.com', 'roblox.com', 'kidshelpphone.ca', 'sexandu.ca', 'games', 'social',
      seeded.morenos.orgId, ...Object.values(seeded.morenos.children), ...Object.values(seeded.morenos.devices).map((d) => d.id),
    ];
    for (const m of env.email.sent) {
      expect(m.fromName).toBe('Openkin');
      for (const part of [m.subject, m.text, m.html ?? '', m.fromName ?? '', m.replyTo ?? '', JSON.stringify(m.tags ?? [])]) {
        for (const s of never) expect(part.includes(s), `${s} in ${m.familyTemplate}`).toBe(false);
      }
    }
  });
});
