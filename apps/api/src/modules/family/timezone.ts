import { isKnownTimezone, localDateOf } from '@openkin/contracts';
import type { Deps } from '../../context';
import { withTx } from '../../db/pool';
import { errors } from '../../lib/errors';
import { forEachOrganization } from '../../jobs/system-jobs';
import { bumpRevision } from './revision';

/**
 * A child's time zone is a fixed fact of their day (code counsel Batch 2, CCb-7): the bonus
 * date, a request's `local_date`, the daily count and the agent's midnight all follow it. An
 * edit therefore waits for the **next local midnight of the old zone**: until then the old zone
 * holds, then the new one, so a day is never cut short or counted twice. What was stored with a
 * `local_date` (bonuses, usage, requests) keeps it.
 */

/** The next midnight after `at` in `tz`, as an instant. */
export function nextLocalMidnight(at: Date, tz: string): Date {
  const today = localDateOf(at, tz);
  // Walk forward in 15-minute steps (time zones change on quarter hours) to the first instant
  // whose local date is the next day, then back to the exact minute.
  let t = at.getTime() - (at.getTime() % 60_000) + 60_000;
  const step = 15 * 60_000;
  while (localDateOf(new Date(t), tz) === today) t += step;
  while (localDateOf(new Date(t - 60_000), tz) !== today) t -= 60_000;
  return new Date(t);
}

/** Refuses a zone the runtime doesn't know (the contract checked the form already). */
export function assertTimezone(tz: string): void {
  if (!isKnownTimezone(tz)) throw errors.validation('Unknown time zone');
}

/**
 * System job `family.timezone_change` (every 5 minutes): applies each pending zone whose time
 * has come, clears it and bumps the family's revision so the devices fetch the new zone. One
 * transaction per family, in that family's scope; running it twice applies nothing twice.
 */
export async function runTimezoneChanges(deps: Deps): Promise<number> {
  const now = deps.now().toISOString();
  const due = `SELECT c.organization_id FROM child_profiles c WHERE c.timezone_effective_at <= $1::timestamptz`;
  return forEachOrganization(deps.pool, 'family.timezone_change', `SELECT DISTINCT organization_id FROM (${due}) d`, [now], (orgId) =>
    withTx(deps.pool, async (tx) => {
      const applied = await tx.query(
        `UPDATE users u SET timezone = c.timezone_pending FROM child_profiles c
         WHERE c.user_id = u.id AND c.organization_id = $1 AND c.timezone_effective_at <= $2::timestamptz`,
        [orgId, now],
      );
      await tx.query(`UPDATE child_profiles SET timezone_pending = NULL, timezone_effective_at = NULL WHERE organization_id = $1 AND timezone_effective_at <= $2::timestamptz`, [orgId, now]);
      if (applied.rowCount) await bumpRevision(tx, orgId, 'child');
    }),
    // CCc-10: one family that fails is counted and retried; the others are applied.
    { isolate: true },
  );
}
