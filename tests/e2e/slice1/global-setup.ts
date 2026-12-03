/**
 * Global setup for the slice-1 exit run (OK-126; stories §3.2 slice 1, §8 sprint 7).
 *
 * 1. Builds the real Rust agent (`cargo build -p rd-agent`), unless E2E_AGENT_BIN names one.
 * 2. Everything the parent web suite's setup does (../global-setup.ts): a fresh database with
 *    the OK-119 seed, the API, and the production build of the web app.
 * 3. Starts the worker (`apps/api/src/worker.ts`) as well, so the whole server side runs.
 *
 * With E2E_REUSE_SERVERS=1 only the agent is built: the API, the worker and the web app are yours.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import globalSetup, { LOG_DIR, run, serverEnv, start, stop } from '../global-setup';
import { ROOT } from '../env';

async function waitForLine(file: string, needle: string, child: ChildProcess, label: string, timeoutMs = 60_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`${label} exited with ${child.exitCode}; see ${file}`);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(needle)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${label} did not log "${needle}" within ${timeoutMs / 1000}s; see ${file}`);
}

export default async function slice1Setup() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  if (!process.env.E2E_AGENT_BIN) {
    // Before the servers: a build failure fails fast. A no-op when the cache is warm.
    run('cargo', ['build', '-p', 'rd-agent'], path.join(ROOT, 'openkin-agent'), process.env, 'agent-build');
  }
  const teardown = await globalSetup();
  if (process.env.E2E_REUSE_SERVERS === '1') return;

  const npx = os.platform() === 'win32' ? 'npx.cmd' : 'npx';
  const worker = start(npx, ['tsx', 'src/worker.ts'], path.join(ROOT, 'apps/api'), serverEnv('worker'), 'worker');
  try {
    await waitForLine(path.join(LOG_DIR, 'worker.log'), 'worker started', worker, 'worker');
  } catch (e) {
    stop(worker);
    await teardown?.();
    throw e;
  }
  return async () => {
    stop(worker);
    await teardown?.();
  };
}
