import type { Deps } from '../../context';
import { one, type Queryable } from '../../db/pool';
import { AppError } from '../../lib/errors';
import { metrics } from '../../lib/metrics';

/**
 * One clock for everything the server signs (code counsel v1.2 CC-1; ADR-0016 "Implementation
 * decisions"; arch §16.1 v1.2.5). An approval's `approved_at`, its `removal_allowed_until` and
 * the `issued_at` / `server_time` of every `family-rules.v1` come from the **database** clock,
 * read in the same transaction, never from the clock of whichever API instance happens to
 * serve the call. Two instances whose clocks differ by a few hundred milliseconds then can't
 * sign a document older than the approval it carries (which the device would ignore), and one
 * instance with a wrong clock can't move every device's trusted time forward for good: the
 * signer refuses (503) when its own clock and the database's differ by more than 60 s.
 */

/** The most the API's clock may differ from the database's before the server refuses to sign. */
export const MAX_SIGNER_CLOCK_SKEW_MS = 60_000;

/** The database's clock in this transaction (`clock_timestamp()`: later than any row it can see). */
export async function dbNow(deps: Pick<Deps, 'dbNow'>, q: Queryable): Promise<Date> {
  if (deps.dbNow) return deps.dbNow(q);
  const r = await one<{ now: Date }>(q, 'SELECT clock_timestamp() AS now');
  return new Date(r!.now);
}

/** Where a signature was refused, for the counter's label (no ids). */
export type SigningRoute = 'family_rules' | 'removal_approval' | 'removal_code' | 'removal_started';

/**
 * The time to sign with: the database's, after checking the API's own clock against it. More
 * than 60 s apart (either way) is an error log line, `signer_clock_skew_total{route}` and a
 * 503 `signer_clock_skew`: the device retries later, and nothing is signed with a wrong time.
 */
export async function signingNow(deps: Pick<Deps, 'dbNow' | 'now'>, q: Queryable, route: SigningRoute): Promise<Date> {
  const db = await dbNow(deps, q);
  const skew = deps.now().getTime() - db.getTime();
  // CCb-11 (OK-151): this task's clock against the database's (alarm above 30 s).
  metrics.gauge('app_db_clock_skew_seconds', Math.abs(skew) / 1000);
  if (Math.abs(skew) > MAX_SIGNER_CLOCK_SKEW_MS) {
    metrics.inc('signer_clock_skew_total', { route });
    console.error(JSON.stringify({ level: 'error', msg: 'signer clock skew: refusing to sign', route, skew_ms: skew, max_ms: MAX_SIGNER_CLOCK_SKEW_MS }));
    throw new AppError(503, 'signer_clock_skew', 'The server can’t sign right now. Try again in a minute.');
  }
  return db;
}
