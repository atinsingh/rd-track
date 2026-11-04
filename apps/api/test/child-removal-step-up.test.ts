import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STEP_UP_MAX_AGE_MS } from '@openkin/contracts';
import { enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type TestEnv } from './helpers';

/**
 * Batch 2b gate, lane 1: CR2c-2. Removing a child releases removal protection on every one of
 * their devices (signed `ended`), so it asks what a removal approval asks (ADR-0016 rev 3,
 * RC14-2): a sign-in within 5 minutes (step-up), and the co-parent is told, with a template that
 * names no child.
 */
let env: TestEnv;
let f: FamilyFixture;
let mac: EnrolledDevice;

const MAYA = () => f.children[0]!.id;
const device = async () => (await env.sys.query(`SELECT lifecycle_state, credential_status FROM devices WHERE id = $1`, [mac.id])).rows[0];

beforeAll(async () => {
  env = await testEnv();
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }],
  });
  mac = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Maya’s MacBook' });
});
afterAll(() => env.close());

describe('CR2c-2 removing a child needs step-up', () => {
  it('a sign-in older than 5 minutes → 403 step_up_required; nothing removed, the device still protected', async () => {
    const ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
    env.clock.advance(STEP_UP_MAX_AGE_MS + 60_000);
    const r = await ana.req('DELETE', `/v1/family/children/${MAYA()}`, { confirm_name: 'Maya' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('step_up_required');
    expect((await ana.get(`/v1/family/children/${MAYA()}`)).status).toBe(200);
    expect(await device()).toEqual({ lifecycle_state: 'active', credential_status: 'active' });
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'child.removed'`)).rows[0].n).toBe(0);
  });

  it('after confirming it is them, the removal goes through; the co-parent is told without the child’s name', async () => {
    const ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
    env.clock.advance(STEP_UP_MAX_AGE_MS + 60_000);
    expect((await ana.post('/v1/auth/step-up', { password: f.parents[0]!.password })).status).toBe(200);
    const r = await ana.req('DELETE', `/v1/family/children/${MAYA()}`, { confirm_name: 'Maya' });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    expect(await device()).toMatchObject({ lifecycle_state: 'ended' });
    const notes = (
      await env.sys.query(`SELECT user_id, kind, category, email_template, title, body, link, ref_type, ref_id FROM notifications WHERE organization_id = $1 AND kind = 'child.removed'`, [f.orgId])
    ).rows;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ user_id: f.parents[1]!.id, category: 'security', email_template: 'child_removed', title: 'notify.family.child_removed.title', ref_type: 'organization', ref_id: f.orgId });
    expect(JSON.stringify(notes[0])).not.toContain('Maya');
    expect(JSON.stringify(notes[0])).not.toContain(MAYA());
    await env.drain();
    const mail = env.email.sent.filter((m) => m.to === f.parents[1]!.email);
    expect(mail.length).toBeGreaterThanOrEqual(1);
    for (const m of mail) expect(JSON.stringify(m)).not.toContain('Maya');
  });
});
