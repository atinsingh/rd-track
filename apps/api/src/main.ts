import { buildApp } from './app';
import { loadConfig } from './config';
import { createPool } from './db/pool';
import { migrate } from './db/migrate';
import { guardFamilyEmail } from './email/family-guard';
import { createEmailSender } from './email/sender';
import { createObjectStore } from './storage/factory';
import { flushEmf } from './lib/metrics';
import { METRICS_NAMESPACE } from './lib/ops-metrics';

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

// CC-3: the removal-protection default a newly enrolled family device gets, said at startup
// (and whether it was set or fell back to the code default), so a deploy's choice is visible.
app.log.info(
  { removal_protection_default: config.removalProtectionDefault, source: process.env.REMOVAL_PROTECTION_DEFAULT ? 'env' : 'code_default' },
  'removal protection default for new devices',
);
// OK-151: the metrics, as CloudWatch embedded metric format lines on stdout, every minute.
setInterval(() => flushEmf((line) => process.stdout.write(line), { namespace: METRICS_NAMESPACE, at: new Date() }), 60_000).unref();
await app.listen({ port: config.port, host: config.host });
