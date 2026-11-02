import { buildApp } from './app';
import { loadConfig } from './config';
import { createPool } from './db/pool';
import { migrate } from './db/migrate';
import { guardFamilyEmail } from './email/family-guard';
import { createEmailSender } from './email/sender';
import { createObjectStore } from './storage/factory';

const config = loadConfig();
if (process.env.MIGRATE_ON_START === 'true') await migrate(config.databaseUrl);

// rd_app for every request; rd_system only behind withSystemScope (registered reasons).
const pool = createPool({ app: config.databaseUrl, system: config.systemDatabaseUrl });
// rd_platform for the operator realm (CR2-7).
const platformPool = createPool({ app: config.platformDatabaseUrl, system: config.systemDatabaseUrl });
const app = await buildApp(
  {
    pool,
    platformPool,
    config,
    store: createObjectStore(config),
    // Every email to a family member must be a familyEmail() (OK-159).
    email: guardFamilyEmail(createEmailSender(config), pool),
    now: () => new Date(),
  },
  { logger: true },
);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    await pool.end();
    await platformPool.end();
    process.exit(0);
  });
}

await app.listen({ port: config.port, host: config.host });
