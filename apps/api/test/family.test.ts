import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notify } from '../src/modules/engine/notify';
import { routineAt } from '../src/modules/family/service';
import { hashPassword } from '../src/lib/crypto';
import { approveBody, newFingerprint } from './fixtures';
import { Client, PASSWORD, deviceReq, enrollDevice, login, newDeviceKey, makeOrg, testEnv, type Device, type Org, type TestEnv } from './helpers';

/** Family (docs/design/08-family-plan.md, phase 1): children, rules, today, transparency, devices. */

let env: TestEnv;
let business: Org;
let parent: Client;
let familyId: string;
let parentId: string;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
  business = await makeOrg(env, 'biz');
  // A family signs up itself.
  const res = await env.app.inject({
    method: 'POST',
    url: '/v1/signup',
    payload: { org_name: 'The Moreno family', display_name: 'Ana Moreno', email: 'ana@family.test', password: 'a-long-enough-password', accept_terms: true, kind: 'family' },
  });
  expect(res.statusCode).toBe(202);
  const mail = env.email.sent.at(-1)!;
  expect(mail.subject).toBe('Confirm your Clearkin account');
  const token = /token=([A-Za-z0-9_-]+)/.exec(mail.text)![1]!;
  const verified = await env.app.inject({ method: 'POST', url: '/v1/signup/verify', payload: { token } });
  expect(verified.statusCode).toBe(201);
  parent = new Client(env.app, String(verified.headers['set-cookie']).split(';')[0]!);
  const me = (await parent.get('/v1/me')).body;
  familyId = me.organization.id;
  parentId = me.user.id;
  // The family lives in Toronto.
  await env.sys.query(`UPDATE users SET timezone = 'America/Toronto' WHERE id = $1`, [parentId]);
  // OK-108: devices connect only once a parent's consent is verified (the methods are E3).
  await env.sys.query(`INSERT INTO family_consent_records (organization_id, parent_id, method, status, verified_at) VALUES ($1, $2, 'seeded', 'verified', now())`, [familyId, parentId]);
});

/** The family's audit log, newest first (the audit-events route is a business route, OK-102). */
async function auditOf(action: string) {
  return (
    await env.sys.query(
      `SELECT action, target_user_id, metadata FROM audit_logs WHERE organization_id = $1 AND action = $2 ORDER BY created_at DESC, id DESC`,
      [familyId, action],
    )
  ).rows;
}

const maya = { display_name: 'Maya', birth_year: 2014, birth_month: 5, region: 'CA-QC', color: 'amber' };
const leo = { display_name: 'Leo', birth_year: 2017, birth_month: 9, region: 'CA-QC', color: 'teal' };

/** OK-112: a PUT names the document's version it started from; these tests always start from the latest. */
async function putRules(url: string, rules: object) {
  const version = (await parent.get(url)).body.version;
  return parent.put(url, { rules, version });
}

async function addChild(body: object = maya) {
  const r = await parent.post('/v1/family/children', body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string; age: number; teen: boolean; adult_on: string };
}

/** Connects a computer for a child the way a parent does: sign in, confirm for the child. */
async function connectForChild(childId: string, name = 'Maya’s laptop'): Promise<Device> {
  const open = JSON.parse(
    (await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: name, os: 'macos', install_fingerprint: newFingerprint() } })).body,
  );
  expect((await parent.post(`/v1/devices/link-requests/${open.request_id}/approve`, approveBody(env.deps, open.request_id, childId))).body).toEqual({ status: 'approved' });
  const tok = JSON.parse(
    (await env.app.inject({ method: 'POST', url: `/v1/devices/link-requests/${open.request_id}/token`, payload: { poll_secret: open.poll_secret } })).body,
  );
  // OK-111: a family device enrols with its own key and signs its calls (deviceReq does).
  const { deviceKey, device_public_key } = newDeviceKey();
  const res = await env.app.inject({
    method: 'POST',
    url: '/v1/devices/enroll',
    payload: { code: tok.enrollment_code, device_name: name, os: 'macos', os_version: '15.6', agent_version: '0.2.0', device_public_key },
  });
  expect(res.statusCode, res.body).toBe(201);
  const b = JSON.parse(res.body);
  return { id: b.device_id, credential: b.device_credential, userId: b.user_id, orgId: b.organization_id, seq: 0, publicKeyB64: b.policy_signing_key.public_key_b64, deviceKey };
}

describe('family signup', () => {
  it('creates a family on the Family plan, with a parent who isn’t tracked', async () => {
    const me = (await parent.get('/v1/me')).body;
    expect(me.organization).toMatchObject({ name: 'The Moreno family', kind: 'family', plan: 'family', license: 'active' });
    expect(me.user).toMatchObject({ org_role: 'org_admin', tracking_enabled: false });
    // Never a Pro trial: no workforce entitlements at all.
    expect(me.entitlements).toEqual([]);
    const sub = (await parent.get('/v1/billing/subscription')).body;
    expect(sub).toMatchObject({ plan: 'family', status: 'active', entitlements: [] });
    expect((await business.admin.get('/v1/me')).body.organization.kind).toBe('business');
  });

  it('keeps families on the Family plan', async () => {
    const r = await parent.post('/v1/billing/plan', { plan: 'pro', seats: 2 });
    expect(r.status).toBe(403);
    // OK-102: billing plans are a business route; a family credential never reaches it.
    expect(r.body.error.code).toBe('not_available');
  });
});

describe('children', () => {
  it('adds, lists and edits children, with their age and teen status', async () => {
    const m = await addChild();
    // 26 Oct 2026: Maya is 12, a teen in Québec only at 14.
    expect(m).toMatchObject({ age: 12, teen: false, adult_on: '2032-05-01', devices: 0 });
    const list = (await parent.get('/v1/family/children')).body.items;
    expect(list.map((c: { display_name: string }) => c.display_name)).toContain('Maya');
    const edited = await parent.req('PATCH', `/v1/family/children/${m.id}`, { region: 'CA', birth_year: 2013 });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ age: 13, teen: true, region: 'CA' });
    // Children are not people in the workforce sense, and the workforce directory isn't for families (OK-102).
    expect((await parent.get('/v1/admin/users')).body.error.code).toBe('not_available');
    const audit = await auditOf('child.edited');
    expect(audit[0].metadata).toMatchObject({ fields: ['birth_year', 'region'] });
  });

  it('is for children only, and at most five', async () => {
    const adult = await parent.post('/v1/family/children', { ...maya, display_name: 'Grown', birth_year: 2008, birth_month: 10 });
    expect(adult.status).toBe(422);
    expect(adult.body.error.code).toBe('adult');
    const n = (await parent.get('/v1/family/children')).body.items.length;
    for (let i = n; i < 5; i++) await addChild({ ...leo, display_name: `Kid ${i}` });
    const full = await parent.post('/v1/family/children', leo);
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe('family_full');
    // Make room again for the rest of the file.
    for (const c of (await parent.get('/v1/family/children')).body.items.filter((c: { display_name: string }) => c.display_name.startsWith('Kid ')))
      expect((await parent.req('DELETE', `/v1/family/children/${c.id}`, { confirm_name: c.display_name })).status).toBe(204);
  });

  it('is only for a family’s parents', async () => {
    const biz = await business.admin.get('/v1/family/children');
    expect(biz.status).toBe(403);
    expect(biz.body.error.code).toBe('not_family');
    // Someone in the family who isn't a parent (an admin role) is refused too.
    const u = await env.sys.query(
      `INSERT INTO users (organization_id, email, display_name, password_hash, org_role, tracking_enabled) VALUES ($1, 'aunt@family.test', 'Aunt', $2, 'employee', false) RETURNING id`,
      [familyId, await hashPassword(PASSWORD)],
    );
    expect(u.rowCount).toBe(1);
    const aunt = await login(env.app, 'aunt@family.test');
    const r = await aunt.get('/v1/family/children');
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('forbidden');
  });

  it('never lets a child sign in, and never emails or notifies them', async () => {
    const c = await addChild({ ...leo, display_name: 'Nina' });
    const row = (await env.sys.query('SELECT email, password_hash FROM users WHERE id = $1', [c.id])).rows[0];
    expect(row).toEqual({ email: `child-${c.id}@family.invalid`, password_hash: null });
    // A password can't even be set for a child: the database refuses it (OK-104, ADR-0013)…
    await expect(env.sys.query('UPDATE users SET password_hash = $2 WHERE id = $1', [c.id, await hashPassword(PASSWORD)])).rejects.toThrow(
      /users_child_no_login_no_tracking/,
    );
    // …and signing in as a child is refused.
    const res = await env.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: row.email, password: PASSWORD } });
    expect(res.statusCode).toBe(401);
    const before = env.email.sent.length;
    await env.app.inject({ method: 'POST', url: '/v1/auth/password-reset', payload: { email: row.email } });
    await env.deps.email.send({ to: row.email, subject: 'x', text: 'y' });
    expect(env.email.sent.length).toBe(before);

    // A notice about a child's computer goes to the parents, linking to the child; anything else is dropped.
    // OK-107: a family notice carries a template and a reference, and stores no text (never the child's name).
    const ref = { type: 'device', id: c.id };
    const n1 = await notify(env.sys, familyId, [c.id], { kind: 'device_stale', category: 'devices', title: 'Nina’s laptop stopped syncing', body: '', emailTemplate: 'needs_attention', ref });
    expect(n1).toBe(1);
    const mine = (await env.sys.query(`SELECT user_id, link, title FROM notifications WHERE kind = 'device_stale' AND organization_id = $1`, [familyId])).rows;
    expect(mine).toEqual([{ user_id: parentId, link: `/family/children/${c.id}`, title: 'notify.family.needs_attention.title' }]);
    expect(await notify(env.sys, familyId, [c.id], { kind: 'todo', category: 'my_requests', title: 'For a child', body: '', emailTemplate: 'needs_attention', ref })).toBe(0);
    // Without a template a family notice is refused outright.
    await expect(notify(env.sys, familyId, [parentId], { kind: 'todo', category: 'my_requests', title: 'For a parent', body: '' })).rejects.toThrow(/family_notification_needs_template/);
    await env.drain();
    expect(env.email.sent.some((m) => m.to.endsWith('@family.invalid'))).toBe(false);
    await parent.req('DELETE', `/v1/family/children/${c.id}`, { confirm_name: 'Nina' });
  });
});

describe('rules', () => {
  let child: { id: string };
  beforeAll(async () => {
    child = (await parent.get('/v1/family/children')).body.items.find((c: { display_name: string }) => c.display_name === 'Maya');
  });

  it('starts from the defaults, then the family’s document, then the child’s', async () => {
    const empty = (await parent.get('/v1/family/rules')).body;
    expect(empty).toMatchObject({ child_id: null, document: {}, updated_at: null });
    expect(empty.sources['web.blocked_domains']).toBe('default');
    const rev0 = empty.revision;

    const fam = await putRules('/v1/family/rules', { blocked_apps: ['com.roblox.client'], allow_requests: false });
    expect(fam.status, JSON.stringify(fam.body)).toBe(200);
    expect(fam.body.revision).toBe(rev0 + 1);
    expect(fam.body.sources).toMatchObject({ blocked_apps: 'family', allow_requests: 'family', 'web.block_adult': 'default' });

    const own = await putRules(`/v1/family/children/${child.id}/rules`, { blocked_apps: [] });
    expect(own.status).toBe(200);
    expect(own.body.document).toEqual({ blocked_apps: [] });
    expect(own.body.resolved.blocked_apps).toEqual([]);
    expect(own.body.resolved.allow_requests).toBe(false);
    expect(own.body.sources).toMatchObject({ blocked_apps: 'child', allow_requests: 'family' });
    expect(own.body.revision).toBe(rev0 + 2);

    const bad = await putRules('/v1/family/rules', { screenshots: true });
    expect(bad.status).toBe(400);
    const audit = await auditOf('family.rules_changed');
    expect(audit[0].metadata).toMatchObject({ fields: ['blocked_apps'], scope: 'child' });
    expect(JSON.stringify(audit)).not.toContain('roblox');
  });

  it('works out the routine in force, across midnight', () => {
    const bedtime = { id: 'bedtime', kind: 'bedtime' as const, name: 'Bedtime', days: ['fri' as const], start: '21:00', end: '07:00', allow_apps: [] };
    expect(routineAt([bedtime], '2026-10-30', 'fri', 22 * 60)).toMatchObject({ endDate: '2026-10-31', endMinutes: 420 });
    expect(routineAt([bedtime], '2026-10-31', 'sat', 6 * 60)).toMatchObject({ endDate: '2026-10-31', endMinutes: 420 });
    expect(routineAt([bedtime], '2026-10-31', 'sat', 22 * 60)).toBeNull();
    expect(routineAt([bedtime], '2026-10-30', 'fri', 20 * 60)).toBeNull();
  });
});

describe('today, transparency and the child’s computer', () => {
  let child: { id: string };
  let dev: Device;
  beforeAll(async () => {
    child = (await parent.get('/v1/family/children')).body.items.find((c: { display_name: string }) => c.display_name === 'Maya');
    dev = await connectForChild(child.id);
  });

  it('connects a computer for the child the parent chose', async () => {
    expect(dev.userId).toBe(child.id);
    const log = await auditOf('device.link_approved');
    expect(log[0]).toMatchObject({ target_user_id: child.id });
    expect(log[0].metadata).toMatchObject({ for_child: true });

    const open = async () =>
      JSON.parse((await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: 'X', os: 'windows', install_fingerprint: newFingerprint() } })).body).request_id;
    const id1 = await open();
    const noChild = await parent.post(`/v1/devices/link-requests/${id1}/approve`, approveBody(env.deps, id1));
    expect(noChild.status).toBe(422);
    expect(noChild.body.error.code).toBe('child_required');
    const id2 = await open();
    const notOurs = await parent.post(`/v1/devices/link-requests/${id2}/approve`, approveBody(env.deps, id2, business.users.emp!.id));
    expect(notOurs.status).toBe(404);
    const id3 = await open();
    const biz = await business.users.emp!.client.post(`/v1/devices/link-requests/${id3}/approve`, approveBody(env.deps, id3, child.id));
    expect(biz.status).toBe(422);
    expect(biz.body.error.code).toBe('not_family');
  });

  it('shows today’s screen time against the budget, the routine now and the devices', async () => {
    // 01:30 on Tuesday 27 Oct in Toronto (EDT): bedtime runs until 07:00.
    env.clock.t = new Date('2026-10-27T05:30:00Z').getTime();
    parent = await login(env.app, 'ana@family.test', 'a-long-enough-password');
    await putRules('/v1/family/rules', {
      routines: [{ id: 'bedtime', kind: 'bedtime', name: 'Bedtime', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '21:00', end: '07:00', allow_apps: [] }],
      daily_budget: { mon: 60, tue: 90, wed: 60, thu: 60, fri: 120, sat: 180, sun: 180 },
      // A PUT replaces the whole document: keep what the family set before.
      blocked_apps: ['com.roblox.client'],
      allow_requests: false,
    });
    // OK-120: usage arrives as usage.v1 from the child's computer; Today is one call for every child.
    const up = await deviceReq(env, dev, 'POST', '/v1/device/usage', {
      schema: 'usage.v1',
      seq: 1,
      sent_at: '2026-10-27T05:30:00Z',
      days: [
        { local_date: '2026-10-26', total_minutes: 20, categories: [{ category: 'games', minutes: 20 }] }, // yesterday, local: not today
        { local_date: '2026-10-27', total_minutes: 40, categories: [{ category: 'games', minutes: 30 }, { category: 'browsing', minutes: 10 }], apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 30 }, { app_id: 'com.google.chrome', name: 'Chrome', minutes: 10 }] },
      ],
    });
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    await env.sys.query('UPDATE devices SET last_seen_at = $2 WHERE id = $1', [dev.id, '2026-10-27T05:28:00Z']);

    const all = (await parent.get('/v1/family/today')).body;
    const t = all.children.find((c: { child_id: string }) => c.child_id === child.id);
    // Maya is 13 in Canada after the edit above: her card has categories, never apps (FR-5).
    expect(t).toMatchObject({
      tier: 'category',
      child_id: child.id,
      date: '2026-10-27',
      used_minutes: 40,
      budget: { weekday: 'tue', minutes: 90, bonus_minutes: 0 },
      categories: [
        { category: 'games', minutes: 30 },
        { category: 'browsing', minutes: 10 },
      ],
      state: 'routine',
      routine: { name: 'Bedtime', until: '2026-10-27T11:00:00.000Z' },
      paused_until: null,
    });
    expect(t).not.toHaveProperty('top_apps');
    expect(t.devices_line).toEqual([{ device_id: dev.id, name: 'Maya’s laptop', os: 'macos', last_seen_at: '2026-10-27T05:28:00.000Z', online: true }]);
  });

  it('names the built-in bedtime in the reader’s language, from their choice or their browser', async () => {
    const fresh = await addChild({ ...leo, display_name: 'Zoé' });
    // The family document now sets routines; a child-only view of the defaults needs none set.
    const famDoc = (await parent.get('/v1/family/rules')).body.document;
    await putRules('/v1/family/rules', { ...famDoc, routines: undefined });
    const fr = await env.app.inject({
      method: 'GET',
      url: `/v1/family/children/${fresh.id}/rules`,
      headers: { cookie: parent.cookie, 'accept-language': 'fr-CA,fr;q=0.9,en;q=0.5' },
    });
    expect(JSON.parse(fr.body).resolved.routines[0].name).toBe('Coucher');
    expect((await parent.get(`/v1/family/children/${fresh.id}/rules`)).body.resolved.routines[0].name).toBe('Bedtime');
    const t = await env.app.inject({ method: 'GET', url: `/v1/family/children/${fresh.id}/transparency`, headers: { cookie: parent.cookie, 'accept-language': 'fr' } });
    expect(JSON.parse(t.body).never_sees).toContain('Tes messages, tes discussions ou tes courriels.');
    // A language the parent chose wins over the browser's.
    await env.sys.query(`UPDATE users SET locale = 'en-CA' WHERE id = $1`, [parentId]);
    const en = await env.app.inject({ method: 'GET', url: `/v1/family/children/${fresh.id}/transparency`, headers: { cookie: parent.cookie, 'accept-language': 'fr' } });
    expect(JSON.parse(en.body).never_sees).toContain('Your messages, chats or emails.');
    await env.sys.query(`UPDATE users SET locale = NULL WHERE id = $1`, [parentId]);
    await putRules('/v1/family/rules', famDoc);
    await parent.req('DELETE', `/v1/family/children/${fresh.id}`, { confirm_name: 'Zoé' });
  });

  it('tells the child what their parents can and can never see, in the reader’s language', async () => {
    await env.sys.query(`UPDATE users SET locale = 'fr-CA' WHERE id = $1`, [parentId]);
    const t = (await parent.get(`/v1/family/children/${child.id}/transparency`)).body;
    await env.sys.query(`UPDATE users SET locale = NULL WHERE id = $1`, [parentId]);
    expect(t.teen).toBe(true); // 13 in Canada after the edit above
    expect(t.can_see).toContain('Combien de fois quelque chose a été bloqué, par catégorie, jamais ce que c’était.');
    expect(t.never_sees).toContain('Tes messages, tes discussions ou tes courriels.');
    expect(t.never_sees).toContain('Les touches que tu frappes ou ce que tu écris.');
    // Asking for more time is off for this family, so it isn't listed.
    expect(t.can_see.join(' ')).not.toContain('plus de temps');
    expect(t.rules.allow_requests).toBe(false);
  });

  it('never tells a teen their parents see apps: time and blocks by category only (DEF-UAT-01)', async () => {
    // A teen's parents see categories, never apps, sites or videos (PRD §5.9, FR-2, FR-5).
    for (const lang of ['en', 'fr-CA']) {
      const res = await env.app.inject({ method: 'GET', url: `/v1/family/children/${child.id}/transparency`, headers: { cookie: parent.cookie, 'accept-language': lang } });
      const t = JSON.parse(res.body);
      expect(t.teen, lang).toBe(true);
      for (const line of t.can_see as string[]) expect(line, `${lang}: ${line}`).not.toMatch(/\bapps?\b|applications?/i);
      expect(t.can_see.join(' '), lang).toMatch(lang === 'en' ? /by category/ : /par catégorie/);
      expect(t.never_sees, lang).toContain(lang === 'en' ? 'Which apps, websites or videos you use.' : 'Les applications, les sites ou les vidéos que tu utilises.');
    }
  });

  it('gives the child’s computer its rules, signed like a policy', async () => {
    const res = await deviceReq(env, dev, 'GET', '/v1/device/family-rules');
    expect(res.status).toBe(200);
    const payload = Buffer.from(res.body.payload_b64, 'base64');
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(dev.publicKeyB64, 'base64')]);
    const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    expect(verify(null, payload, key, Buffer.from(res.body.signature_b64, 'base64'))).toBe(true);
    const doc = JSON.parse(payload.toString());
    expect(doc).toMatchObject({ organization_id: familyId, child_id: child.id, device_id: dev.id });
    expect(doc.rules.daily_budget.tue).toBe(90);
    expect(doc.revision).toBe((await parent.get('/v1/family/rules')).body.revision);
    // And no Track policy at all: the policy route isn't for families (OK-102; the resolver guard is tested in audiences.test.ts).
    const pol = await deviceReq(env, dev, 'GET', '/v1/device/policy');
    expect(pol.status).toBe(403);
    expect(pol.body.error.code).toBe('not_available');

    business.admin = await login(env.app, 'admin@biz.test');
    const work = await enrollDevice(env, business, 'emp');
    // A workforce computer never reaches a family route: refused at the audience gate (OK-102).
    const workRules = await deviceReq(env, work, 'GET', '/v1/device/family-rules');
    expect(workRules.status).toBe(403);
    expect(workRules.body.error.code).toBe('not_family');
  });

  it('removes a child for good: computers disconnected, data erased', async () => {
    const r = await parent.req('DELETE', `/v1/family/children/${child.id}`, { confirm_name: 'Maya' });
    expect(r).toEqual({ status: 204, body: null });
    const q = (sql: string) => env.sys.query(sql, [child.id]).then((x) => x.rows);
    expect(await q('SELECT count(*)::int AS n FROM app_usage WHERE user_id = $1')).toEqual([{ n: 0 }]);
    expect(await q('SELECT count(*)::int AS n FROM work_sessions WHERE user_id = $1')).toEqual([{ n: 0 }]);
    expect(await q('SELECT count(*)::int AS n FROM child_profiles WHERE user_id = $1')).toEqual([{ n: 0 }]);
    expect(await q('SELECT count(*)::int AS n FROM family_rules WHERE child_user_id = $1')).toEqual([{ n: 0 }]);
    expect(await q(`SELECT credential_status FROM devices WHERE user_id = $1`)).toEqual([{ credential_status: 'revoked' }]);
    expect(await q(`SELECT display_name, status FROM users WHERE id = $1`)).toEqual([{ display_name: 'Erased person', status: 'deactivated' }]);
    expect((await parent.get(`/v1/family/children/${child.id}`)).status).toBe(404);
    // v1.2 review (CR2v-3): the device was ended before the revoke; for 7 days it still fetches a
    // signed lifecycle-only `ended` (no rules), and nothing else.
    expect(await q(`SELECT lifecycle_state, lifecycle_reason FROM devices WHERE user_id = $1`)).toEqual([{ lifecycle_state: 'ended', lifecycle_reason: 'child_removed' }]);
    const ended = await deviceReq(env, dev, 'GET', '/v1/device/family-rules');
    expect(ended.status).toBe(200);
    const signed = JSON.parse(Buffer.from((ended.body as { payload_b64: string }).payload_b64, 'base64').toString('utf8'));
    expect(signed.lifecycle).toEqual({ state: 'ended', reason: 'child_removed' });
    expect(signed).not.toHaveProperty('rules');
    expect((await deviceReq(env, dev, 'GET', '/v1/device/sync?revision=0')).status).toBe(401);
    const removed = await auditOf('child.removed');
    expect(removed.filter((e: { target_user_id: string }) => e.target_user_id === child.id)).toHaveLength(1);
  });
});
