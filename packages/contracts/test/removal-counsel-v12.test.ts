import { describe, expect, it } from 'vitest';
import {
  CHILD_PROTECTION_LINES_EN,
  acceptedCodeCounters,
  childProtectionLine,
  effectiveProtection,
  heartbeatRequest,
  removalCodeCounter,
  showsNextCode,
} from '../src/index';
// The shared parent-code vectors rd-agent-core and apps/api also read.
import code from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/removal-code.v1.json';

/** Code counsel v1.2 (`04-code-counsel-v1.2.md`): CC-4 the ±1-step window, CC-2 the effective state. */

describe('CC-4 the steps a device accepts (shared vectors removal-code.v1.json `acceptance`)', () => {
  it('has the 120-s edge and boundary cases', () => {
    expect(code.edge_seconds).toBe(120);
    expect(code.acceptance.length).toBeGreaterThanOrEqual(8);
  });
  for (const row of code.acceptance) {
    it(`${row.time} → ${row.counters.join(', ')}`, () => {
      expect(acceptedCodeCounters(new Date(row.time))).toEqual(row.counters);
    });
  }
  it('the parent app shows the next code exactly when the device accepts it', () => {
    for (const row of code.acceptance) {
      const at = new Date(row.time);
      expect(showsNextCode(at), row.time).toBe(row.counters.includes(removalCodeCounter(at) + 1));
    }
  });
  it('every verify vector’s typed step is accepted at max(trusted, wall) exactly when it is not refused as wrong', () => {
    for (const c of code.verify) {
      const at = Math.max(Date.parse(c.trusted), Date.parse(c.wall));
      expect(acceptedCodeCounters(at).includes(c.code_counter), c.name).toBe(!('err' in c.expect && c.expect.err === 'wrong'));
    }
  });
});

describe('CC-2 the effective protection', () => {
  it('is on only when the parent wants it and the device says so', () => {
    expect(effectiveProtection('on', 'on')).toBe('on');
    expect(effectiveProtection('on', null)).toBe('waiting');
    expect(effectiveProtection('on', undefined)).toBe('waiting');
    expect(effectiveProtection('on', 'off')).toBe('waiting');
    expect(effectiveProtection('on', 'unsupported')).toBe('unsupported');
    expect(effectiveProtection('off', 'on')).toBe('off');
    expect(effectiveProtection('off', null)).toBe('off');
    expect(effectiveProtection('off', 'unsupported')).toBe('unsupported');
  });

  it('the heartbeat carries protection {state, reason}, optional, strict', () => {
    const hb = { agent_version: '0.3.0', client_time: '2026-11-02T12:00:00Z', permissions: { input_monitoring: 'granted', screen_recording: 'granted', accessibility: 'granted' }, outbox_depth: 0, applied_policy_revision: null };
    expect(heartbeatRequest.safeParse(hb).success).toBe(true);
    expect(heartbeatRequest.safeParse({ ...hb, protection: { state: 'on' } }).success).toBe(true);
    expect(heartbeatRequest.safeParse({ ...hb, protection: { state: 'unsupported', reason: 'play_policy' } }).success).toBe(true);
    expect(heartbeatRequest.safeParse({ ...hb, protection: { state: 'maybe' } }).success).toBe(false);
    // A reason is a short code, never free text (it is stored and shown to nobody as is).
    expect(heartbeatRequest.safeParse({ ...hb, protection: { state: 'off', reason: 'Settings > Apps > Openkin' } }).success).toBe(false);
    expect(heartbeatRequest.safeParse({ ...hb, protection: { state: 'on', extra: 1 } }).success).toBe(false);
  });

  it('the child’s line follows the effective state, never the platform alone (ADR-0016 "What the child is told")', () => {
    expect(childProtectionLine('on', 'windows', 'standard')).toEqual({ line: 'child.protection.computer', admin: false });
    expect(childProtectionLine('on', 'macos')).toEqual({ line: 'child.protection.computer', admin: false });
    expect(childProtectionLine('on', 'android')).toEqual({ line: 'child.protection.android', admin: false });
    expect(childProtectionLine('on', 'ios')).toEqual({ line: 'child.protection.ios', admin: false });
    for (const e of ['waiting', 'off', 'unsupported'] as const) {
      for (const os of ['windows', 'macos', 'android', 'ios']) expect(childProtectionLine(e, os).line, `${e} ${os}`).toBe('child.protection.told');
    }
    // An OS admin account: protection can't hold there; the told line plus the admin line.
    expect(childProtectionLine('on', 'windows', 'admin')).toEqual({ line: 'child.protection.told', admin: true });
    expect(CHILD_PROTECTION_LINES_EN['child.protection.android']).toBe('Only a parent can remove Clearkin.');
    expect(CHILD_PROTECTION_LINES_EN['child.protection.told']).toBe('Your parent is told if Clearkin is removed.');
  });
});
