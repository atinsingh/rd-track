import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withScope } from '../src/db/tenant-scope';
import { bucket, enrollDevice, event, login, makeOrg, minutes, sendBatch, testEnv, PASSWORD, type Org, type TestEnv } from './helpers';

/** Engine slice 4: the finance role, role homes, invoice payment and delivery, auditor tools. */

let env: TestEnv;
let org: Org;
let finance: Awaited<ReturnType<typeof login>>;
let auditor: Awaited<ReturnType<typeof login>>;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
  env.clock.t = new Date('2026-11-04T15:00:00Z').getTime();
  org = await makeOrg(env, 'ws');
  for (const [key, role] of [['finance', 'finance'], ['auditor', 'auditor']] as const) {
    const r = await org.admin.post('/v1/admin/users', { email: `${key}@ws.test`, display_name: `ws ${key}`, org_role: role, tracking_enabled: false, password: PASSWORD });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }
  finance = await login(env.app, 'finance@ws.test');
  auditor = await login(env.app, 'auditor@ws.test');
});


describe('admin overview', () => {

  it('shows team hours only for teams of five or more', async () => {
    const o = await makeOrg(env, 'ws3');
    const d = await enrollDevice(env, o, 'emp');
    const sid = randomUUID();
    await sendBatch(env, d, [event(d, sid, 'session.started.v1', {}, '2026-11-03T14:00:00Z'), ...minutes('2026-11-03T14:00:00Z', 20).map((m) => bucket(d, sid, m))]);
    await env.drain();
    let week = (await o.admin.get('/v1/admin/overview')).body.week;
    expect(week).toMatchObject({ week: '2026-11-02', tracked_seconds: 1200, people_tracked: 1 });
    expect(week.teams).toEqual([{ id: o.teamId, name: 'ws3 Team', members: 3, tracked_seconds: null }]);
    for (const n of ['a', 'b']) {
      const u = await o.admin.post('/v1/admin/users', { email: `${n}@ws3.test`, display_name: n, password: PASSWORD });
      await o.admin.post(`/v1/admin/teams/${o.teamId}/members`, { user_id: u.body.user.id, role: 'member' });
    }
    week = (await o.admin.get('/v1/admin/overview')).body.week;
    expect(week.teams[0]).toMatchObject({ members: 5, tracked_seconds: 1200 });
    const people = (await o.admin.get('/v1/admin/overview')).body.people;
    expect(people).toMatchObject({ active: 6, invited: 0 });
    expect(people.without_reviewer).toBeGreaterThanOrEqual(1);
  });
});

describe('auditor tools', () => {
  it('filters by whose data it was, lists names only, and exports CSV that is itself audited', async () => {
    const empId = org.users.emp!.id;
    await org.users.manager!.client.get(`/v1/users/${empId}/sessions?from=2026-11-01T00:00:00Z&to=2026-11-05T00:00:00Z`);
    const about = (await auditor.get(`/v1/audit-events?subject_id=${empId}`)).body.items as { target_user_id: string }[];
    expect(about.length).toBeGreaterThan(0);
    expect(about.every((e) => e.target_user_id === empId)).toBe(true);

    const people = (await auditor.get('/v1/audit-events/people')).body.items as Record<string, unknown>[];
    expect(people.find((p) => p.id === empId)).toEqual({ id: empId, display_name: 'ws emp', status: 'active' });
    expect(people.every((p) => !('email' in p))).toBe(true);
    expect((await org.users.emp!.client.get('/v1/audit-events/people')).status).toBe(403);

    const raw = await env.app.inject({ method: 'GET', url: `/v1/audit-events/export?subject_id=${empId}`, headers: { cookie: auditor.cookie } });
    expect(raw.statusCode).toBe(200);
    expect(raw.headers['content-type']).toMatch(/text\/csv/);
    expect(raw.headers['x-rd-truncated']).toBe('0');
    expect(raw.body.split(/\r?\n/)[0]).toBe('time_utc,actor_type,actor,actor_id,action,target_type,target_id,about_user_id,result,request_id');
    expect((await auditor.get('/v1/audit-events?action=audit.export')).body.items[0]).toMatchObject({ action: 'audit.export' });
  });
});

describe('getting the agent', () => {
  it('lists installers only once they are published', async () => {
    const { agentDownloads } = await import('../src/modules/workspaces-routes');
    expect(agentDownloads({ baseUrl: null, version: null })).toEqual({ available: false, version: null, files: [], extensions: [] });
    const d = agentDownloads({ baseUrl: 'https://github.com/atinsingh/openkin/releases/download/agent-v0.2.0', version: '0.2.0' });
    expect(d.files.map((f) => f.url)).toEqual([
      'https://github.com/atinsingh/openkin/releases/download/agent-v0.2.0/Openkin_0.2.0_universal.dmg',
      'https://github.com/atinsingh/openkin/releases/download/agent-v0.2.0/Openkin_0.2.0_x64-setup.exe',
      'https://github.com/atinsingh/openkin/releases/download/agent-v0.2.0/Openkin_0.2.0_x64_en-US.msi',
    ]);
    expect((await org.users.emp!.client.get('/v1/agent/downloads')).body).toMatchObject({ available: false });
  });

});
