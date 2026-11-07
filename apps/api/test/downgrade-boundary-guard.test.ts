import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFINER_ALLOWLIST } from '../src/db/definer-allowlist';
import { createPool, withTx, type Pool } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { runApplyPending } from '../src/modules/family/downgrade';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_SYSTEM_DB, login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * Batch 2b gate, lane 1: CR2c-5. The teen boundary (FR-4, 047, 101) may move later only for the
 * change being applied **in this transaction**, and only to that change's own values. The apply
 * runs through the allow-listed definer `rd_apply_pending_change`, which only the worker
 * (`rd_system`) may execute, and only for a change that is due and not yet applied; delivery runs
 * through `rd_deliver_pending_change`. The API's role (`rd_app`) can write neither `applied_at`
 * nor `effective_at` (nor `delivered_at`), so one bug or injection in family-scoped code can't
 * turn a teen detail tier.
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
let env: TestEnv;
let worker: Pool;
let fam: FamilyFixture;
let ana: Client;
let samLaptop: EnrolledDevice;

const SAM = () => fam.children[0]!.id;
const TIA = () => fam.children[1]!.id;
const ZOE = () => fam.children[2]!.id;
const boundary = async (child: string) => (await env.sys.query(`SELECT category_tier_from::text AS d, birth_year FROM child_profiles WHERE user_id = $1`, [child])).rows[0];
/** A transaction as the API (rd_app) in the family's scope. */
const asApp = <T>(fn: (q: import('pg').PoolClient) => Promise<T>) => withScope(fam.orgId, () => withTx(env.deps.pool, fn));
/** A transaction as the worker (rd_system) in the family's scope. */
const asWorker = <T>(fn: (q: import('pg').PoolClient) => Promise<T>) => withScope(fam.orgId, () => withTx(worker, fn));
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code ?? 'error');

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  worker = createPool({ app: TEST_SYSTEM_DB, system: TEST_SYSTEM_DB });
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
      // 16: the boundary (2023-06-01) is long past.
      { name: 'Tia', birthYear: 2010, birthMonth: 6, jurisdiction: 'CA' },
      { name: 'Zoe', birthYear: 2011, birthMonth: 6, jurisdiction: 'CA' },
    ],
  });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
  samLaptop = await connectChildDevice(env, fam, SAM(), { name: 'Sam laptop' });
});
afterAll(async () => {
  await worker.end();
  await env.close();
});

describe('CR2c-5 the override is this transaction’s, for this change’s values', () => {
  it('probe 2: an already-applied change of a teen, named by the API in its own transaction, moves nothing', async () => {
    // A change of Tia's applied months ago (it kept her a teen).
    const old = (
      await env.sys.query(
        `INSERT INTO pending_profile_changes (organization_id, child_id, changes, requested_at, delivered_at, effective_at, applied_at)
         VALUES ($1, $2, '{"birth_year": 2010}', $3, $3, $4, $4) RETURNING id`,
        [fam.orgId, TIA(), new Date(NOW - 200 * DAY).toISOString(), new Date(NOW - 190 * DAY).toISOString()],
      )
    ).rows[0].id as string;
    const before = await boundary(TIA());
    expect(before.d).toBe('2023-06-01');
    await asApp(async (q) => {
      await q.query(`SELECT set_config('rd.downgrade_apply', $1, true)`, [old]);
      await q.query(`UPDATE child_profiles SET birth_year = 2016 WHERE user_id = $1`, [TIA()]);
    });
    expect((await boundary(TIA())).d).toBe('2023-06-01');
  });

  it('even the worker, in a transaction that applied a change, moves the boundary only to that change’s values', async () => {
    const r = await ana.req('PATCH', `/v1/family/children/${ZOE()}`, { birth_year: 2014 });
    expect(r.status).toBe(202);
    const id = r.body.pending_change.id as string;
    await env.sys.query(`UPDATE pending_profile_changes SET delivered_at = $2, effective_at = $2 WHERE id = $1`, [id, new Date(NOW - DAY).toISOString()]);
    const before = (await boundary(ZOE())).d;
    // Applied in this transaction, but the profile is set to a value the change never held.
    await asWorker(async (q) => {
      await q.query(`UPDATE pending_profile_changes SET applied_at = $2, applied_txid = txid_current() WHERE id = $1`, [id, new Date(NOW).toISOString()]);
      await q.query(`SELECT set_config('rd.downgrade_apply', $1, true)`, [id]);
      await q.query(`UPDATE child_profiles SET birth_year = 2016 WHERE user_id = $1`, [ZOE()]);
      throw Object.assign(new Error('rollback'), { rollback: true });
    }).catch((e) => {
      if (!e.rollback) throw e;
    });
    expect((await boundary(ZOE())).d).toBe(before);
    // Rolled back: still open. The worker's job applies it with its own values.
    await env.sys.query(`UPDATE pending_profile_changes SET applied_at = NULL WHERE id = $1`, [id]);
    expect(await runApplyPending({ ...env.deps, pool: worker })).toBe(1);
    expect(await boundary(ZOE())).toEqual({ d: '2027-06-01', birth_year: 2014 });
  });
});

describe('CR2c-5 the API can’t write the dates that decide the apply', () => {
  it('rd_app: no UPDATE of applied_at, effective_at or delivered_at; no INSERT of them; no EXECUTE of the apply definer', async () => {
    const r = await ana.req('PATCH', `/v1/family/children/${SAM()}`, { birth_year: 2014 });
    expect(r.status).toBe(202);
    const id = r.body.pending_change.id as string;
    const t = new Date(NOW - 10 * DAY).toISOString();
    for (const col of ['applied_at', 'effective_at', 'delivered_at', 'applied_txid']) {
      const v = col === 'applied_txid' ? '1' : t;
      expect(await code(asApp((q) => q.query(`UPDATE pending_profile_changes SET ${col} = $2 WHERE id = $1`, [id, v]))), col).toBe('42501');
    }
    expect(
      await code(
        asApp((q) =>
          q.query(`INSERT INTO pending_profile_changes (organization_id, child_id, changes, requested_at, effective_at) VALUES ($1, $2, '{"birth_year": 2016}', $3, $3)`, [
            fam.orgId,
            TIA(),
            t,
          ]),
        ),
      ),
    ).toBe('42501');
    expect(await code(asApp((q) => q.query(`SELECT rd_apply_pending_change($1, $2)`, [id, t])))).toBe('42501');
    // The parent's own path still works: the edit replaced, then withdrawn.
    expect((await ana.req('PATCH', `/v1/family/children/${SAM()}`, { birth_year: 2015 })).status).toBe(202);
    expect((await ana.req('DELETE', `/v1/family/children/${SAM()}/pending-change`)).status).toBe(204);
  });

  it('the apply definer applies only a change that is due and not applied; delivery goes through its own definer', async () => {
    expect(DEFINER_ALLOWLIST.map((d) => d.name)).toEqual(expect.arrayContaining(['rd_apply_pending_change', 'rd_deliver_pending_change']));
    const r = await ana.req('PATCH', `/v1/family/children/${SAM()}`, { birth_year: 2014 });
    const id = r.body.pending_change.id as string;
    const rev = (await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [fam.orgId])).rows[0].policy_revision as number;
    // Not delivered: the worker's definer applies nothing.
    expect((await asWorker((q) => q.query(`SELECT rd_apply_pending_change($1, $2) AS ok`, [id, new Date(NOW + 30 * DAY).toISOString()]))).rows[0].ok).toBe(false);
    env.clock.advance(61_000);
    const beat = { schema: 'heartbeat.v1', minor: 1, capabilities: ['downgrade_notice'], client_version: '0.4.0', applied_policy_revision: rev, revision_floor: rev, extension_state: {}, account_type: 'standard' };
    expect((await deviceInject(env, samLaptop, { method: 'POST', url: '/v1/device/heartbeat', payload: beat })).statusCode).toBe(200);
    const c = (await env.sys.query(`SELECT delivered_at, effective_at FROM pending_profile_changes WHERE id = $1`, [id])).rows[0];
    expect(new Date(c.effective_at).getTime()).toBe(new Date(c.delivered_at).getTime() + 7 * DAY);
    // Due in 7 days: a minute before, nothing; then once.
    const due = new Date(c.effective_at).getTime();
    expect((await asWorker((q) => q.query(`SELECT rd_apply_pending_change($1, $2) AS ok`, [id, new Date(due - 60_000).toISOString()]))).rows[0].ok).toBe(false);
    expect((await asWorker((q) => q.query(`SELECT rd_apply_pending_change($1, $2) AS ok`, [id, new Date(due).toISOString()]))).rows[0].ok).toBe(true);
    expect((await asWorker((q) => q.query(`SELECT rd_apply_pending_change($1, $2) AS ok`, [id, new Date(due).toISOString()]))).rows[0].ok).toBe(false);
    expect(await boundary(SAM())).toEqual({ d: '2027-03-01', birth_year: 2014 });
  });
});
