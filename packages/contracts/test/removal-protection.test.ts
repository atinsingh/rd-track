import { describe, expect, it } from 'vitest';
import {
  REMOVAL_ATTEMPT_KINDS,
  deviceEventsRequest,
  familyRulesPayloadV1,
  protectionState,
  protectionUntil,
  removalCodeResponse,
  removalProtectionPut,
  removalStartedRequest,
  removalProtectionSummary,
  stepUpRequest,
  type FamilyDeviceDTO,
  type ProtectionDoc,
} from '../src/index';
// The shared vectors rd-agent-core also reads (no node types in this package: a JSON import).
import vectors from '../../../agent/crates/rd-agent-core/tests/fixtures/removal-protection.v1.json';

/**
 * OK-163a (ADR-0016, arch §16.1): the removal-protection contract. The release table runs on
 * the shared vectors that rd-agent-core's verifier also reads (tests/removal_vectors.rs).
 */
const base = {
  type: 'family-rules',
  schema: 'family-rules.v1',
  minor: 0,
  accepts: { 'usage.v1': 0 },
  organization_id: '6f1c2c1e-0000-4000-8000-0000000000aa',
  child_id: '6f1c2c1e-0000-4000-8000-0000000000bb',
  device_id: '6f1c2c1e-0000-4000-8000-0000000000cc',
  revision: 3,
  issued_at: '2026-11-02T12:00:00.000Z',
  not_after: '2026-11-10T12:00:00.000Z',
  server_time: '2026-11-02T12:00:00.000Z',
  lifecycle: { state: 'active' },
  rules: {
    daily_budget: { mon: 60, tue: 60, wed: 60, thu: 60, fri: 90, sat: 180, sun: 120 },
    routines: [],
    blocked_apps: [],
    always_allowed_apps: [],
    app_limits: [],
    web: { block_adult: true, safe_search: true, blocked_domains: [], allowed_domains: [] },
    pause_until: null,
    allow_requests: true,
  },
  protected_domains: [],
  protected_apps: [],
  category_map_version: 1,
  signed_lists: {},
  resolver: { endpoint_id: 'family-default' },
  child: { tier: 'detail', language: 'en-CA', timezone: 'America/Toronto', adults: [{ name: 'Ana' }] },
  facts: { budget: { daily_minutes: { mon: 60, tue: 60, wed: 60, thu: 60, fri: 90, sat: 180, sun: 120 } } },
  bonus: { local_date: '2026-11-02', minutes: 0 },
};

describe('OK-163a family-rules.v1 removal fields', () => {
  it('a document without them still parses (old servers; additive minor)', () => {
    expect(() => familyRulesPayloadV1.parse(base)).not.toThrow();
  });

  it('accepts removal_protection, removal_allowed_until, removal_secret_version and protection_until', () => {
    const doc = { ...base, removal_protection: 'on', removal_allowed_until: '2026-11-02T12:10:00.000Z', removal_secret_version: 1, protection_until: '2032-05-01' };
    expect(familyRulesPayloadV1.parse(doc)).toMatchObject({ removal_protection: 'on', protection_until: '2032-05-01' });
  });

  it('refuses a malformed value', () => {
    for (const bad of [{ removal_protection: 'maybe' }, { removal_allowed_until: 'soon' }, { removal_secret_version: -1 }, { protection_until: '2032-05-01T00:00:00Z' }]) {
      expect(() => familyRulesPayloadV1.parse({ ...base, ...bad }), JSON.stringify(bad)).toThrow();
    }
  });

  it('the lifecycle accepts released (misuse suspension only)', () => {
    expect(familyRulesPayloadV1.parse({ ...base, lifecycle: { state: 'released' } }).lifecycle.state).toBe('released');
    expect(familyRulesPayloadV1.parse({ ...base, lifecycle: { state: 'ended', reason: 'removed_with_approval' } }).lifecycle.reason).toBe('removed_with_approval');
  });
});

describe('OK-163a protection_until: the first day of the month of the 18th birthday', () => {
  it('at month and year boundaries', () => {
    expect(protectionUntil(2014, 5)).toBe('2032-05-01');
    expect(protectionUntil(2008, 12)).toBe('2026-12-01');
    expect(protectionUntil(2009, 1)).toBe('2027-01-01');
    expect(protectionUntil(2010, 10)).toBe('2028-10-01');
  });
});

describe('OK-163a route schemas', () => {
  it('PUT removal-protection takes {state: on|off} only', () => {
    expect(removalProtectionPut.parse({ state: 'off' })).toEqual({ state: 'off' });
    expect(() => removalProtectionPut.parse({ state: 'maybe' })).toThrow();
    expect(() => removalProtectionPut.parse({ state: 'on', device_id: 'x' })).toThrow();
  });

  it('removal-started takes an approval, or a code step counter (RC14-7)', () => {
    expect(removalStartedRequest.parse({ via: 'approval' })).toEqual({ via: 'approval' });
    expect(removalStartedRequest.parse({ via: 'code', counter: 2989368 })).toEqual({ via: 'code', counter: 2989368 });
    expect(() => removalStartedRequest.parse({ via: 'code' })).toThrow();
    expect(() => removalStartedRequest.parse({ via: 'approval', counter: 1 })).toThrow();
    expect(() => removalStartedRequest.parse({ via: 'admin' })).toThrow();
  });

  it('device events carry removal_attempt {kind, at} with the seven kinds and nothing else', () => {
    expect(REMOVAL_ATTEMPT_KINDS).toEqual(['uninstall', 'stop_service', 'extension', 'permission', 'vpn', 'device_admin', 'admin_uninstall']);
    const ok = { events: [{ type: 'removal_attempt', kind: 'uninstall', at: '2026-11-02T12:00:00Z' }] };
    expect(deviceEventsRequest.parse(ok).events).toHaveLength(1);
    expect(() => deviceEventsRequest.parse({ events: [{ type: 'removal_attempt', kind: 'factory_reset', at: '2026-11-02T12:00:00Z' }] })).toThrow();
    expect(() => deviceEventsRequest.parse({ events: [{ type: 'removal_attempt', kind: 'vpn', at: '2026-11-02T12:00:00Z', app: 'com.vpn' }] })).toThrow();
    expect(() => deviceEventsRequest.parse({ events: [] })).toThrow();
  });

  it('the code response holds an 8-digit code, its counter and expiry, and maybe the next step', () => {
    const r = { code: '30147633', counter: 2989368, expires_at: '2026-11-02T12:10:00.000Z', next: { code: '06324818', counter: 2989369, expires_at: '2026-11-02T12:20:00.000Z' } };
    expect(removalCodeResponse.parse(r)).toEqual(r);
    expect(() => removalCodeResponse.parse({ ...r, code: '1234' })).toThrow();
  });
});

interface Vectors {
  base: Record<string, unknown>;
  cases: { name: string; doc: Record<string, unknown>; trusted_now: string; expect: { state: 'on' } | { state: 'off'; reason: string } }[];
}

describe('OK-163a protectionState (the release table, shared vectors)', () => {
  const v = vectors as unknown as Vectors;
  it('has the rows of ADR-0016 and RC14-1', () => {
    const reasons = new Set(v.cases.flatMap((c) => (c.expect.state === 'off' ? [c.expect.reason] : [])));
    expect([...reasons].sort()).toEqual(['ended', 'lapse', 'not_configured', 'protection_off', 'protection_until', 'released', 'removal_allowed']);
  });
  for (const c of v.cases) {
    it(c.name, () => {
      const doc = Object.fromEntries(Object.entries({ ...v.base, ...c.doc }).filter(([, x]) => x !== null)) as unknown as ProtectionDoc;
      expect(protectionState(doc, new Date(c.trusted_now))).toEqual(c.expect);
    });
  }
});

describe('OK-164 step-up and the device list', () => {
  it('step-up takes a password and, for an MFA account, a 6-digit code; nothing else', () => {
    expect(stepUpRequest.safeParse({ password: 'x' }).success).toBe(true);
    expect(stepUpRequest.safeParse({ password: 'x', code: '123456' }).success).toBe(true);
    expect(stepUpRequest.safeParse({ password: '' }).success).toBe(false);
    expect(stepUpRequest.safeParse({ password: 'x', code: '12345' }).success).toBe(false);
    expect(stepUpRequest.safeParse({ password: 'x', remember: true }).success).toBe(false);
  });

  it('the Rules row summary counts protected devices', () => {
    const d = (protection: FamilyDeviceDTO['protection']) => ({ protection });
    expect(removalProtectionSummary([])).toEqual({ on: 0, total: 0 });
    expect(removalProtectionSummary([d('protected'), d('not_protected'), d('protected'), d('turned_off')])).toEqual({ on: 2, total: 4 });
  });
});
