import type { Deps } from '../../context';
import { one, withTx, type Queryable } from '../../db/pool';
import { forEachOrganization } from '../../jobs/system-jobs';

/**
 * The family's policy revision (ADR-0008; CR1-4, CR2-2, counsel F1). Devices order signed
 * documents by `(revision, issued_at)`, so the server may re-issue the same revision with a
 * later `issued_at` (a refresh), and must bump the revision whenever an input of the payload
 * changes: a rules save, a child edit (birth date, jurisdiction, name, colour), a child added
 * or removed, a protected-list edit (a trigger on `protected_resources`, migration 046) and a
 * child reaching the category tier (`runTeenSwitch`). Every bump goes through this helper (or
 * that trigger), which also wakes the family's held syncs at commit.
 */
/**
 * `removal`: a removal approval or protection switch; `lifecycle`: a signed lifecycle change
 * (OK-163a); `consent`: a consent decision, which changes the signed `removal_protection`
 * (RC14-1; DEF-UAT-2G-01); `request`: an approved request, which changes the signed `bonus` or the
 * rules' grants (OK-123).
 */
export type RevisionReason = 'rules' | 'child' | 'teen_switch' | 'removal' | 'lifecycle' | 'consent' | 'request';

export async function bumpRevision(q: Queryable, orgId: string, reason: RevisionReason, at?: Date): Promise<number> {
  const r = await one<{ policy_revision: number }>(q, 'UPDATE organizations SET policy_revision = policy_revision + 1 WHERE id = $1 RETURNING policy_revision', [orgId]);
  // A parent's rules save (OK-156 AC2): the first heartbeat that has applied this revision, or
  // a later one, observes `rules_propagation_seconds` once (devices/heartbeat.ts). `at` is the
  // server time of the save (the database clock, CC-1).
  if (reason === 'rules') {
    await q.query(
      `INSERT INTO policy_revision_saves (organization_id, revision, saved_at, observed_at) VALUES ($1, $2, coalesce($3::timestamptz, clock_timestamp()), NULL)
       ON CONFLICT (organization_id) DO UPDATE SET revision = EXCLUDED.revision, saved_at = EXCLUDED.saved_at, observed_at = NULL`,
      [orgId, r!.policy_revision, at?.toISOString() ?? null],
    );
  }
  await q.query(`SELECT pg_notify('rules_changed', $1)`, [`${orgId}:${r!.policy_revision}`]);
  return r!.policy_revision;
}

/**
 * System job `family.teen_switch` (hourly): a child whose local date has reached
 * `category_tier_from` changes tier with no write at all, so the job bumps the family's
 * revision once per boundary (`child_profiles.tier_revision_from` records it). Returns the
 * number of families bumped.
 */
export async function runTeenSwitch(deps: Deps): Promise<number> {
  const now = deps.now().toISOString();
  const due = `SELECT c.organization_id, c.user_id FROM child_profiles c JOIN users u ON u.id = c.user_id
    WHERE u.status = 'active' AND (($1::timestamptz) AT TIME ZONE coalesce(u.timezone, 'UTC'))::date >= c.category_tier_from
      AND c.tier_revision_from IS DISTINCT FROM c.category_tier_from`;
  return forEachOrganization(deps.pool, 'family.teen_switch', `SELECT DISTINCT organization_id FROM (${due}) d`, [now], (orgId) =>
    withTx(deps.pool, async (tx) => {
      await tx.query(`UPDATE child_profiles c SET tier_revision_from = c.category_tier_from FROM (${due}) d WHERE c.user_id = d.user_id AND d.organization_id = $2`, [now, orgId]);
      await bumpRevision(tx, orgId, 'teen_switch');
    }),
  );
}
