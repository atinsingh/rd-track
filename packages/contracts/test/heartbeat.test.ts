import { describe, expect, it } from 'vitest';
import {
  HEARTBEAT_V1_MINOR,
  heartbeatV1,
  heartbeatV1Response,
  isMinClientVersionMet,
  type HeartbeatV1Response,
} from '../src/index';
// The shared fixture rd-agent-core's serde types also read (OK-115b): a JSON import.
import fixture from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/heartbeat.v1.json';

/**
 * OK-156 (architecture §5.3, FR-57, FR-82, RC14-3): the `heartbeat.v1` a family device sends.
 * Strict within the minor; the CC-2 `protection {state, reason}` is part of it.
 */
describe('heartbeat.v1 (OK-156)', () => {
  it('accepts every valid body of the shared fixture', () => {
    expect(fixture.valid.length).toBeGreaterThanOrEqual(4);
    for (const v of fixture.valid) {
      const r = heartbeatV1.safeParse(v.body);
      expect(r.success, `${v.name}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
    }
  });

  it('refuses every invalid body of the shared fixture, at the path the fixture names', () => {
    for (const v of fixture.invalid) {
      const r = heartbeatV1.safeParse(v.body);
      expect(r.success, v.name).toBe(false);
      const paths = r.error!.issues.map((i) => i.path.join('.'));
      expect(paths, v.name).toContain(v.path);
    }
  });

  it('defaults the minor to 0, the trigger to interval and going_offline to false', () => {
    const r = heartbeatV1.parse(fixture.valid[1]!.body);
    expect(r.minor).toBe(0);
    expect(r.trigger).toBe('interval');
    expect(r.going_offline).toBe(false);
    // Minor 1 (CCc-1) adds `capabilities`; a body without a minor is still minor 0.
    expect(HEARTBEAT_V1_MINOR).toBe(1);
  });

  it('keeps the CC-2 protection report as it was: strict, a short code as reason', () => {
    const base = fixture.valid[1]!.body;
    expect(heartbeatV1.safeParse({ ...base, protection: { state: 'on' } }).success).toBe(true);
    expect(heartbeatV1.safeParse({ ...base, protection: { state: 'maybe' } }).success).toBe(false);
    expect(heartbeatV1.safeParse({ ...base, protection: { state: 'on', extra: 1 } }).success).toBe(false);
  });

  it('the fixture response is a heartbeat.v1 answer', () => {
    const r: HeartbeatV1Response = heartbeatV1Response.parse(fixture.response);
    expect(r.policy_revision).toBe(43);
  });

  it('compares client versions as semver, ignoring a pre-release suffix', () => {
    expect(isMinClientVersionMet('0.4.0', '0.0.0')).toBe(true);
    expect(isMinClientVersionMet('0.4.0', '0.4.0')).toBe(true);
    expect(isMinClientVersionMet('0.10.0', '0.9.9')).toBe(true);
    expect(isMinClientVersionMet('0.3.9', '0.4.0')).toBe(false);
    expect(isMinClientVersionMet('1.0.0-beta.1', '1.0.0')).toBe(true);
  });
});
