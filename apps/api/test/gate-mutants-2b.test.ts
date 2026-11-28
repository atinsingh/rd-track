import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { notify } from '../src/modules/engine/notify';
import { runApplyPending } from '../src/modules/family/downgrade';
import { enrollDevice, makeFamily, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * Batch 2b gate, lane 1: the tests that kill code review 1's surviving mutants.
 * - CR1c-6 (D1): the apply job's per-family select tests `effective_at`, not `delivered_at`
 *   (two held changes in one family, one effective, one delivered yesterday).
 * - CR1c-7 (D4): the hold decision's boundary day: an edit whose new boundary is today keeps the
 *   teen a teen today, so it applies (200), it isn't held.
 * - CR1c-9 (E4b): the erasure deletes the device-category notices `notify` redirected to the
 *   parents with the child's page as their link, whatever they refer to.
 */
const DAY = 86_400_000;
let env: TestEnv;
let fam: FamilyFixture;
let ana: Client;

const SAM = () => fam.children[0]!.id;
const ZOE = () => fam.children[1]!.id;
const LEO = () => fam.children[2]!.id;
const MAYA = () => fam.children[3]!.id;

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = Date.parse('2026-11-02T20:00:00Z');
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
      { name: 'Zoe', birthYear: 2011, birthMonth: 6, jurisdiction: 'CA' },
      { name: 'Leo', birthYear: 2011, birthMonth: 9, jurisdiction: 'CA' },
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA' },
    ],
  });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
});
afterAll(() => env.close());

describe('CR1c-6 the apply job never skips the 7 days, with more than one held change in a family', () => {
  it('Sam’s change is effective, Zoe’s was delivered yesterday: one run applies exactly Sam’s', async () => {
    const now = env.clock.t;
    const held: Record<string, string> = {};
    for (const child of [SAM(), ZOE()]) {
      const r = await ana.req('PATCH', `/v1/family/children/${child}`, { birth_year: 2014 });
      expect(r.status).toBe(202);
      held[child] = r.body.pending_change.id;
    }
    await env.sys.query(`UPDATE pending_profile_changes SET delivered_at = $2, effective_at = $3 WHERE id = $1`, [held[SAM()], new Date(now - 8 * DAY).toISOString(), new Date(now - DAY).toISOString()]);
    await env.sys.query(`UPDATE pending_profile_changes SET delivered_at = $2, effective_at = $3 WHERE id = $1`, [held[ZOE()], new Date(now - DAY).toISOString(), new Date(now + 6 * DAY).toISOString()]);
    expect(await runApplyPending(env.worker)).toBe(1);
    const rows = (await env.sys.query(`SELECT child_id, applied_at FROM pending_profile_changes WHERE id = ANY($1)`, [Object.values(held)])).rows;
    expect(rows.find((r) => r.child_id === SAM())!.applied_at).not.toBeNull();
    expect(rows.find((r) => r.child_id === ZOE())!.applied_at).toBeNull();
    expect((await env.sys.query(`SELECT birth_year FROM child_profiles WHERE user_id = $1`, [ZOE()])).rows[0].birth_year).toBe(2011);
  });
});

describe('CR1c-7 the boundary day of the hold decision', () => {
  it('an edit that puts Leo’s boundary on today’s local date is applied (200), not held', async () => {
    // 1 November 2026, noon in Toronto: the boundary of a child born November 2013 (CA: 13).
    env.clock.t = Date.parse('2026-11-01T16:00:00Z');
    const r = await ana.req('PATCH', `/v1/family/children/${LEO()}`, { birth_year: 2013, birth_month: 11 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ birth_year: 2013, birth_month: 11, pending_change: null });
    // A month later is held.
    const held = await ana.req('PATCH', `/v1/family/children/${LEO()}`, { birth_month: 12 });
    expect(held.status).toBe(202);
  });
});

describe('CR1c-9 the erasure deletes the notices linked to the child’s page', () => {
  it('a device-category notice to the child lands on the parents with the child’s link, and the removal deletes it', async () => {
    await enrollDevice(env.deps, { id: MAYA() });
    const sent = await withScope(fam.orgId, () =>
      withTx(env.deps.pool, (q) =>
        notify(q, fam.orgId, [MAYA()], {
          kind: 'device.permission_missing',
          category: 'devices',
          title: 'device.permission_missing',
          body: 'device.permission_missing',
          emailTemplate: 'needs_attention',
          ref: { type: 'organization', id: fam.orgId },
        }),
      ),
    );
    expect(sent).toBe(2);
    const linked = async () => (await env.sys.query(`SELECT count(*)::int AS n FROM notifications WHERE organization_id = $1 AND link = $2`, [fam.orgId, `/family/children/${MAYA()}`])).rows[0].n;
    expect(await linked()).toBe(2);
    const fresh = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await fresh.req('DELETE', `/v1/family/children/${MAYA()}`, { confirm_name: 'Maya' })).status).toBe(204);
    expect(await linked()).toBe(0);
  });
});
