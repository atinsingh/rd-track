import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));

/** First line of a migration that must run outside a transaction (CR2-10, migrations/README.md "Locks"). */
export const NO_TRANSACTION_MARKER = '-- migrate: no-transaction';

/**
 * Applies `migrations/NNN_*.sql` in order, each in its own transaction, once. `before` stops at
 * the first file whose name sorts at or after it (migration tests build an older schema). A
 * file whose first line is `-- migrate: no-transaction` runs statement by statement outside a
 * transaction (for `CREATE INDEX CONCURRENTLY`, `VALIDATE CONSTRAINT`), recorded after it
 * succeeds; such a file must be safe to re-run (`IF NOT EXISTS`).
 */
export async function migrate(databaseUrl: string, log: (m: string) => void = console.log, opts: { before?: string; dir?: string } = {}): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const applied = new Set((await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const dir = opts.dir ?? join(here, 'migrations');
    const files = readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
    for (const file of files) {
      if (opts.before && file >= opts.before) break;
      if (applied.has(file)) continue;
      const sql = readFileSync(join(dir, file), 'utf8');
      if (sql.startsWith(NO_TRANSACTION_MARKER)) {
        try {
          // One statement per query: a multi-statement query is an implicit transaction.
          for (const stmt of sql.split(/;\s*(?:\n|$)/).map((x) => x.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean)) await client.query(stmt);
          await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
          log(`applied ${file} (no transaction)`);
        } catch (err) {
          throw new Error(`migration ${file} failed: ${(err as Error).message}`);
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        log(`applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${file} failed: ${(err as Error).message}`);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => undefined);
    await client.end();
  }
}
