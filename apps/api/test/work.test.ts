import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withScope, withSystemScope } from '../src/db/tenant-scope';
import { dueAt, reminderAt, runDeviceHealth, runTimesheetRules, workingDaysBetween } from '../src/modules/engine/work';
import { bucket, enrollDevice, event, login, makeOrg, minutes, sendBatch, testEnv, type Org, type TestEnv } from './helpers';

/** Engine slice 3: inbox counts, to-dos, the timesheet deadline rule, device health, webhooks. */

let env: TestEnv;
afterAll(() => env.close());
beforeAll(async () => {
  process.env.WEBHOOKS_ALLOW_PRIVATE = 'true';
  env = await testEnv();
});

const manual = (day: string) => ({ requested: { started_at: `${day}T08:00:00Z`, ended_at: `${day}T08:30:00Z`, project_id: null }, reason: 'Forgot the timer' });
const kinds = async (org: Org, who: string) =>
  ((await (who === 'admin' ? org.admin : org.users[who]!.client).get('/v1/me/notifications')).body.items as { kind: string; title: string; link: string }[]);

async function trackWeek(org: Org, who: string, day: string) {
  const d = await enrollDevice(env, org, who);
  const sid = randomUUID();
  await sendBatch(env, d, [event(d, sid, 'session.started.v1', {}, `${day}T09:00:00Z`), ...minutes(`${day}T09:00:00Z`, 30).map((m) => bucket(d, sid, m))]);
  await env.drain();
  return d;
}



describe('device health', () => {
  it('counts working days, so a weekend is not "stale"', () => {
    expect(workingDaysBetween(Date.parse('2026-10-30T17:00:00Z'), Date.parse('2026-11-02T09:00:00Z'))).toBe(1);
    expect(workingDaysBetween(Date.parse('2026-10-28T17:00:00Z'), Date.parse('2026-11-02T09:00:00Z'))).toBe(3);
  });

});

