import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { POSTGRES_LOG_SETTINGS } from '../src/db/log-settings';
import { withScope } from '../src/db/tenant-scope';
import { E1_METRICS, recordAlertWritten, runOpsGauges } from '../src/lib/ops-metrics';
import { emfDocuments, metrics } from '../src/lib/metrics';
import { runRequestExpiry } from '../src/modules/requests';
import { runRetention } from '../src/modules/retention/service';
import { runPrivacyCheck } from '../src/modules/privacy/weekly-check';
import { recordTriggerViolation } from '../src/modules/visibility';
import { deviceInject, enrollDevice, makeFamily, nextSeq, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-151 (NFR-23, NFR-4, FR-6; code counsel Batch 2 CCb-11): no child data in the API's logs or
 * in Postgres's, statements logged with placeholders only, request bodies redacted, and the E1
 * metrics emitted in CloudWatch's embedded metric format, each with a Terraform alarm (severity
 * and runbook). The seeded strings are unique to this run.
 */
const REPO = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const tag = randomBytes(4).toString('hex');
const SEEDED = {
  childName: `Zephyrine${tag}`,
  familyName: `Quillfeather${tag}`,
  domain: `zq${tag}.example`,
  title: `Secret video ${tag}`,
  note: `please note ${tag}`,
  app: `com.zq${tag}.app`,
  appName: `Zq App ${tag}`,
};
const PG_LOG = process.env.PG_LOG_FILE ?? '/var/log/postgresql/postgresql-16-main.log';
const pgLogReadable = (() => {
  try {
    return existsSync(PG_LOG) && statSync(PG_LOG).isFile() && (readFileSync(PG_LOG, { encoding: 'utf8', flag: 'r' }).length >= 0);
  } catch {
    return false;
  }
})();
const DB_NAME = new URL(TEST_DB).pathname.slice(1);

let env: TestEnv;
let app: FastifyInstance;
let owner: pg.Client;
let f: FamilyFixture;
let teen: FamilyFixture;
let parent: Client;
let dev: EnrolledDevice;
let pgLogStart = 0;
const lines: string[] = [];

beforeAll(async () => {
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
  // The production statement-logging settings (the Terraform parameter group, AC2), applied to
  // this database, with every statement logged (the worst case): new connections take them.
  for (const [k, v] of Object.entries({ ...POSTGRES_LOG_SETTINGS, log_min_duration_statement: '0' })) await owner.query(`ALTER DATABASE "${DB_NAME}" SET ${k} = '${v}'`);
  if (pgLogReadable) pgLogStart = statSync(PG_LOG).size;
  env = await testEnv();
  const sink = new Writable({
    write(chunk, _enc, done) {
      lines.push(String(chunk));
      done();
    },
  });
  const prev = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = 'trace';
  app = await buildApp(env.deps, { logger: true, logStream: sink });
  if (prev === undefined) delete process.env.LOG_LEVEL;
  else process.env.LOG_LEVEL = prev;
  f = await makeFamily(env.deps, { name: SEEDED.familyName, consent: 'verified' });
  teen = await makeFamily(env.deps, { name: `Teen${tag}`, consent: 'verified', children: [{ name: `Teenager${tag}`, birthYear: 2011, birthMonth: 1 }] });
  parent = await login(app, f.parents[0]!.email, f.parents[0]!.password);
});
afterAll(async () => {
  for (const k of [...Object.keys(POSTGRES_LOG_SETTINGS), 'log_min_duration_statement']) await owner.query(`ALTER DATABASE "${DB_NAME}" RESET ${k}`);
  await owner.end();
  await app.close();
  await env.close();
});

const inject = (d: EnrolledDevice, method: 'GET' | 'POST', url: string, payload?: unknown) => deviceInject({ app, clock: env.clock } as never, d, { method, url, payload });
const usageDay = (local_date: string) => ({
  local_date,
  total_minutes: 60,
  categories: [{ category: 'games', minutes: 40 }],
  apps: [{ app_id: SEEDED.app, name: SEEDED.appName, category: 'games', minutes: 40 }],
  sites: [{ domain: SEEDED.domain, category: 'games', minutes: 10, visits: 2 }],
  videos: [{ title: SEEDED.title, category: 'video', minutes: 5, started_at: '2026-10-26T12:30:00Z' }],
  blocked: [{ kind: 'site', target: SEEDED.domain, count: 1 }],
});

/** The full family flow, through the app with its production logger. */
async function seededFlow() {
  const child = await parent.post('/v1/family/children', { display_name: SEEDED.childName, birth_year: 2015, birth_month: 4, jurisdiction: 'CA' });
  expect(child.status, JSON.stringify(child.body)).toBe(201);
  dev = await enrollDevice(env.deps, { id: child.body.id }, undefined, { name: `${SEEDED.childName}'s laptop` });
  const put = await parent.put(`/v1/family/children/${child.body.id}/rules`, { rules: { web: { blocked_domains: [SEEDED.domain] } }, version: 0 });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
  // Propagation: the device applies the new revision.
  const hb = await inject(dev, 'POST', '/v1/device/heartbeat', { schema: 'heartbeat.v1', client_version: '0.4.0', applied_policy_revision: put.body.revision, revision_floor: 0, extension_state: {}, account_type: 'standard' });
  expect(hb.statusCode, hb.body).toBe(200);
  expect((await inject(dev, 'GET', '/v1/device/family-rules')).statusCode).toBe(200);
  const ask = await inject(dev, 'POST', '/v1/device/requests', { schema: 'device-request.v1', kind: 'unblock_site', target: SEEDED.domain, note: SEEDED.note });
  expect(ask.statusCode, ask.body).toBe(201);
  const again = await inject(dev, 'POST', '/v1/device/requests', { schema: 'device-request.v1', kind: 'more_time', minutes: 15, note: SEEDED.note });
  expect(again.statusCode).toBe(409);
  const answer = await parent.post(`/v1/family/requests/${JSON.parse(ask.body).id}/answer`, { decision: 'approve', note: SEEDED.note });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  expect((await inject(dev, 'GET', '/v1/device/requests')).statusCode).toBe(200);
  const usage = await inject(dev, 'POST', '/v1/device/usage', { schema: 'usage.v1', seq: nextSeq(), sent_at: env.clock.iso(), days: [usageDay('2026-10-26')] });
  expect(usage.statusCode, usage.body).toBe(200);
  // A teen's device sending detail: dropped by the tier filter (counted, never stored).
  const teenDev = await enrollDevice(env.deps, { id: teen.children[0]!.id });
  expect((await inject(teenDev, 'POST', '/v1/device/usage', { schema: 'usage.v1', seq: nextSeq(), sent_at: env.clock.iso(), days: [usageDay('2026-10-26')] })).statusCode).toBe(200);
  // A refused device call: a bad signature, then an unknown credential.
  const bad = await app.inject({ method: 'GET', url: '/v1/device/requests', headers: { authorization: `Device ${dev.credential}`, 'x-ok-sig': `t=${Math.floor(env.clock.t / 1000)},s=${'A'.repeat(86)}==` } });
  expect(bad.statusCode).toBe(401);
  expect((await app.inject({ method: 'GET', url: '/v1/device/requests', headers: { authorization: `Device ${'x'.repeat(43)}` } })).statusCode).toBe(401);
  // A database error whose detail would carry a value (a duplicate grant): never logged.
  await expect(
    withScope(f.orgId, () =>
      env.deps.pool.query(`INSERT INTO rule_grants (organization_id, child_id, kind, target) VALUES ($1, $2, 'domain', $3)`, [f.orgId, child.body.id, SEEDED.domain]),
    ),
  ).rejects.toThrow(/duplicate key/);
  // A query string on a family read.
  expect((await parent.get(`/v1/family/requests?status=open&child=${child.body.id}`)).status).toBe(200);
  return child.body.id as string;
}

let childId = '';
describe('OK-151 AC1, AC3: no child data in the API log', () => {
  it('a full family flow logs no child name, family name, domain, title, note or app; one line per refused device call', async () => {
    childId = await seededFlow();
    const log = lines.join('');
    expect(log).toContain('/v1/family/children'); // the requests were logged
    for (const [what, s] of Object.entries(SEEDED)) expect(log, what).not.toContain(s);
    // Query strings are not logged (a child id or a filter is no one's business in a log).
    expect(log).not.toContain(`child=${childId}`);
    // CCb-11: one structured line per refused device call, with the code and the device id.
    const refused = lines.map((l) => JSON.parse(l)).filter((l) => l.msg === 'device call refused');
    expect(refused.map((l) => l.code).sort()).toEqual(['bad_signature', 'unknown_token']);
    const sig = refused.find((l) => l.code === 'bad_signature');
    expect(sig).toMatchObject({ device_id: dev.id });
    expect(typeof sig.reqId === 'string' || typeof sig.request_id === 'string').toBe(true);
    expect(JSON.stringify(refused)).not.toMatch(/"body"|authorization|x-ok-sig/i);
  });

  it('AC3: bodies are redacted wherever they are logged', async () => {
    lines.length = 0;
    app.log.info({ body: { note: SEEDED.note }, req: { body: { note: SEEDED.note } }, request: { body: SEEDED.note }, payload: SEEDED.note }, 'probe');
    const log = lines.join('');
    expect(log).toContain('probe');
    expect(log).not.toContain(SEEDED.note);
    expect(log).toContain('[redacted]');
  });
});

describe('OK-151 AC1, AC2: the Postgres log', () => {
  it.skipIf(!pgLogReadable)('holds statements with placeholders, no bind parameters and no error details (production settings)', async () => {
    const fd = openSync(PG_LOG, 'r');
    const size = statSync(PG_LOG).size;
    const buf = Buffer.alloc(size - pgLogStart);
    readSync(fd, buf, 0, buf.length, pgLogStart);
    closeSync(fd);
    const text = buf.toString('utf8');
    const mine = text.split('\n').filter((l) => l.includes(`@${DB_NAME} `));
    // The log was captured: our statements (placeholders) and the duplicate-key error.
    expect(mine.some((l) => /duration: .* (execute|statement)/.test(l))).toBe(true);
    expect(mine.some((l) => /ERROR: +duplicate key value/.test(l))).toBe(true);
    expect(mine.some((l) => /INSERT INTO rule_grants .*\$3/.test(l))).toBe(true);
    for (const [what, s] of Object.entries(SEEDED)) expect(text, what).not.toContain(s);
    expect(mine.some((l) => /DETAIL: +(parameters|Key \()/.test(l))).toBe(false);
  });

  it('AC2: the settings are the ones the Terraform parameter group sets', () => {
    expect(POSTGRES_LOG_SETTINGS).toEqual({
      log_statement: 'none',
      log_parameter_max_length: '0',
      log_parameter_max_length_on_error: '0',
      log_error_verbosity: 'terse',
    });
    const tf = readFileSync(resolve(REPO, 'infra/terraform/modules/database/main.tf'), 'utf8');
    const params = Object.fromEntries([...tf.matchAll(/parameter\s*\{\s*name\s*=\s*"([a-z_.]+)"\s*value\s*=\s*"([^"]*)"/g)].map((m) => [m[1], m[2]]));
    for (const [k, v] of Object.entries(POSTGRES_LOG_SETTINGS)) expect(params[k], k).toBe(v);
    // Slow statements are still logged, as text with placeholders.
    expect(tf).toMatch(/name\s*=\s*"log_min_duration_statement"/);
  });
});

describe('OK-151 AC4, CCb-11: the E1 metrics in EMF, each with an alarm', () => {
  let docs: Record<string, unknown>[] = [];
  beforeAll(async () => {
    // What the flow above can't reach: a trigger raise (an API filter bug), a refused email,
    // a consent refusal, the jobs, the alerts hook (OK-133 calls it), the gauges.
    recordTriggerViolation({ code: 'P0001', message: 'teen_detail_forbidden' });
    await env.deps.email.send({ to: f.parents[0]!.email, subject: 'x', text: 'y' }).catch(() => undefined);
    const noConsent = await makeFamily(env.deps, { consent: 'pending', children: [{ name: 'Nc', birthYear: 2015, birthMonth: 1 }] });
    const ncDev = await enrollDevice(env.deps, noConsent.children[0]!);
    expect((await inject(ncDev, 'GET', '/v1/device/requests')).statusCode).toBe(403);
    env.clock.advance(2 * 86_400_000);
    await runRequestExpiry(env.deps);
    await runRetention(env.deps);
    recordAlertWritten('extension_off', { latencySeconds: 42, tamperCase: 'b' });
    await runOpsGauges(env.deps);
    // OK-152: the weekly privacy check's gauge.
    await runPrivacyCheck(env.deps);
    docs = emfDocuments({ namespace: 'Openkin/API', at: env.clock.now() });
  });

  const emitted = (name: string) => docs.filter((d) => ((d._aws as { CloudWatchMetrics: { Metrics: { Name: string }[] }[] }).CloudWatchMetrics[0]!.Metrics).some((m) => m.Name === name));

  it('every E1 metric is emitted, in the embedded metric format, with no ids in its dimensions', () => {
    expect(E1_METRICS.length).toBeGreaterThanOrEqual(20);
    for (const m of E1_METRICS) {
      const d = emitted(m.name);
      expect(d.length, m.name).toBeGreaterThan(0);
      const aws = d[0]!._aws as { Timestamp: number; CloudWatchMetrics: { Namespace: string; Dimensions: string[][] }[] };
      expect(aws.CloudWatchMetrics[0]!.Namespace).toBe('Openkin/API');
      expect(aws.Timestamp).toBe(env.clock.now().getTime());
      for (const dims of aws.CloudWatchMetrics[0]!.Dimensions) for (const k of dims) expect(m.labels, `${m.name} dimension ${k}`).toContain(k);
    }
    // No label value is an id, a name or a domain.
    const values = docs.flatMap((d) => Object.entries(d).filter(([k]) => k !== '_aws' && typeof d[k] === 'string').map(([, v]) => String(v)));
    for (const v of values) expect(v).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|@|\.example|Zephyrine/);
  });

  it('the flow’s own signals have real values: propagation, ask, answer, ingestion, auth refusals', () => {
    const value = (name: string, labels: Record<string, string> = {}) =>
      docs.filter((d) => emitted(name).includes(d) && Object.entries(labels).every(([k, v]) => d[k] === v)).map((d) => d[name]);
    expect(value('rules_propagation_seconds').flat().length).toBeGreaterThan(0);
    expect(value('request_to_notification_seconds').flat().length).toBeGreaterThan(0);
    expect(value('request_to_answer_seconds', { channel: 'app' }).flat().length).toBeGreaterThan(0);
    expect(value('answer_to_device_seconds').flat().length).toBeGreaterThan(0);
    expect(value('device_requests_total', { result: 'created' })).toEqual([1]);
    expect(value('device_requests_total', { result: 'open' })).toEqual([1]);
    expect(value('ingest_days_total', { result: 'accepted' })).toEqual([2]);
    expect(value('ingest_dropped_total', { reason: 'tier' })[0]).toBeGreaterThan(0);
    expect(value('device_auth_refused_total', { code: 'bad_signature' })).toEqual([1]);
    expect(value('device_auth_refused_total', { code: 'unknown_token' })).toEqual([1]);
    expect(value('db_trigger_violations_total', { reason: 'teen_detail_forbidden' })).toEqual([1]);
    expect(value('email_refused_total', { template: 'unregistered' })).toEqual([1]);
    expect(value('consent_gate_refusals_total')[0]).toBeGreaterThan(0);
    expect(value('retention_last_success_timestamp')).toEqual([env.clock.now().getTime() / 1000]);
    expect(value('parent_push_enabled_share', { platform: 'web' })).toEqual([0]);
    expect(value('tamper_alert_latency_seconds', { case: 'b' })).toEqual([[42]]);
    expect(value('alerts_written_total', { kind: 'extension_off' })).toEqual([1]);
  });

  it('a second flush sends counters as deltas (nothing new: zeros), so CloudWatch sums are right', () => {
    const next = emfDocuments({ namespace: 'Openkin/API', at: env.clock.now() });
    const created = next.find((d) => d.result === 'created' && 'device_requests_total' in d);
    expect(created?.device_requests_total).toBe(0);
    metrics.inc('device_requests_total', { result: 'created' });
    expect(emfDocuments({ namespace: 'Openkin/API', at: env.clock.now() }).find((d) => d.result === 'created' && 'device_requests_total' in d)?.device_requests_total).toBe(1);
  });

  it('every alarmed metric has a Terraform alarm with a severity and a runbook that exists', () => {
    const tf = readFileSync(resolve(REPO, 'infra/terraform/modules/monitoring/app-metrics.tf'), 'utf8');
    const entries = [...tf.matchAll(/^\s*([a-z0-9_]+)\s*=\s*\{\s*metric\s*=\s*"([a-z0-9_]+)"(.*)\}\s*$/gm)].map((m) => ({ key: m[1]!, metric: m[2]!, rest: m[3]! }));
    expect(entries.length).toBeGreaterThan(0);
    for (const m of E1_METRICS) {
      const mine = entries.filter((e) => e.metric === m.name);
      expect(mine.length, `${m.name} has an alarm`).toBeGreaterThan(0);
      for (const e of mine) {
        const severity = /severity\s*=\s*"(sev[123])"/.exec(e.rest)?.[1];
        const runbook = /runbook\s*=\s*"([a-z0-9-]+\.md)"/.exec(e.rest)?.[1];
        expect(severity, `${e.key} severity`).toMatch(/^sev[123]$/);
        expect(runbook, `${e.key} runbook`).toBeTruthy();
        expect(existsSync(resolve(REPO, 'docs/runbooks', runbook!)), `${runbook} exists`).toBe(true);
        expect(readFileSync(resolve(REPO, 'docs/runbooks', runbook!), 'utf8')).toContain(m.name);
      }
    }
    // Privacy invariants page (architecture §9: trigger raises and refused emails are Sev-1).
    for (const name of ['db_trigger_violations_total', 'email_refused_total']) {
      expect(entries.filter((e) => e.metric === name).every((e) => /severity\s*=\s*"sev1"/.test(e.rest)), name).toBe(true);
    }
  });
});
