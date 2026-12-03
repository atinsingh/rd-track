import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { API_PORT, ROOT } from '../env';
import { SEED } from '../helpers';
import { sql } from '../quality';
import { cardOf, todayCard } from '../requests';

/**
 * OK-126 — the slice-1 exit check (stories §3.2 slice 1, §8 sprint 7; PRD FR-21, FR-29, FR-36,
 * NFR-11, NFR-24). One journey through the real parts: the parent web app in Chromium, the API
 * and the worker on a fresh seeded database, and the real Rust agent (`rd-agent`, headless, with
 * a throwaway data directory and the Linux file credential store).
 *
 *   1. link    — `rd-agent login` opens a link request and prints the code and the approve page;
 *   2. approve — Ana signs in and approves that code on `/connect` for Maya with the attestation,
 *                keyboard only (OK-109b);
 *   3. enrol   — the agent collects its enrolment code and enrols with its own device key (OK-157),
 *                then its sync loop runs (`rd-agent run --simulate`, the simulated foreground app
 *                feeding usage.v1);
 *   4. rule    — Ana sets Maya's budget for today on the Rules screen; the agent's verified rules
 *                carry it and its heartbeat reports the saved revision, each ≤ 60 s (AC1);
 *   5. ask     — `rd-agent ask --minutes 15 --note …`;
 *   6. answer  — Ana answers +15 on the Requests screen; the agent shows the yes and its signed
 *                budget grows by 15, ≤ 60 s (AC2);
 *   7. usage   — the agent stops (uploading the day on the way out); Today shows the new time left
 *                after a focus refresh (AC3).
 *
 * Every step is a `test.step`, so a failure names it (AC4); the timings are logged, attached and
 * written to `.out/slice1/timings.json` whether the run passes or fails.
 */
const API = `http://127.0.0.1:${API_PORT}`;
const AGENT =
  process.env.E2E_AGENT_BIN ?? path.join(process.env.CARGO_TARGET_DIR ?? path.join(ROOT, 'openkin-agent/target'), 'debug', os.platform() === 'win32' ? 'rd-agent.exe' : 'rd-agent');
/** The exit criterion: a saved rule and an answer reach the agent within 60 s. */
const BOUND_MS = 60_000;
/** The agent counts whole minutes of the foreground app: it runs at least this long before it stops. */
const MIN_RUN_MS = 65_000;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SAVED = 'Saved. Maya’s devices will use the new rules within a minute.';
const NOTE = 'Finishing my build';

/** "1 h 30", "25 min", "8 h": the web app's EN duration format. */
const dur = (minutes: number) => {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest} min`;
  return rest === 0 ? `${h} h` : `${h} h ${String(rest).padStart(2, '0')}`;
};

interface FamilyStatus {
  applied_policy_revision?: number;
  last_rules_at?: string | null;
  last_heartbeat_ok?: boolean;
  stale?: boolean;
  child_local_date?: string | null;
  protection?: string;
  protection_reason?: string | null;
  protection_policy?: string;
  budget?: { local_date: string; daily_minutes: number | null; bonus_minutes: number; effective_budget: number | null; time_left_minutes: number | null } | null;
  requests?: { message?: string | null; latest?: { status?: string; detail?: string | null } | null } | null;
  usage?: { seq: number; accepted_days: number; rejected_days: number; rejected_items: number; dropped_days: number; pending_days: number } | null;
}

/** Polls `fn` every `everyMs` until it returns a truthy value; fails with `what` after `timeoutMs`. */
async function until<T>(what: string, fn: () => T | Promise<T>, timeoutMs: number, everyMs = 100): Promise<Exclude<NonNullable<T>, false | 0 | ''>> {
  const end = Date.now() + timeoutMs;
  let last: T | undefined;
  for (;;) {
    last = await fn();
    if (last) return last as Exclude<NonNullable<T>, false | 0 | ''>;
    if (Date.now() >= end) throw new Error(`${what}: not within ${timeoutMs} ms (last: ${JSON.stringify(last)})`);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

/** Presses Tab until `target` has the focus (keyboard only; no clicks, no focus()). */
async function tabTo(page: Page, target: Locator, max = 60) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}

test('slice 1 exit: link and approve on /connect, a rule from Rules and +15 from Requests reach the real agent (OK-126)', async ({ page }, info) => {
  expect(fs.existsSync(AGENT), `the agent binary ${AGENT} (cargo build -p rd-agent)`).toBe(true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openkin-slice1-'));
  const data = path.join(dir, 'agent');
  const log = (name: string) => path.join(dir, `${name}.log`);
  const read = (name: string) => (fs.existsSync(log(name)) ? fs.readFileSync(log(name), 'utf8') : '');
  const timings: Record<string, number> = {};
  const procs: ChildProcess[] = [];

  /** Starts the agent with `args`, its output in `<dir>/<name>.log`. */
  const agent = (name: string, args: string[]) => {
    const out = fs.openSync(log(name), 'w');
    const p = spawn(AGENT, [...args, '--data-dir', data], {
      env: { ...process.env, RD_AGENT_DEVICE_NAME: 'Maya’s Linux laptop', RUST_LOG: 'info' },
      stdio: ['ignore', out, out],
    });
    procs.push(p);
    return p;
  };
  const exited = (p: ChildProcess) => new Promise<number | null>((r) => (p.exitCode !== null ? r(p.exitCode) : p.once('exit', (code) => r(code))));
  /** A one-off agent command (`ask`, `status`): its exit code and output. */
  const agentOnce = (args: string[]) => {
    const r = spawnSync(AGENT, [...args, '--data-dir', data], { encoding: 'utf8', env: { ...process.env, RUST_LOG: 'warn' } });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  /** What the agent's loop last reported (`family-status.json`, the file `rd-agent status` reads). */
  const fstatus = (): FamilyStatus => {
    try {
      return JSON.parse(fs.readFileSync(path.join(data, 'family-status.json'), 'utf8')) as FamilyStatus;
    } catch {
      return {};
    }
  };
  /** `rd-agent status --json`: the family part. */
  const statusJson = () => {
    const r = agentOnce(['status', '--json']);
    expect(r.code, r.err).toBe(0);
    return JSON.parse(r.out) as { enrolled: boolean; identity: { device_id: string } | null; family: FamilyStatus | null };
  };
  /** Runs a named step and records how long it took (ms), also when it fails. */
  const step = <T>(name: string, fn: () => Promise<T>) =>
    test.step(name, async () => {
      const t0 = Date.now();
      try {
        return await fn();
      } finally {
        timings[`step: ${name}`] = Date.now() - t0;
      }
    });

  try {
    // ── 1. Link: the agent asks for a code and waits for the parent ────────────────────────
    const { code, approvePath } = await step('1. rd-agent login opens a link request', async () => {
      const login = agent('agent-login', ['login', '--server', API]);
      const url = await until('rd-agent login prints the approve page', () => read('agent-login').match(/https?:\/\/\S*request=\S+/)?.[0] ?? (login.exitCode !== null ? 'exited' : null), 15_000);
      expect(url, read('agent-login')).not.toBe('exited');
      const shown = read('agent-login').match(/show the code (\S+)/)?.[1];
      expect(shown, read('agent-login')).toBeTruthy();
      const u = new URL(url);
      return { code: shown!, approvePath: `${u.pathname}${u.search}` };
    });

    // ── 2. Approve on /connect, keyboard only, with the attestation ────────────────────────
    await step('2. Ana approves the code on /connect for Maya (keyboard only)', async () => {
      await page.goto(`/login?next=${encodeURIComponent(approvePath)}`);
      await tabTo(page, page.getByLabel('Email'));
      await page.keyboard.type(SEED.ana);
      await tabTo(page, page.getByLabel('Password'));
      await page.keyboard.type(SEED.password);
      await page.keyboard.press('Enter');
      await page.waitForURL(/\/connect\?/);
      const main = page.getByRole('main');
      // The code on the page is the one the agent printed.
      await expect(main.getByText(`Is this code ${code}?`)).toBeVisible();
      const group = main.getByRole('group', { name: 'Whose computer is this?' });
      const maya = group.getByRole('radio', { name: 'Maya' });
      await tabTo(page, group.getByRole('radio').first());
      await page.keyboard.press('Space');
      for (let i = 0; i < 5 && !(await maya.isChecked()); i++) await page.keyboard.press('ArrowDown');
      await expect(maya).toBeChecked();
      const statement = main.getByRole('checkbox', { name: 'This computer is used by my child, Maya, who is under 18' });
      await tabTo(page, statement);
      await page.keyboard.press('Space');
      await expect(statement).toBeChecked();
      const approve = main.getByRole('button', { name: 'Approve' });
      await tabTo(page, approve);
      await expect(approve).toBeEnabled();
      await page.keyboard.press('Enter');
      await expect(main.getByRole('status')).toContainText('Maya’s computer is connected.');
    });

    // ── 3. Enrol with its own key; the sync loop applies the signed rules ──────────────────
    const deviceId = await step('3. the agent enrols with its own key and applies the signed rules', async () => {
      const login = procs[0]!;
      const t0 = Date.now();
      expect(await Promise.race([exited(login), new Promise((r) => setTimeout(() => r('timeout'), 30_000))]), read('agent-login')).toBe(0);
      timings['enrol after approve (ms)'] = Date.now() - t0;
      expect(read('agent-login')).toContain('Connected device');
      const s = statusJson();
      expect(s.enrolled).toBe(true);
      const id = s.identity!.device_id;
      if (os.platform() !== 'win32') {
        // The Linux file fallback of OK-157: the device key, owner-only.
        expect((fs.statSync(path.join(data, 'secrets/device_key')).mode & 0o777).toString(8)).toBe('600');
      }
      const { rows } = await sql(
        `SELECT d.device_public_key IS NOT NULL AS keyed, u.display_name AS child FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = $1`,
        [id],
      );
      expect(rows[0]).toEqual({ keyed: true, child: 'Maya' });

      agent('agent-run', ['run', '--simulate', '--foreground-app', 'com.mojang.minecraft']);
      await until('the agent applies the signed rules and heartbeats', () => fstatus().last_rules_at && fstatus().last_heartbeat_ok && fstatus().budget, 30_000);
      return id;
    });
    const runStarted = Date.now();

    // ── 4. A rule saved on the Rules screen reaches the agent ≤ 60 s ───────────────────────
    const { target } = await step('4. Ana sets Maya’s budget for today on Rules; the agent applies it ≤ 60 s', async () => {
      const before = fstatus();
      const date = before.budget!.local_date; // the child's day, on the agent's trusted time
      const day = DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]!;
      const target = before.budget!.daily_minutes === 480 ? 360 : 480;
      await page.goto('/family/rules');
      await page.getByRole('tablist', { name: 'Whose rules' }).getByRole('tab', { name: 'Maya' }).click();
      const panel = page.getByRole('tabpanel', { name: 'Maya' });
      await panel.getByRole('button', { name: 'Edit daily screen time' }).click();
      await panel.getByRole('combobox', { name: day }).selectOption(String(target));
      const save = panel.getByRole('region', { name: 'Save the rules' });
      const put = page.waitForResponse((r) => /\/v1\/family\/children\/[^/]+\/rules$/.test(r.url()) && r.request().method() === 'PUT');
      await save.getByRole('button', { name: 'Save rules' }).click();
      const res = await put;
      const saved = Date.now();
      expect(res.status(), await res.text()).toBe(200);
      const revision = ((await res.json()) as { revision: number }).revision;
      await expect(save.getByRole('status')).toHaveText(SAVED);

      // The agent verified and applied that revision, and its budget for today is the new one.
      const applied = await until(
        `the agent applies revision ${revision} with ${day} = ${target} min`,
        () => {
          const s = fstatus();
          return (s.applied_policy_revision ?? 0) >= revision && s.budget?.daily_minutes === target && s;
        },
        BOUND_MS,
        50,
      );
      timings['rule: save → agent applied (ms)'] = Date.now() - saved;
      expect(applied.applied_policy_revision).toBe(revision);
      expect(applied.stale).toBe(false);
      // The last verified envelope the agent keeps (`family-rules.json`) is that revision, for
      // this device and Maya, with the new value for the day.
      const kept = JSON.parse(fs.readFileSync(path.join(data, 'family-rules.json'), 'utf8')) as { payload_b64: string; signature_b64: string };
      expect(kept.signature_b64).toBeTruthy();
      const doc = JSON.parse(Buffer.from(kept.payload_b64, 'base64').toString('utf8')) as {
        schema: string;
        revision: number;
        device_id: string;
        rules: { daily_budget: Record<string, number | null> };
      };
      expect(doc).toMatchObject({ schema: 'family-rules.v1', revision, device_id: deviceId });
      expect(doc.rules.daily_budget[day.slice(0, 3).toLowerCase()]).toBe(target);
      // AC1: the heartbeat reports the saved revision.
      await until(
        `the heartbeat reports revision ${revision}`,
        async () => Number(((await sql('SELECT applied_policy_revision AS r FROM devices WHERE id = $1', [deviceId])).rows[0] as { r: number | null }).r) >= revision,
        BOUND_MS - (Date.now() - saved),
        100,
      );
      timings['rule: save → heartbeat reports it (ms)'] = Date.now() - saved;

      // Code counsel Batch 2, CCb-1: protection is on by default and the agent enforces it, but
      // nothing on this computer can hold it yet (no platform guard before OK-220/OK-221). The
      // heartbeat says `unsupported`, and the parent never reads "Protected".
      const st = fstatus();
      expect(st).toMatchObject({ protection: 'unsupported', protection_reason: 'platform_guard_missing', protection_policy: 'on' });
      expect((await sql('SELECT protection_state AS s FROM devices WHERE id = $1', [deviceId])).rows[0]).toEqual({ s: 'unsupported' });
      await page.goto('/family/protection');
      const row = page.getByRole('region', { name: 'Maya' }).getByRole('listitem').filter({ hasText: 'Maya’s Linux laptop' });
      await expect(row.getByText(/^Not supported on this computer yet\./)).toBeVisible();
      await expect(row.getByText('Not supported yet', { exact: true })).toBeVisible();
      await expect(row.getByText(/^Protected\./)).toHaveCount(0);
      return { target };
    });

    // ── 5. The agent asks for 15 minutes ──────────────────────────────────────────────────
    const { requestId, budget0, bonus0 } = await step('5. rd-agent ask --minutes 15', async () => {
      // Seed v2 (OK-147) leaves Maya an open request; one open per child (FR-34): it ends first.
      await sql(
        `UPDATE time_requests SET status = 'expired' WHERE status IN ('open', 'talking') AND kind <> 'removal'
           AND child_id = (SELECT user_id FROM devices WHERE id = $1)`,
        [deviceId],
      );
      const s = fstatus();
      const budget0 = s.budget!.effective_budget!;
      const bonus0 = s.budget!.bonus_minutes;
      expect(budget0).toBe(target + bonus0);
      const r = agentOnce(['ask', '--minutes', '15', '--note', NOTE, '--json']);
      expect(r.code, `${r.out}\n${r.err}`).toBe(0);
      const ask = JSON.parse(r.out) as { code: string; request_id?: string };
      expect(ask.code).toBe('sent');
      expect(ask.request_id).toBeTruthy();
      return { requestId: ask.request_id!, budget0, bonus0 };
    });

    // ── 6. Ana answers +15 on Requests; the agent shows it ≤ 60 s ──────────────────────────
    await step('6. Ana answers +15 on Requests; the agent shows the yes and +15 in its signed budget ≤ 60 s', async () => {
      await page.goto('/family/requests');
      await expect(page.getByRole('heading', { level: 1, name: 'Requests and alerts' })).toBeVisible();
      const card = cardOf(page, requestId);
      await expect(card.getByRole('heading', { name: 'Maya asks for more time' })).toBeVisible();
      await expect(card).toContainText(`“${NOTE}”`);
      const answer = page.waitForResponse((r) => r.url().endsWith(`/v1/family/requests/${requestId}/answer`));
      await card.getByRole('group', { name: 'Answer Maya’s request' }).getByRole('button', { name: '+15 min' }).click();
      const res = await answer;
      const answered = Date.now();
      expect(res.status(), await res.text()).toBe(200);
      await expect(card).toContainText('You said yes: +15 min');

      const shown = await until(
        'the agent shows the yes and the +15 bonus',
        () => {
          const s = fstatus();
          return s.requests?.latest?.status === 'approved' && s.budget?.bonus_minutes === bonus0 + 15 && s;
        },
        BOUND_MS,
        50,
      );
      timings['answer: Requests → agent shows +15 (ms)'] = Date.now() - answered;
      expect(shown.budget!.effective_budget).toBe(budget0 + 15);
      // Maya's own language (the seed's fr-CA): "Ton parent a dit oui : +15 min".
      expect(shown.requests!.message).toMatch(/\+15 min$/);
      expect(shown.requests!.latest!.detail ?? '').toContain('+15 min');
      const text = agentOnce(['status']);
      expect(text.out).toMatch(/^Today: .*\+ 15 min bonus = \d+ min/m);
      expect(text.out).toMatch(/^Requests: .*\+15 min/m);
    });

    // ── 7. Usage reaches Today after a focus refresh (AC3) ─────────────────────────────────
    await step('7. the agent uploads its usage; Today shows the new time left after a focus refresh', async () => {
      await page.goto('/family');
      const region = page.getByRole('main').getByRole('region', { name: 'Maya', exact: true });
      const before = await todayCard(page.request, 'Maya');
      const total = (before.budget.minutes ?? 0) + before.budget.bonus_minutes;
      await expect(region).toContainText(`${dur(before.time_left!)} left of ${dur(total)}`);

      // Whole minutes only: let the agent count at least one, then stop it (it uploads on the way out).
      const wait = MIN_RUN_MS - (Date.now() - runStarted);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const run = procs[1]!;
      const t0 = Date.now();
      run.kill('SIGINT');
      expect(await Promise.race([exited(run), new Promise((r) => setTimeout(() => r('timeout'), 30_000))]), read('agent-run').slice(-2000)).toBe(0);
      const u = fstatus().usage!;
      expect(u.accepted_days).toBeGreaterThanOrEqual(1);
      expect([u.rejected_days, u.rejected_items, u.dropped_days, u.pending_days]).toEqual([0, 0, 0, 0]);
      timings['usage: stop → uploaded (ms)'] = Date.now() - t0;

      const after = await todayCard(page.request, 'Maya');
      expect(after.time_left!).toBeLessThan(before.time_left!);
      // The page comes back from the background: one refresh, no reload.
      await page.evaluate(() => {
        const set = (v: DocumentVisibilityState) => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
          document.dispatchEvent(new Event('visibilitychange'));
        };
        set('hidden');
        set('visible');
      });
      await expect(region).toContainText(`${dur(after.time_left!)} left of ${dur(total)}`);
      timings['usage: stop → Today shows it (ms)'] = Date.now() - t0;
    });
  } catch (e) {
    // AC4: the failing step is named by Playwright; the agent's own output goes with it.
    for (const name of ['agent-login', 'agent-run']) await info.attach(`${name}.log`, { body: read(name), contentType: 'text/plain' });
    throw e;
  } finally {
    for (const p of procs) if (p.exitCode === null) p.kill('SIGKILL');
    const report = JSON.stringify(timings, null, 2);
    console.log(`OK-126 slice-1 exit timings:\n${report}`);
    await info.attach('timings.json', { body: report, contentType: 'application/json' });
    const out = path.join(ROOT, 'tests/e2e/.out/slice1');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'timings.json'), report);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
