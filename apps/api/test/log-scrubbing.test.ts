import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type TestEnv } from './helpers';

/**
 * Security §9 / SCR-11 (OK-151 log scrubbing), extended by OK-163a: what the API logs never
 * holds a credential, a cookie, a parent removal code or a removal secret — on success, on a
 * refusal and on a rate limit. The app is built with its production logger, written to memory.
 */
let env: TestEnv;
let app: FastifyInstance;
let f: FamilyFixture;
let d: EnrolledDevice;
const lines: string[] = [];

beforeAll(async () => {
  env = await testEnv({ removalCodeRateLimitPerMinute: 3 });
  const sink = new Writable({
    write(chunk, _enc, done) {
      lines.push(String(chunk));
      done();
    },
  });
  const prev = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = 'trace';
  app = await buildApp(env.deps, { logger: true, logStream: sink });
  if (prev === undefined) delete process.env.LOG_LEVEL;
  else process.env.LOG_LEVEL = prev;
  f = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  d = await enrollDevice(env.deps, f.children[0]!);
});
afterAll(async () => {
  await app.close();
  await env.close();
});

describe('log scrubbing', () => {
  it('never logs a removal code, a removal secret, a device credential or a session cookie', async () => {
    const c = await login(app, f.parents[0]!.email, f.parents[0]!.password);
    const stale = await login(app, f.parents[0]!.email, f.parents[0]!.password);
    const codes: string[] = [];
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await c.post(`/v1/family/devices/${d.id}/removal-code`);
      statuses.push(r.status);
      if (r.status === 200) codes.push(r.body.code, ...(r.body.next ? [r.body.next.code] : []));
    }
    expect(statuses).toEqual([200, 200, 200, 429]); // a success and a rate limit
    env.clock.advance(6 * 60_000);
    expect((await stale.post(`/v1/family/devices/${d.id}/removal-code`)).status).toBe(403); // a refusal
    await app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: { authorization: `Device ${d.credential}` } });
    await app.inject({ method: 'POST', url: '/v1/device/removal-started', headers: { authorization: `Device ${d.credential}` }, payload: { via: 'code', counter: 1 } });

    const log = lines.join('');
    expect(log.length).toBeGreaterThan(0);
    expect(log).toContain('/removal-code'); // the requests were logged, without their secrets
    for (const code of codes) expect(log).not.toContain(code);
    for (const secret of [d.removalSecret.toString('base64'), d.removalSecret.toString('hex'), d.removalSecret.toString('base64url')]) expect(log).not.toContain(secret);
    expect(log).not.toContain(d.credential);
    expect(log).not.toContain(c.cookie.split('=')[1]!);
  });
});
