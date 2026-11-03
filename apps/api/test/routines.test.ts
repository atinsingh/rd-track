import type { Routine } from '@openkin/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routineAt, routineNow } from '../src/modules/family/service';
import { makeFamily, type FamilyFixture } from './fixtures';
import { Client, login, testEnv, type TestEnv } from './helpers';

/**
 * OK-127 (PRD FR-23, Q-16): bedtime and school routines. `routineAt` across midnight at the
 * minutes either side of each edge, and `routineNow` on both DST change days in
 * America/Toronto (the child's profile zone, F7); a routine whose end equals its start is refused.
 */
const TZ = 'America/Toronto';
const bedtime: Routine = { id: 'bedtime', kind: 'bedtime', name: 'Bedtime', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '20:30', end: '07:00', allow_apps: [] };
const school: Routine = { id: 'school', kind: 'school', name: 'School', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '08:30', end: '15:00', allow_apps: ['org.khanacademy.app'] };
const m = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

describe('OK-127 AC1 routineAt: bedtime 20:30–07:00 crosses midnight', () => {
  it('starts at 20:30, not at 20:29', () => {
    expect(routineAt([bedtime], '2026-10-28', 'wed', m('20:29'))).toBeNull();
    expect(routineAt([bedtime], '2026-10-28', 'wed', m('20:30'))).toMatchObject({ routine: { id: 'bedtime' }, endDate: '2026-10-29', endMinutes: m('07:00') });
  });
  it('is still on at 06:59 the next morning and over at 07:00', () => {
    expect(routineAt([bedtime], '2026-10-29', 'thu', m('06:59'))).toMatchObject({ routine: { id: 'bedtime' }, endDate: '2026-10-29', endMinutes: m('07:00') });
    expect(routineAt([bedtime], '2026-10-29', 'thu', m('07:00'))).toBeNull();
  });
  it('a Mon–Fri school day: from 08:30 to 15:00 on weekdays only', () => {
    expect(routineAt([school], '2026-10-30', 'fri', m('08:29'))).toBeNull();
    expect(routineAt([school], '2026-10-30', 'fri', m('08:30'))?.routine.id).toBe('school');
    expect(routineAt([school], '2026-10-30', 'fri', m('14:59'))?.routine.id).toBe('school');
    expect(routineAt([school], '2026-10-30', 'fri', m('15:00'))).toBeNull();
    expect(routineAt([school], '2026-10-31', 'sat', m('10:00'))).toBeNull();
  });
  it('a night that starts on a day not listed does not carry into the next morning', () => {
    const weeknights = { ...bedtime, days: ['sun', 'mon', 'tue', 'wed', 'thu'] as Routine['days'] };
    // Friday night is not a bedtime night, so Saturday 06:00 is free.
    expect(routineAt([weeknights], '2026-10-31', 'sat', m('06:00'))).toBeNull();
    expect(routineAt([weeknights], '2026-11-02', 'mon', m('06:00'))?.routine.id).toBe('bedtime');
  });
});

describe('OK-127 AC1 routineNow on the DST change days (America/Toronto)', () => {
  it('spring forward (Sun 8 Mar 2026, 02:00 → 03:00): on at 06:59 EDT, over at 07:00 EDT, ending 11:00Z', () => {
    // Sat 7 Mar 20:30 EST = 01:30Z on the 8th.
    expect(routineNow([bedtime], new Date('2026-03-08T01:29:00Z'), TZ)).toBeNull();
    expect(routineNow([bedtime], new Date('2026-03-08T01:30:00Z'), TZ)).toMatchObject({ routine: { id: 'bedtime' }, until: '2026-03-08T11:00:00.000Z' });
    // 03:30 EDT, just after the skipped hour.
    expect(routineNow([bedtime], new Date('2026-03-08T07:30:00Z'), TZ)?.until).toBe('2026-03-08T11:00:00.000Z');
    expect(routineNow([bedtime], new Date('2026-03-08T10:59:00Z'), TZ)?.routine.id).toBe('bedtime');
    expect(routineNow([bedtime], new Date('2026-03-08T11:00:00Z'), TZ)).toBeNull();
  });
  it('fall back (Sun 1 Nov 2026, 02:00 → 01:00): on through both 01:30s, over at 07:00 EST, ending 12:00Z', () => {
    // Sat 31 Oct 20:30 EDT = 00:30Z on 1 Nov.
    expect(routineNow([bedtime], new Date('2026-11-01T00:29:00Z'), TZ)).toBeNull();
    expect(routineNow([bedtime], new Date('2026-11-01T00:30:00Z'), TZ)).toMatchObject({ until: '2026-11-01T12:00:00.000Z' });
    expect(routineNow([bedtime], new Date('2026-11-01T05:30:00Z'), TZ)?.routine.id).toBe('bedtime'); // 01:30 EDT
    expect(routineNow([bedtime], new Date('2026-11-01T06:30:00Z'), TZ)?.routine.id).toBe('bedtime'); // 01:30 EST
    expect(routineNow([bedtime], new Date('2026-11-01T11:59:00Z'), TZ)?.until).toBe('2026-11-01T12:00:00.000Z');
    expect(routineNow([bedtime], new Date('2026-11-01T12:00:00Z'), TZ)).toBeNull();
    // That evening (Sun 1 Nov 20:30 EST = 01:30Z on the 2nd) the next night starts.
    expect(routineNow([bedtime], new Date('2026-11-02T01:30:00Z'), TZ)).toMatchObject({ until: '2026-11-02T12:00:00.000Z' });
  });
});

describe('OK-127 AC3 an end time equal to the start time', () => {
  let env: TestEnv;
  let f: FamilyFixture;
  let ana: Client;
  beforeAll(async () => {
    env = await testEnv();
    f = await makeFamily(env.deps, { name: 'The Morenos', parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
    ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
  });
  afterAll(() => env.close());

  it('is refused with 400 and nothing is saved', async () => {
    const maya = f.children[0]!.id;
    const before = (await ana.get(`/v1/family/children/${maya}/rules`)).body;
    const r = await ana.put(`/v1/family/children/${maya}/rules`, { rules: { routines: [{ ...bedtime, end: '20:30' }] }, version: before.version });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('routines');
    expect((await ana.get(`/v1/family/children/${maya}/rules`)).body.version).toBe(before.version);
  });

  it('saves a child’s own bedtime, which the resolved rules then carry', async () => {
    const maya = f.children[0]!.id;
    const before = (await ana.get(`/v1/family/children/${maya}/rules`)).body;
    const r = await ana.put(`/v1/family/children/${maya}/rules`, { rules: { routines: [{ ...bedtime, start: '21:00' }, school] }, version: before.version });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.sources.routines).toBe('child');
    expect(r.body.resolved.routines.map((x: Routine) => `${x.id} ${x.start}-${x.end}`)).toEqual(['bedtime 21:00-07:00', 'school 08:30-15:00']);
  });
});
