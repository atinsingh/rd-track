import { hostname } from 'node:os';
import { loadConfig } from './config';
import type { Deps } from './context';
import { createPool } from './db/pool';
import { claim, complete, fail } from './jobs/queue';
import { handleJob, scheduleRecurring } from './jobs/runner';
import { guardFamilyEmail } from './email/family-guard';
import { createEmailSender } from './email/sender';
import { createObjectStore } from './storage/factory';
import { flushEmf } from './lib/metrics';
import { METRICS_NAMESPACE, declareE1Metrics } from './lib/ops-metrics';

const config = loadConfig();
// The worker is rd_system: tenant jobs narrow to their organization, system jobs are registered.
const pool = createPool({ app: config.databaseUrl, system: config.databaseUrl });
const deps: Deps = {
  pool,
  config,
  store: createObjectStore(config),
  // Every email to a family member must be a familyEmail() (OK-159).
  email: guardFamilyEmail(createEmailSender(config), pool),
  now: () => new Date(),
};
const workerId = `${hostname()}:${process.pid}`;
let stopping = false;

function log(msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), worker: workerId, msg, ...extra }));
}

async function loop() {
  let lastSchedule = 0;
  while (!stopping) {
    if (Date.now() - lastSchedule > 60_000) {
      await scheduleRecurring(deps).catch((e) => log('schedule failed', { error: (e as Error).message }));
      lastSchedule = Date.now();
    }
    const job = await claim(deps.pool, workerId).catch(() => null);
    if (!job) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    const started = Date.now();
    try {
      await handleJob(deps, job);
      await complete(deps.pool, job.id);
      log('job done', { id: job.id, kind: job.kind, ms: Date.now() - started });
    } catch (err) {
      // Job payloads are ids only; the message never carries tenant content.
      await fail(deps.pool, job, (err as Error).message);
      log('job failed', { id: job.id, kind: job.kind, attempt: job.attempts, error: (err as Error).message });
    }
  }
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    stopping = true;
  });
}

log('worker started');
// OK-151: the jobs' metrics (retention, expiry, gauges) as EMF lines on stdout, every minute.
declareE1Metrics();
setInterval(() => flushEmf((line) => process.stdout.write(line), { namespace: METRICS_NAMESPACE, at: new Date() }), 60_000).unref();
loop()
  .then(() => deps.pool.end())
  .then(() => log('worker stopped'));
