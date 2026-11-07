import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, routeTable } from '../src/app';
import { withScope } from '../src/db/tenant-scope';
import { resolveFor } from '../src/modules/policy/service';
import { deviceInject, approveBody, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture, newFingerprint } from './fixtures';
import { bucket, enrollDevice as enrollBusinessDevice, login, makeOrg, newDeviceKey, testEnv, type Client, type Device, type Org, type TestEnv } from './helpers';

/**
 * OK-102: a family's credentials reach only the routes built for families (ADR-0014). Every
 * route declares an audience; a family org on any route that is not `family` or `shared` gets
 * 403 `not_available`, before any handler runs.
 */
let env: TestEnv;
let fam: FamilyFixture;
let ana: Client;
let famDevice: EnrolledDevice;
let biz: Org;
let bizDevice: Device;

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, { name: 'The Moreno family', parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' }] });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  famDevice = await enrollDevice(env.deps, { id: fam.children[0]!.id });
  biz = await makeOrg(env, 'aud-biz');
  bizDevice = await enrollBusinessDevice(env, biz, 'emp');
});
afterAll(() => env.close());

const fill = (url: string) => url.replace(/:[a-z_]+/gi, randomUUID()).replace('*', 'x');

async function call(method: string, url: string, who: { cookie?: string; device?: string }, headers: Record<string, string> = {}) {
  const res = await env.app.inject({
    method: method as 'GET',
    url: fill(url),
    headers: { ...(who.cookie ? { cookie: who.cookie } : {}), ...(who.device ? { authorization: `Device ${who.device}` } : {}), ...headers },
    ...(method === 'GET' || method === 'HEAD' ? {} : { payload: {} }),
  });
  let code: string | undefined;
  try {
    code = JSON.parse(res.body)?.error?.code;
  } catch {
    code = undefined;
  }
  return { status: res.statusCode, code, body: res.body };
}

/** What the audience gate decided: refused with a code, or let through to what comes next. */
const outcome = (r: { status: number; code?: string }) => (r.status === 403 && (r.code === 'not_available' || r.code === 'not_family') ? r.code : 'allowed');

describe('OK-102 route audiences', () => {
  it('AC1: a route registered without an audience stops the API from starting, naming the route', async () => {
    const app = await buildApp(env.deps);
    app.get('/test/no-audience', { config: { auth: 'public' } }, async () => ({}));
    await expect(app.ready()).rejects.toThrow(/GET \/test\/no-audience has no audience/);
    await app.close().catch(() => undefined);
  });

  it('every registered route declares one of the five audiences', () => {
    const routes = routeTable(env.app);
    expect(routes.length).toBeGreaterThan(100);
    for (const r of routes) expect(['family', 'business', 'shared', 'platform', 'public'], `${r.method} ${r.url}`).toContain(r.audience);
    // Public routes are unauthenticated; platform routes are the operator console.
    for (const r of routes) {
      if (r.audience === 'public') expect(r.auth, `${r.method} ${r.url}`).toBe('public');
      if (r.audience === 'platform') expect(r.url, `${r.method} ${r.url}`).toMatch(/^\/platform\//);
    }
  });

  it('AC2: route × auth mode × org kind — the committed status table', async () => {
    const table: Record<string, { audience: string; auth: string; family: string; business: string }> = {};
    for (const r of routeTable(env.app)) {
      if (r.method === 'HEAD' || (r.auth !== 'user' && r.auth !== 'device')) continue;
      // Writes go without the CSRF header: an allowed route stops at the CSRF check, so no handler runs.
      const fam = r.auth === 'user' ? await call(r.method, r.url, { cookie: ana.cookie }) : await call(r.method, r.url, { device: famDevice.credential });
      const bus = r.auth === 'user' ? await call(r.method, r.url, { cookie: biz.admin.cookie }) : await call(r.method, r.url, { device: bizDevice.credential });
      table[`${r.method} ${r.url}`] = { audience: r.audience!, auth: r.auth, family: outcome(fam), business: outcome(bus) };
    }
    for (const [k, v] of Object.entries(table)) {
      // A family credential reaches only family and shared routes…
      expect(v.family, k).toBe(v.audience === 'family' || v.audience === 'shared' ? 'allowed' : 'not_available');
      // …and a business credential never reaches a family route.
      expect(v.business, k).toBe(v.audience === 'family' ? 'not_family' : 'allowed');
    }
    const sorted = Object.fromEntries(Object.entries(table).sort(([x], [y]) => x.localeCompare(y)));
    await expect(`${JSON.stringify(sorted, null, 1)}\n`).toMatchFileSnapshot('./snapshots/route-audiences.json');
  });

  it('AC3: a family device on any Track device route gets 403 not_available and nothing is stored', async () => {
    const count = async () =>
      (await env.sys.query(
        `SELECT (SELECT count(*) FROM ingest_events WHERE organization_id = $1) + (SELECT count(*) FROM work_sessions WHERE organization_id = $1)
              + (SELECT count(*) FROM screenshots WHERE organization_id = $1) AS n`,
        [fam.orgId],
      )).rows[0].n;
    const d = { id: famDevice.id, credential: famDevice.credential, userId: famDevice.childId, orgId: famDevice.orgId, seq: 0, publicKeyB64: '' };
    const sid = randomUUID();
    const calls: [string, string, unknown?][] = [
      ['POST', '/v1/ingestion/event-batches', { batch_id: randomUUID(), sent_at: env.clock.iso(), events: [bucket(d, sid, '2026-10-26T12:00:00.000Z')] }],
      ['POST', '/v1/sessions', { session_id: sid, client_started_at: env.clock.iso() }],
      ['POST', `/v1/sessions/${sid}/pause`],
      ['POST', `/v1/sessions/${sid}/resume`],
      ['POST', `/v1/sessions/${sid}/stop`, { reason: 'user' }],
      ['POST', '/v1/screenshots/upload-intents', { session_id: sid, captured_at: env.clock.iso(), content_type: 'image/webp', size_bytes: 1000 }],
      ['POST', '/v1/screenshots/complete', { screenshot_id: randomUUID() }],
      ['GET', '/v1/device/policy'],
      ['GET', '/v1/device/projects'],
      ['GET', '/v1/device/work-limits'],
      ['GET', '/v1/device/schedule-today'],
      ['GET', '/v1/device/update?target=darwin&arch=aarch64&current_version=0.1.0'],
    ];
    const before = await count();
    for (const [method, url, payload] of calls) {
      const res = await env.app.inject({ method: method as 'GET', url, headers: { authorization: `Device ${famDevice.credential}` }, ...(payload ? { payload: payload as object } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(JSON.parse(res.body).error.code, `${method} ${url}`).toBe('not_available');
    }
    expect(await count()).toBe(before);
    expect(before).toBe(0);
    // The family's own device routes still work.
    const rules = await deviceInject(env, famDevice, { method: 'GET', url: '/v1/device/family-rules' });
    expect(rules.statusCode).toBe(200);
  });

  it('AC6: the 403 carries not_available and a catalogue key, in the caller’s language', async () => {
    const en = await env.app.inject({ method: 'GET', url: '/v1/device/policy', headers: { authorization: `Device ${famDevice.credential}`, 'accept-language': 'en-CA' } });
    const fr = await env.app.inject({ method: 'GET', url: '/v1/device/policy', headers: { authorization: `Device ${famDevice.credential}`, 'accept-language': 'fr-CA,fr;q=0.9' } });
    const e = JSON.parse(en.body).error;
    const f = JSON.parse(fr.body).error;
    expect(e).toMatchObject({ code: 'not_available', details: { message_key: 'error.not_available' } });
    expect(f).toMatchObject({ code: 'not_available', details: { message_key: 'error.not_available' } });
    expect(e.message).toBe('This isn’t available for families.');
    expect(f.message).toBe('Cette fonction n’est pas offerte aux familles.');
    // A parent whose own language is French gets French without asking.
    await env.sys.query(`UPDATE users SET locale = 'fr-CA' WHERE id = $1`, [fam.parents[0]!.id]);
    const mine = await ana.get('/v1/admin/users');
    expect(mine.status).toBe(403);
    expect(mine.body.error.message).toBe('Cette fonction n’est pas offerte aux familles.');
    await env.sys.query(`UPDATE users SET locale = NULL WHERE id = $1`, [fam.parents[0]!.id]);
  });
});

describe('OK-102 Track residue guard', () => {
  it('AC4: for a family org the resolver never turns on screenshots, domains or window titles, whatever the plan or input', async () => {
    // A family that somehow has a Pro plan and an organization policy turning everything on.
    await env.sys.query(`UPDATE subscriptions SET plan = 'pro', status = 'active' WHERE organization_id = $1`, [fam.orgId]);
    const p = await env.sys.query<{ id: string }>(
      `INSERT INTO policies (organization_id, scope_type, scope_id, current_version) VALUES ($1, 'organization', $1, 1) RETURNING id`,
      [fam.orgId],
    );
    await env.sys.query(
      `INSERT INTO policy_versions (policy_id, organization_id, version, org_revision, settings, change_note, published_by) VALUES ($1, $2, 1, 1, $3, 'test', $4)`,
      [p.rows[0]!.id, fam.orgId, JSON.stringify({ screenshots: { enabled: true }, apps: { capture_domains: true, capture_window_titles: true } }), fam.parents[0]!.id],
    );
    const r = await withScope(fam.orgId, () => resolveFor(env.deps, env.deps.pool, fam.orgId, fam.children[0]!.id));
    expect(r.settings.screenshots.enabled).toBe(false);
    expect(r.settings.apps.capture_domains).toBe(false);
    expect(r.settings.apps.capture_window_titles).toBe(false);
    await env.sys.query(`DELETE FROM policies WHERE organization_id = $1`, [fam.orgId]);
    await env.sys.query(`UPDATE subscriptions SET plan = 'family' WHERE organization_id = $1`, [fam.orgId]);
  });

  it('AC5: a new child is created with tracking off', async () => {
    const r = await ana.post('/v1/family/children', { display_name: 'Leo', birth_year: 2017, birth_month: 9, region: 'CA', color: 'teal' });
    expect(r.status).toBe(201);
    const u = (await env.sys.query(`SELECT tracking_enabled FROM users WHERE id = $1`, [r.body.id])).rows[0];
    expect(u.tracking_enabled).toBe(false);
  });

  it('AC5: a child with tracking off can still have a computer connected for them', async () => {
    const kid = (await ana.get('/v1/family/children')).body.items.find((c: { display_name: string }) => c.display_name === 'Leo');
    const open = JSON.parse((await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: 'Leo PC', os: 'windows', install_fingerprint: newFingerprint() } })).body);
    expect((await ana.post(`/v1/devices/link-requests/${open.request_id}/approve`, approveBody(env.deps, open.request_id, kid.id))).status).toBe(200);
    const tok = JSON.parse((await env.app.inject({ method: 'POST', url: `/v1/devices/link-requests/${open.request_id}/token`, payload: { poll_secret: open.poll_secret } })).body);
    const res = await env.app.inject({
      method: 'POST',
      url: '/v1/devices/enroll',
      // OK-111: a child's device enrols with its own key.
      payload: { code: tok.enrollment_code, device_name: 'Leo PC', os: 'windows', os_version: '11', agent_version: '0.2.0', device_public_key: newDeviceKey().device_public_key },
    });
    expect(res.statusCode, res.body).toBe(201);
  });
});

describe('OK-102 AC7 auth controls (NFR-8, E1 part)', () => {
  it('the 11th sign-in attempt from one IP within a minute is refused with 429 rate_limited', async () => {
    const strict = await buildApp({ ...env.deps, config: { ...env.deps.config, authRateLimitPerMinute: 10 } });
    try {
      const statuses: number[] = [];
      let last: { error?: { code?: string } } = {};
      for (let i = 0; i < 11; i++) {
        const r = await strict.inject({ method: 'POST', url: '/v1/auth/login', remoteAddress: '203.0.113.9', payload: { email: fam.parents[0]!.email, password: 'wrong-password-x' } });
        statuses.push(r.statusCode);
        last = JSON.parse(r.body);
      }
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses[10]).toBe(429);
      expect(last.error?.code).toBe('rate_limited');
    } finally {
      await strict.close();
    }
  });

  it('a parent’s session cookie is HttpOnly, Secure, SameSite=Lax, and rotated at sign-in', async () => {
    const secure = await buildApp({ ...env.deps, config: { ...env.deps.config, cookieSecure: true } });
    try {
      const first = await secure.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: fam.parents[0]!.email, password: fam.parents[0]!.password } });
      const c1 = String(first.headers['set-cookie']);
      expect(c1).toMatch(/^rd_session=[^;]+;/);
      expect(c1).toMatch(/; HttpOnly/i);
      expect(c1).toMatch(/; Secure/i);
      expect(c1).toMatch(/; SameSite=Lax/i);
      const old = c1.split(';')[0]!;
      // Signing in again from the same browser issues a new cookie and ends the old session.
      const second = await secure.inject({ method: 'POST', url: '/v1/auth/login', headers: { cookie: old }, payload: { email: fam.parents[0]!.email, password: fam.parents[0]!.password } });
      const fresh = String(second.headers['set-cookie']).split(';')[0]!;
      expect(fresh).not.toBe(old);
      expect((await secure.inject({ method: 'GET', url: '/v1/me', headers: { cookie: old } })).statusCode).toBe(401);
      expect((await secure.inject({ method: 'GET', url: '/v1/me', headers: { cookie: fresh } })).statusCode).toBe(200);
    } finally {
      await secure.close();
    }
  });

  it('a write without x-rd-csrf: 1 is refused with 403', async () => {
    const r = await env.app.inject({ method: 'PUT', url: '/v1/family/rules', headers: { cookie: ana.cookie }, payload: { rules: {} } });
    expect(r.statusCode).toBe(403);
    expect(JSON.parse(r.body).error.code).toBe('csrf_failed');
  });
});
