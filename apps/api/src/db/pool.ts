import pg from 'pg';
import { NO_SCOPE, currentScope, isSystemScope, tenantScope } from './tenant-scope';

// Return timestamptz as ISO strings and bigint/count as numbers; we never exceed 2^53.
pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, (v) => new Date(v).toISOString());
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

/** Anything that can run a query: the pool or a transaction client. */
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
}

export interface PoolOptions {
  /** The API's role (`rd_app`), or the worker's (`rd_system`) for tenant work. */
  app: string;
  /** The `rd_system` connection, reached only through withSystemScope. */
  system?: string;
  max?: number;
}

/** The SQL that pins a unit of work to a scope, transaction-locally (OK-101a AC4). */
function scopeSql(client: pg.PoolClient, scope: string): string {
  return `SELECT set_config('rd.org_id', ${client.escapeLiteral(scope)}, true)`;
}

/**
 * Two pg pools behind one interface. Every query runs in a transaction whose first statement
 * sets `rd.org_id` with `set_config(…, true)`, so the scope ends with the transaction and a
 * pooled connection never carries it to the next unit of work (and RDS Proxy can multiplex).
 * The system scope '*' runs on the `rd_system` pool; without one it is refused.
 */
export class Pool implements Queryable {
  private readonly app: pg.Pool;
  private readonly system: pg.Pool | null;
  constructor(opts: PoolOptions) {
    const max = opts.max ?? Number(process.env.DB_POOL_MAX ?? 10);
    this.app = new pg.Pool({ connectionString: opts.app, max });
    this.system = opts.system ? new pg.Pool({ connectionString: opts.system, max: Math.max(2, Math.ceil(max / 2)) }) : null;
  }

  private pick(scope: string): pg.Pool {
    if (!isSystemScope(scope)) return this.app;
    if (!this.system) throw new Error('The system scope needs the rd_system connection, which this process does not have');
    return this.system;
  }

  /**
   * A client in a transaction pinned to the current scope; the caller commits or rolls back.
   * `repeatable read` gives the whole unit of work one snapshot (CR1-2: the signed payload).
   */
  async begin(isolation?: Isolation): Promise<pg.PoolClient> {
    const scope = currentScope();
    const client = await this.pick(scope).connect();
    try {
      await client.query(`BEGIN${isolation === 'repeatable read' ? ' ISOLATION LEVEL REPEATABLE READ' : ''}; ${scopeSql(client, scope)}`);
    } catch (err) {
      client.release(err as Error);
      throw err;
    }
    return client;
  }

  // Same default row type as pg.Pool, so callers can read ad-hoc columns.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async query<R extends pg.QueryResultRow = any>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>> {
    const client = await this.begin();
    try {
      const r = await client.query<R>(text, values);
      await client.query('COMMIT');
      return r;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async end(): Promise<void> {
    await Promise.all([this.app.end(), this.system?.end()]);
  }
}

export function createPool(opts: PoolOptions | string): Pool {
  return new Pool(typeof opts === 'string' ? { app: opts } : opts);
}

export type Isolation = 'read committed' | 'repeatable read';

/** Run `fn` in a transaction; commits on success, rolls back on throw. */
export async function withTx<T>(pool: Pool, fn: (tx: pg.PoolClient) => Promise<T>, opts: { isolation?: Isolation } = {}): Promise<T> {
  const client = await pool.begin(opts.isolation);
  try {
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Narrows an open transaction, and the rest of this unit of work, to one organization. Only
 * for a public or system path that has just proven which organization it acts for (a verified
 * secret returned by an allow-listed definer function, or a new organization's own id); never
 * to widen a scope. ADR-0014 "public writes".
 */
export async function enterScope(tx: Queryable, org: string): Promise<void> {
  if (tx instanceof Pool) throw new Error('enterScope needs a transaction client (withTx)');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(org)) throw new Error('enterScope takes an organization id');
  const store = tenantScope.getStore();
  if (!store) throw new Error('enterScope outside a scope');
  if (store.org !== NO_SCOPE && store.org !== org && !isSystemScope(store.org)) throw new Error('enterScope cannot move from one organization to another');
  await tx.query(`SELECT set_config('rd.org_id', $1, true)`, [org]);
  store.org = org;
}

export async function one<R extends pg.QueryResultRow>(q: Queryable, text: string, values?: unknown[]): Promise<R | null> {
  const r = await q.query<R>(text, values);
  return r.rows[0] ?? null;
}

export async function many<R extends pg.QueryResultRow>(q: Queryable, text: string, values?: unknown[]): Promise<R[]> {
  return (await q.query<R>(text, values)).rows;
}
