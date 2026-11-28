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
  familyRulesLifecycleV1,
  familyRulesDocumentV1,
  FAMILY_EMAIL_TEMPLATES,
  FAMILY_NOTIFICATION_TEMPLATES,
  stepUpRequest,
  type FamilyDeviceDTO,
  type ProtectionDoc,
} from '../src/index';
// The shared vectors rd-agent-core also reads (no node types in this package: a JSON import).
import vectors from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/removal-protection.v1.json';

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

describe('v1.2 review: the lifecycle-only document (CR2v-3, CR2v-6) and the approval time (CR1v-5)', () => {
  const lifecycleOnly = {
    type: 'family-rules',
    schema: 'family-rules.v1',
    minor: 0,
    device_id: base.device_id,
    revision: 4,
    issued_at: '2026-11-02T13:00:00.000Z',
    not_after: '2026-11-10T13:00:00.000Z',
    server_time: '2026-11-02T13:00:00.000Z',
    lifecycle: { state: 'ended', reason: 'child_removed' },
    removal_protection: 'off',
    protection_until: '2032-05-01',
  };

  it('an ended, released or paused device gets the lifecycle, removal_protection and protection_until only', () => {
    for (const state of ['ended', 'released', 'paused'] as const) {
      expect(familyRulesLifecycleV1.parse({ ...lifecycleOnly, lifecycle: { state } }).lifecycle.state).toBe(state);
    }
    // No rules, lists, budgets, names or identifiers beyond the device.
    for (const extra of ['rules', 'protected_domains', 'protected_apps', 'child', 'facts', 'bonus', 'organization_id', 'child_id', 'signed_lists']) {
      expect(() => familyRulesLifecycleV1.parse({ ...lifecycleOnly, [extra]: (base as Record<string, unknown>)[extra] }), extra).toThrow();
    }
    // Never for an active or ending device: those always get their rules.
    for (const state of ['active', 'ending']) expect(() => familyRulesLifecycleV1.parse({ ...lifecycleOnly, lifecycle: { state } }), state).toThrow();
    expect(() => familyRulesLifecycleV1.parse({ ...lifecycleOnly, removal_protection: undefined })).toThrow();
  });

  it('the signed document is either the full rules or the lifecycle-only variant', () => {
    expect(familyRulesDocumentV1.parse(base)).toHaveProperty('rules');
    expect(familyRulesDocumentV1.parse(lifecycleOnly)).not.toHaveProperty('rules');
    expect(() => familyRulesDocumentV1.parse({ ...lifecycleOnly, lifecycle: { state: 'active' } })).toThrow();
  });

  it('the full document carries the approval’s own issued_at', () => {
    const doc = { ...base, removal_allowed_until: '2026-11-02T12:10:00.000Z', removal_allowed_issued_at: '2026-11-02T12:00:00.000Z' };
    expect(familyRulesPayloadV1.parse(doc).removal_allowed_issued_at).toBe('2026-11-02T12:00:00.000Z');
  });
});

describe('v1.2 review: co-parent notices have their own templates (CR1v-4, CR2v-10)', () => {
  it('removal_protection_changed and removal_code_viewed are sendable family notification templates', () => {
    for (const t of ['removal_protection_changed', 'removal_code_viewed'] as const) {
      expect(FAMILY_EMAIL_TEMPLATES[t]).toEqual({ sendable: true, notification: true });
      expect(FAMILY_NOTIFICATION_TEMPLATES).toContain(t);
    }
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

  it('removal-started takes an approval, or a code step counter with the code itself (RC14-7, CR2v-4)', () => {
    expect(removalStartedRequest.parse({ via: 'approval' })).toEqual({ via: 'approval' });
    expect(removalStartedRequest.parse({ via: 'code', counter: 2989368, code: '30147633' })).toEqual({ via: 'code', counter: 2989368, code: '30147633' });
    // The counter alone proves nothing (anyone can compute it): the code is required.
    expect(() => removalStartedRequest.parse({ via: 'code', counter: 2989368 })).toThrow();
    for (const code of ['3014763', '301476330', '3014763a', 30147633]) expect(() => removalStartedRequest.parse({ via: 'code', counter: 1, code }), String(code)).toThrow();
    expect(() => removalStartedRequest.parse({ via: 'code' })).toThrow();
    expect(() => removalStartedRequest.parse({ via: 'approval', counter: 1 })).toThrow();
    expect(() => removalStartedRequest.parse({ via: 'admin' })).toThrow();
  });

  it('device events carry removal_attempt {kind, at} with the seven kinds and nothing else', () => {
    expect(REMOVAL_ATTEMPT_KINDS).toEqual(['uninstall', 'stop_service', 'extension', 'permission', 'vpn', 'device_admin', 'admin_uninstall']);
    const ok = { events: [{ type: 'removal_attempt', kind: 'uninstall', at: '2026-11-02T12:00:00Z' }] };
    expect(deviceEventsRequest.parse(ok).events).toHaveLength(1);
    // CC-6 (OK-163b): a kind a newer client reports is accepted (stored as `other`); a non-code is not.
    expect(deviceEventsRequest.parse({ events: [{ type: 'removal_attempt', kind: 'factory_reset', at: '2026-11-02T12:00:00Z' }] }).events).toHaveLength(1);
    expect(() => deviceEventsRequest.parse({ events: [{ type: 'removal_attempt', kind: 'Factory Reset', at: '2026-11-02T12:00:00Z' }] })).toThrow();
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
