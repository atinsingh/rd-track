/**
 * Global setup for the parent web E2E suite (Phase 5).
 *
 * 1. Drops and re-creates a throwaway database (E2E_DATABASE_URL, default `openkin_e2e`).
 * 2. Runs the dev seed (`apps/api/src/seed.ts`): migrations, then "The Morenos" and "The Lees"
 *    with a week of usage posted through the real ingestion route (OK-119).
 * 3. Starts the API (`apps/api/src/main.ts`) on E2E_API_PORT.
 * 4. Builds and starts the parent web app on E2E_WEB_PORT, proxying `/v1/*` to that API.
 *    The production build is the default because `next dev` compiles each route on first hit
 *    (slow, and flaky across three projects in parallel); set E2E_WEB_MODE=dev to use it.
 *
 * The slice-1 exit run (OK-126, ./slice1) reuses this and its helpers, and adds the worker.
 * Set E2E_REUSE_SERVERS=1 to skip all of this and use servers you started yourself.
 * Returns the teardown, which stops both servers.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { API_PORT, DATABASE_URL, ROOT, WEB_PORT } from './env';

const require = createRequire(path.join(ROOT, 'apps/api/package.json'));

export const LOG_DIR = process.env.E2E_LOG_DIR ?? path.join(ROOT, 'tests/e2e/.out');

async function resetDatabase() {
  const { Client } = require('pg') as typeof import('pg');
  const url = new URL(DATABASE_URL);
  const name = url.pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(name) || !/e2e|slice1/.test(name)) {
    throw new Error(`E2E_DATABASE_URL must name a throwaway database containing "e2e" (or "slice1", OK-126) (got "${name}")`);
  }
  const admin = new URL(DATABASE_URL);
  admin.pathname = '/postgres';
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await c.query(`CREATE DATABASE ${name}`);
  await c.end();
}

export const serverEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_URL,
  PORT: String(API_PORT),
  HOST: '127.0.0.1',
  STORAGE: 'memory',
  EMAIL_PROVIDER: 'console',
  BILLING_PROVIDER: 'manual',
  MFA_REQUIRED_FOR_ADMINS: 'false',
  // Pinned as in every deploy config (code counsel v1.2 CC-3).
  REMOVAL_PROTECTION_DEFAULT: 'on',
  // Every test signs in through the form; three projects in parallel exceed the default 10/min.
  AUTH_RATE_LIMIT_PER_MINUTE: '1000',
  PUBLIC_API_URL: `http://127.0.0.1:${API_PORT}`,
  PUBLIC_WEB_URL: `http://127.0.0.1:${WEB_PORT}`,
});

export function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, label: string) {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8' });
  fs.writeFileSync(path.join(LOG_DIR, `${label}.log`), `${r.stdout ?? ''}\n${r.stderr ?? ''}`);
  if (r.status !== 0) throw new Error(`${label} failed (exit ${r.status}); see ${LOG_DIR}/${label}.log\n${(r.stderr || r.stdout || '').slice(-2000)}`);
}

export function start(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, label: string): ChildProcess {
  const out = fs.openSync(path.join(LOG_DIR, `${label}.log`), 'w');
  // Own process group, so teardown stops npx and everything under it.
  return spawn(cmd, args, { cwd, env, stdio: ['ignore', out, out], detached: true });
}

export async function waitFor(url: string, label: string, child: ChildProcess, timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`${label} exited with ${child.exitCode}; see ${LOG_DIR}/${label}.log`);
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${label} did not answer ${url} within ${timeoutMs / 1000}s; see ${LOG_DIR}/${label}.log`);
}

export function stop(child: ChildProcess | undefined) {
  if (!child?.pid || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // already gone
  }
}

export default async function globalSetup() {
  if (process.env.E2E_REUSE_SERVERS === '1') return;
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const env = serverEnv();
  const api = path.join(ROOT, 'apps/api');
  const web = path.join(ROOT, 'apps/web');
  const npx = os.platform() === 'win32' ? 'npx.cmd' : 'npx';

  await resetDatabase();
  run(npx, ['tsx', 'src/seed.ts'], api, env, 'seed');

  const apiProc = start(npx, ['tsx', 'src/main.ts'], api, env, 'api');
  let webProc: ChildProcess | undefined;
  try {
    await waitFor(`http://127.0.0.1:${API_PORT}/healthz`, 'api', apiProc);
    // The rewrites to the API are baked into the build (apps/web/next.config.ts).
    const webEnv = { ...process.env, API_URL: `http://127.0.0.1:${API_PORT}`, NEXT_TELEMETRY_DISABLED: '1' };
    if (process.env.E2E_WEB_MODE === 'dev') {
      webProc = start(npx, ['next', 'dev', '--hostname', '127.0.0.1', '--port', String(WEB_PORT)], web, webEnv, 'web');
    } else {
      if (process.env.E2E_SKIP_BUILD !== '1') run(npx, ['next', 'build'], web, webEnv, 'web-build');
      webProc = start(npx, ['next', 'start', '--hostname', '127.0.0.1', '--port', String(WEB_PORT)], web, webEnv, 'web');
    }
    await waitFor(`http://127.0.0.1:${WEB_PORT}/login`, 'web', webProc);
  } catch (e) {
    stop(webProc);
    stop(apiProc);
    throw e;
  }

  return async () => {
    stop(webProc);
    stop(apiProc);
  };
}
