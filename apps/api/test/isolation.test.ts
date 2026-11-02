import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routeTable } from '../src/app';
import { enrollDevice, makeFamily, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-101a AC3: one isolation test per family endpoint, generated from Fastify's route table.
 * Ana (family A) calls every parent route that takes an id with family B's ids: each answers
 * 404 `not_found`. A new route with an id parameter inherits a test here, or fails this file
 * until its parameter has an entry in `otherFamilyIds`.
 */
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let ana: Client;
const ids: Record<string, string> = {};

/** Which of family B's ids fills each route parameter, by the path segment before it. */
function fill(url: string): string {
  return url.replace(/\/([a-z-]+)\/:([a-z_]+)/gi, (_m, seg: string, param: string) => {
    const key = `${seg}/:${param}`;
    const v = ids[key];
    if (!v) throw new Error(`No other-family id for ${key} in ${url}: add one to the isolation test`);
    return `/${seg}/${v}`;
  });
}

/** Valid bodies, so a 404 comes from the ownership check and not from validation. */
const BODIES: Record<string, unknown> = {
  'PATCH /v1/family/children/:id': { display_name: 'Renamed' },
  'PUT /v1/family/children/:id/rules': { rules: {}, version: 0 },
  'POST /v1/devices/link-requests/:id/approve': { child_id: '00000000-0000-4000-8000-000000000000' },
};

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 1 }] });
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  const bea = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
  ids['children/:id'] = b.children[0]!.id;
  ids['devices/:id'] = (await enrollDevice(env.deps, { id: b.children[0]!.id })).id;
  // A connection request family B already approved.
  const open = JSON.parse((await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: 'Bo laptop', os: 'macos' } })).body);
  const approved = await bea.post(`/v1/devices/link-requests/${open.request_id}/approve`, { child_id: b.children[0]!.id });
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  ids['link-requests/:id'] = open.request_id;
  // A support request an operator made to family B, and one of Bea's notifications.
  const op = await env.sys.query<{ id: string }>(
    `INSERT INTO platform_admins (email, display_name, password_hash, mfa_enabled) VALUES ('iso-op@vendor.test', 'Op', 'x', false) RETURNING id`,
  );
  const grant = await env.sys.query<{ id: string }>(
    `INSERT INTO support_access_grants (organization_id, platform_admin_id, reason, requested_hours) VALUES ($1, $2, 'help', 4) RETURNING id`,
    [b.orgId, op.rows[0]!.id],
  );
  ids['support-grants/:id'] = grant.rows[0]!.id;
  const note = await env.sys.query<{ id: string }>(
    `INSERT INTO notifications (organization_id, user_id, kind, title, body, email_template, ref_type, ref_id)
     VALUES ($1, $2, 'test', 'notify.family.needs_attention.title', 'notify.family.needs_attention.body', 'needs_attention', 'event', $2) RETURNING id`,
    [b.orgId, b.parents[0]!.id],
  );
  ids['notifications/:id'] = note.rows[0]!.id;
});
afterAll(() => env.close());

describe('OK-101a AC3: cross-family ids answer 404 on every family endpoint', () => {
  it('covers every user-authenticated family or shared route that takes an id', () => {
    const routes = routeTable(env.app).filter((r) => r.auth === 'user' && /:/.test(r.url) && (r.audience === 'family' || r.audience === 'shared'));
    expect(routes.length).toBeGreaterThanOrEqual(7);
    for (const r of routes) expect(() => fill(r.url)).not.toThrow();
  });

  it('answers 404 not_found for each, and changes nothing in the other family', async () => {
    const routes = routeTable(env.app).filter((r) => r.auth === 'user' && /:/.test(r.url) && (r.audience === 'family' || r.audience === 'shared') && r.method !== 'HEAD');
    const failures: string[] = [];
    for (const r of routes) {
      const res = await ana.req(r.method as 'GET', fill(r.url), r.method === 'GET' ? undefined : (BODIES[`${r.method} ${r.url}`] ?? {}));
      if (res.status !== 404 || res.body?.error?.code !== 'not_found') failures.push(`${r.method} ${r.url} → ${res.status} ${JSON.stringify(res.body)}`);
    }
    expect(failures).toEqual([]);
    const still = await env.sys.query(`SELECT display_name FROM users WHERE id = $1`, [b.children[0]!.id]);
    expect(still.rows[0]?.display_name).toBe('Bo');
  });
});
