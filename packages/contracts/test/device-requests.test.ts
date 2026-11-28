import { describe, expect, it } from 'vitest';
import {
  DEVICE_REQUEST_V1_MINOR,
  MORE_TIME_MINUTES,
  REQUEST_KINDS,
  REQUEST_NOTE_MAX,
  REQUEST_STATUSES,
  REQUESTS_PER_CHILD_DAY,
  deviceRequestCreated,
  deviceRequestV1,
  requestExpiresAt,
} from '../src/index';
// The shared fixture rd-agent-core's serde types also read (OK-125): a JSON import.
import fixture from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/device-request.v1.json';

/** OK-122 (architecture §5.3, §6.4; FR-34, FR-35): `device-request.v1` from a child's device. */
describe('device-request.v1 (OK-122)', () => {
  it('accepts every valid body of the shared fixture', () => {
    for (const v of fixture.valid) {
      const r = deviceRequestV1.safeParse(v.body);
      expect(r.success, `${v.name}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
    }
  });

  it('refuses every invalid body of the shared fixture, at the path the fixture names', () => {
    for (const v of fixture.invalid) {
      const r = deviceRequestV1.safeParse(v.body);
      expect(r.success, v.name).toBe(false);
      // An unknown key is reported at the object ('') and by its own path (`url`).
      const paths = r.error!.issues.flatMap((i) => [i.path.join('.'), ...('keys' in i ? (i.keys as string[]) : []).map((k) => [...i.path, k].join('.'))]);
      expect(paths, v.name).toContain(v.path);
    }
  });

  it('a protected target is a valid shape (the server refuses it with 422, FR-77)', () => {
    for (const v of fixture.protected) expect(deviceRequestV1.safeParse(v.body).success, v.name).toBe(true);
  });

  it('names the kinds, minutes, statuses and limits of FR-34', () => {
    expect(MORE_TIME_MINUTES).toEqual([15, 30, 60]);
    expect(REQUEST_NOTE_MAX).toBe(140);
    expect(REQUESTS_PER_CHILD_DAY).toBe(10);
    expect(DEVICE_REQUEST_V1_MINOR).toBe(1);
    // Every kind the store knows (FR-34), so OK-163b and FR-35b add only to the contract.
    expect(REQUEST_KINDS).toEqual(['more_time', 'unblock_site', 'unblock_app', 'rule_change', 'removal']);
    // "Talk about it" keeps a request open as `talking` (FR-36, OK-123).
    expect(REQUEST_STATUSES).toEqual(['open', 'talking', 'approved', 'not_now', 'expired']);
  });

  it('the fixture response is a 201 answer', () => {
    expect(deviceRequestCreated.parse(fixture.response).status).toBe('open');
  });

  it('expires at the child’s next local midnight, or 30 minutes after it was sent if later (FR-36)', () => {
    // 09:00 in Toronto (EDT): midnight comes first at 04:00Z the next day.
    expect(requestExpiresAt(new Date('2026-10-26T13:00:00Z'), 'America/Toronto').toISOString()).toBe('2026-10-27T04:00:00.000Z');
    // 23:50 in Toronto: midnight is 10 minutes away, so 30 minutes after it was sent.
    expect(requestExpiresAt(new Date('2026-10-27T03:50:00Z'), 'America/Toronto').toISOString()).toBe('2026-10-27T04:20:00.000Z');
    // Across the end of daylight saving (Toronto, 1 Nov 2026): local midnight of 1 Nov → 2 Nov is 05:00Z.
    expect(requestExpiresAt(new Date('2026-11-01T16:00:00Z'), 'America/Toronto').toISOString()).toBe('2026-11-02T05:00:00.000Z');
    // Another zone.
    expect(requestExpiresAt(new Date('2026-10-26T13:00:00Z'), 'Europe/Paris').toISOString()).toBe('2026-10-26T23:00:00.000Z');
  });
});
