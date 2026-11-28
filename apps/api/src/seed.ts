/**
 * Development seed (OK-119, OK-147): "The Morenos" and "The Lees", with a week of usage posted through
 * the ingestion route (src/seed/families.ts). Idempotent; refuses to run in production.
 * All passwords are DEMO_PASSWORD.
 */
import { buildApp } from './app';
import { loadConfig } from './config';
import type { Deps } from './context';
import { createPool } from './db/pool';
import { migrate } from './db/migrate';
import { ConsoleEmailSender } from './email/sender';
import { SEED_PASSWORD, enableSeedTitleRegions, seedFamilies } from './seed/families';
import { MemoryObjectStore } from './storage/object-store';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed a production database.');
  process.exit(1);
}

async function main() {
  const config = loadConfig();
  await migrate(config.databaseUrl, () => undefined);
  const pool = createPool({ app: config.databaseUrl, system: config.systemDatabaseUrl });
  const deps: Deps = { pool, config, store: new MemoryObjectStore(), email: new ConsoleEmailSender(), now: () => new Date() };
  // OK-119: usage goes in through the real ingestion route, so the seed needs the app.
  const app = await buildApp(deps);
  await enableSeedTitleRegions(config.databaseUrl);
  const seeded = await seedFamilies(deps, app);
  await app.close();

  console.log(`
Seeded "The Morenos" (${seeded.morenos.orgId}) and "The Lees" (${seeded.lees.orgId}).
Demo sign-ins (password: ${SEED_PASSWORD})
  ana@morenos.example, marc@morenos.example   parents of Maya (12), Leo (9) and Sam (15)
  jin@lees.example                            the second family (isolation tests)
  luz@garcias.example, linh@nguyens.example,  consent pending, rejected and none (OK-146 states)
  ravi@patels.example
  ola@okafors.example                         Kemi's PC: admin account, Edge extension missing, seen 2 h ago
  (no code needed locally: MFA is off when NODE_ENV=development; elsewhere, enroll TOTP on first sign-in)
`);
  await pool.end();
}

await main();
