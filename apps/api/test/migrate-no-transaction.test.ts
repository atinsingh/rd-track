import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/db/migrate';
import { TEST_DB } from './helpers';

/**
 * CR2-10: a migration that must not hold a long ACCESS EXCLUSIVE lock on a populated table
 * (CREATE INDEX CONCURRENTLY, VALIDATE CONSTRAINT after NOT VALID) can opt out of the
 * per-file transaction with a first-line marker. See migrations/README.md "Locks".
 */
const DB = 'openkin_test_migrate_nt';
const url = (() => {
  const u = new URL(TEST_DB);
  u.pathname = `/${DB}`;
  return u.toString();
})();
let admin: pg.Client;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: TEST_DB });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
  await admin.query(`CREATE DATABASE ${DB}`);
});
afterAll(async () => {
  await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
  await admin.end();
});

describe('CR2-10 no-transaction migrations', () => {
  it('runs a file marked `-- migrate: no-transaction` outside a transaction, once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    writeFileSync(join(dir, '001_table.sql'), 'CREATE TABLE t (id int, v text);');
    writeFileSync(join(dir, '002_index.sql'), '-- migrate: no-transaction\nCREATE INDEX CONCURRENTLY t_v ON t (v);\n');
    await migrate(url, () => undefined, { dir });
    await migrate(url, () => undefined, { dir });
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      expect((await c.query(`SELECT indexname FROM pg_indexes WHERE tablename = 't'`)).rows).toEqual([{ indexname: 't_v' }]);
      expect((await c.query('SELECT name FROM schema_migrations ORDER BY name')).rows.map((r) => r.name)).toEqual(['001_table.sql', '002_index.sql']);
    } finally {
      await c.end();
    }
  });

  it('a CONCURRENTLY statement without the marker fails (it can’t run in a transaction)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    writeFileSync(join(dir, '003_index.sql'), 'CREATE INDEX CONCURRENTLY t_id ON t (id);\n');
    await expect(migrate(url, () => undefined, { dir })).rejects.toThrow(/003_index.sql/);
  });
});
