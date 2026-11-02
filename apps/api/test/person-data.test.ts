import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withScope, withSystemScope } from '../src/db/tenant-scope';
import { unzip } from '../src/lib/zip';
import { bucket, enrollDevice, event, login, makeOrg, minutes, sendBatch, testEnv, type Org, type TestEnv } from './helpers';

/** Slice 5c: a person's own data — download it, and have it erased (G18). */

let env: TestEnv;
let org: Org;
let sessionId: string;
let deviceId: string;

const sys = <T>(fn: () => Promise<T>) => withSystemScope('test.fixture', fn);
const count = (sql: string, args: unknown[]) => sys(() => env.deps.pool.query(sql, args)).then((r) => r.rows[0].n as number);

async function screenshot(capturedAt: string) {
  const id = randomUUID();
  const key = `screenshots/${org.id}/${id}.webp`;
  env.store.objects.set(key, { body: Buffer.from('RIFF....WEBP'), contentType: 'image/webp' });
  await sys(() =>
    env.deps.pool.query(
      `INSERT INTO screenshots (id, organization_id, session_id, user_id, device_id, object_key, content_type, status, captured_at, policy_revision, intent_expires_at, retention_after)
       VALUES ($1, $2, $3, $4, $5, $6, 'image/webp', 'stored', $7, 1, $7, '2027-01-01T00:00:00Z')`,
      [id, org.id, sessionId, org.users.emp!.id, deviceId, key, capturedAt],
    ),
  );
  return key;
}

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
  env.clock.t = new Date('2026-11-04T15:00:00Z').getTime();
  org = await makeOrg(env, 'pd');
  const d = await enrollDevice(env, org, 'emp');
  deviceId = d.id;
  sessionId = randomUUID();
  await sendBatch(env, d, [event(d, sessionId, 'session.started.v1', {}, '2026-11-03T14:00:00Z'), ...minutes('2026-11-03T14:00:00Z', 10).map((m) => bucket(d, sessionId, m))]);
  await env.drain();
});

describe('download my data', () => {
  it('holds everything about me, screenshots and who viewed my data included, and nobody else', async () => {
    await screenshot('2026-11-03T14:05:00Z');
    await org.users.manager!.client.get(`/v1/users/${org.users.emp!.id}/sessions?from=2026-11-03T00:00:00Z&to=2026-11-04T00:00:00Z`);
    const r = await org.users.emp!.client.post('/v1/me/data-exports');
    expect(r.status).toBe(201);
    await env.drain();
    const [ready] = (await org.users.emp!.client.get('/v1/me/data-exports')).body.items;
    expect(ready).toMatchObject({ kind: 'person', status: 'ready', subject_user_id: org.users.emp!.id });
    const files = unzip(env.store.objects.get(`data-exports/${org.id}/${r.body.id}.zip`)!.body);
    expect(files.get('activity_buckets.csv')!.toString().trim().split('\r\n')).toHaveLength(11);
    expect([...files.keys()].filter((k) => k.startsWith('screenshots/'))).toHaveLength(1);
    expect(files.get('screenshots.csv')!.toString().split('\r\n')[0]).not.toContain('object_key');
    expect(files.get('audit_logs.csv')!.toString()).toContain(org.users.manager!.id);
    expect(JSON.parse(files.get('profile.json')!.toString())).toMatchObject({ email: 'emp@pd.test', organization: 'pd Inc' });
    // Only mine.
    expect(files.get('work_sessions.csv')!.toString()).not.toContain(org.users.emp2!.id);
    // The admins' list is theirs; mine is mine.
    expect((await org.admin.get('/v1/admin/data-exports')).body.items).toEqual([]);
  });
});

describe('erasure', () => {
  it('waits for another admin; a declined request says why', async () => {
    const mine = await org.admin.post('/v1/me/erasure-request', { reason: 'Testing' });
    expect((await org.admin.post(`/v1/admin/erasure-requests/${mine.body.id}/approve`)).status).toBe(403);

    const r = await org.users.emp!.client.post('/v1/me/erasure-request', { reason: 'Leaving the company' });
    expect(r.body).toMatchObject({ status: 'pending', user_name: 'pd emp', reason: 'Leaving the company' });
    expect((await org.users.emp!.client.post('/v1/me/erasure-request', {})).body.error.code).toBe('erasure_pending');
    const note = (await org.admin.get('/v1/me/notifications')).body.items.find((n: { kind: string }) => n.kind === 'erasure_request');
    expect(note).toMatchObject({ link: '/admin/requests' });
    expect((await org.users.manager!.client.post(`/v1/admin/erasure-requests/${r.body.id}/approve`)).status).toBe(403);
    expect((await org.admin.post(`/v1/admin/erasure-requests/${r.body.id}/decline`, {})).status).toBe(400);
    const declined = await org.admin.post(`/v1/admin/erasure-requests/${r.body.id}/decline`, { reason: 'Payroll for this month is still open.' });
    expect(declined.body).toMatchObject({ status: 'declined', decline_reason: 'Payroll for this month is still open.' });
    const told = (await org.users.emp!.client.get('/v1/me/notifications')).body.items.find((n: { kind: string }) => n.kind === 'erasure_declined');
    expect(told.body).toContain('Payroll for this month is still open.');
  });

});
