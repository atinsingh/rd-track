import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { familiesToRetain } from '../src/modules/retention/service';
import { makeFamily, type FamilyFixture } from './fixtures';
import { testEnv, type TestEnv } from './helpers';

/**
 * Batch 2b gate, code counsel CCc-8: the family paths that read or write the shared
 * `notifications` table by family (retention by age, the answer and expiry's
 * `resolveRequestNotices`, a reopened alert's item, erasure) reach it through an index led by
 * `organization_id` (migration 126, built CONCURRENTLY), never a sequential scan; and
 * `retention.run` visits only the families that have rows past a cutoff.
 * Plan tests in the manner of OK-153's (`EXPLAIN` with sequential scans priced out).
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let c: FamilyFixture;

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 2 }] });
  c = await makeFamily(env.deps, { name: 'The Gamma family', parents: ['Cy'], consent: 'verified', children: [{ name: 'Cal', birthYear: 2016, birthMonth: 2 }] });
});
afterAll(() => env.close());

async function plan(orgId: string, sql: string, args: unknown[]): Promise<string> {
  return withScope(orgId, () =>
    withTx(env.deps.pool, async (tx) => {
      await tx.query('SET LOCAL enable_seqscan = off');
      const r = await tx.query(`EXPLAIN (FORMAT JSON) ${sql}`, args);
      return JSON.stringify(r.rows[0]['QUERY PLAN']);
    }),
  );
}
const noSeqScan = (p: string) => expect(p).not.toMatch(/"Node Type":"Seq Scan"[^}]*"Relation Name":"notifications"/);

describe('CCc-8 the family paths on `notifications` use an index led by the family', () => {
  it('the indexes exist (migration 126), valid', async () => {
    const r = await env.sys.query(
      `SELECT c.relname, i.indisvalid, pg_get_indexdef(i.indexrelid) AS def FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
       WHERE i.indrelid = 'notifications'::regclass AND c.relname IN ('notifications_org_created', 'notifications_ref') ORDER BY c.relname`,
    );
    expect(r.rows.map((x: { relname: string; indisvalid: boolean }) => [x.relname, x.indisvalid])).toEqual([
      ['notifications_org_created', true],
      ['notifications_ref', true],
    ]);
    expect(r.rows[0].def).toMatch(/\(organization_id, created_at\)/);
    expect(r.rows[1].def).toMatch(/\(organization_id, ref_type, ref_id\) WHERE \(ref_id IS NOT NULL\)/);
  });

  it('retention’s delete by age: an index range on (organization_id, created_at)', async () => {
    const p = await plan(a.orgId, `DELETE FROM notifications WHERE organization_id = $1 AND created_at < $2`, [a.orgId, new Date(NOW - 90 * DAY).toISOString()]);
    expect(p).toMatch(/"Index Name":"notifications_org_created"/);
    expect(p).toMatch(/"Index Cond":"[^"]*organization_id/);
    noSeqScan(p);
  });

  it('an answer’s or an expiry’s notices (resolveRequestNotices), and a reopened alert’s item: notifications_ref', async () => {
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    const p1 = await plan(
      a.orgId,
      `UPDATE notifications SET read_at = $3 WHERE organization_id = $1 AND ref_type = 'time_request' AND ref_id = ANY($2::uuid[]) AND read_at IS NULL`,
      [a.orgId, ids, new Date(NOW).toISOString()],
    );
    expect(p1).toMatch(/"Index Name":"notifications_ref"/);
    noSeqScan(p1);
    const p2 = await plan(a.orgId, `UPDATE notifications SET read_at = NULL WHERE organization_id = $1 AND ref_type = 'family_alert' AND ref_id = $2`, [a.orgId, ids[0]]);
    expect(p2).toMatch(/"Index Name":"notifications_ref"/);
    noSeqScan(p2);
  });

  it('erasure’s delete of the child’s notices: by family, through an index', async () => {
    const p = await plan(
      a.orgId,
      `DELETE FROM notifications WHERE organization_id = $1 AND (ref_id = ANY($2::uuid[]) OR link = '/family/children/' || $3)`,
      [a.orgId, [crypto.randomUUID()], a.children[0]!.id],
    );
    expect(p).toMatch(/"Index Cond":"[^"]*organization_id/);
    noSeqScan(p);
  });
});

describe('CCc-8 retention visits only the families with rows to delete', () => {
  it('a family with an expired notification (or alert, or usage day) is selected; a family with nothing old is not', async () => {
    const old = new Date(NOW - 91 * DAY).toISOString();
    await env.sys.query(
      `INSERT INTO notifications (organization_id, user_id, kind, category, title, body, email_template, ref_type, ref_id, created_at)
       VALUES ($1, $2, 'family.alert', 'devices', 'notify.family.needs_attention.title', 'notify.family.needs_attention.body', 'needs_attention', 'family_alert', $3, $4)`,
      [a.orgId, a.parents[0]!.id, crypto.randomUUID(), old],
    );
    await env.sys.query(`INSERT INTO screen_time_days (organization_id, child_id, local_date, minutes) VALUES ($1, $2, $3, 90)`, [b.orgId, b.children[0]!.id, new Date(NOW - 31 * DAY).toISOString().slice(0, 10)]);
    // Gamma: only fresh rows.
    await env.sys.query(`INSERT INTO screen_time_days (organization_id, child_id, local_date, minutes) VALUES ($1, $2, $3, 90)`, [c.orgId, c.children[0]!.id, new Date(NOW - 2 * DAY).toISOString().slice(0, 10)]);
    const ids = await familiesToRetain(env.deps, new Date(NOW));
    expect(ids).toContain(a.orgId);
    expect(ids).toContain(b.orgId);
    expect(ids).not.toContain(c.orgId);
  });
});
