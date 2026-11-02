/**
 * Development seed (OK-119): "The Morenos" and "The Lees", with a week of usage posted through
 * the ingestion route (src/seed/families.ts). Idempotent; refuses to run in production.
 * All passwords are DEMO_PASSWORD.
 */
import { buildApp } from './app';
import { loadConfig } from './config';
import type { Deps } from './context';
import { createPool } from './db/pool';
import { migrate } from './db/migrate';
import { ConsoleEmailSender } from './email/sender';
import { SEED_PASSWORD, seedFamilies } from './seed/families';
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
  const seeded = await seedFamilies(deps, app);
  await app.close();

  console.log(`
Seeded "The Morenos" (${seeded.morenos.orgId}) and "The Lees" (${seeded.lees.orgId}).
Demo sign-ins (password: ${SEED_PASSWORD})
  ana@morenos.example, marc@morenos.example   parents of Maya (12), Leo (9) and Sam (15)
  jin@lees.example                            the second family (isolation tests)
  (set MFA_REQUIRED_FOR_ADMINS=false locally, or enroll TOTP on first sign-in)
`);
  await pool.end();
}

await main();
