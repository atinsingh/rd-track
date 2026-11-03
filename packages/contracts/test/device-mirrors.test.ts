import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEVICE_MIRRORS, DEVICE_READ_LIMITS, DEVICE_READ_RATE_REASON, deviceAlertsQuery, heartbeatV1Response, usedElsewhere } from '../src/index';
import { FAMILY_WIRE_CONTRACTS } from '../src/json-schema';

/**
 * OK-139 (FR-45, FR-2, NFR-26; ADR-0006): the child's device mirrors every surface its parents
 * read about it — activity, day, alerts, requests, who looked, and what the parents can see —
 * with the parents' DTO, from the parents' builder. Each mirror has a JSON-schema contract and a
 * shared fixture the agent's serde types read (contracts.json).
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const registry = JSON.parse(readFileSync(resolve(ROOT, 'agent/crates/rd-agent-core/tests/fixtures/contracts.json'), 'utf8')) as {
  contracts: { fixture: string; zod?: string; rust?: string }[];
};

describe('OK-139 the device mirrors', () => {
  it('lists the six surfaces, each a device route beside the parents’ route', () => {
    expect(DEVICE_MIRRORS.map((m) => m.surface)).toEqual(['activity', 'day', 'alerts', 'requests', 'views', 'transparency']);
    for (const m of DEVICE_MIRRORS) {
      expect(m.device).toMatch(/^GET \/v1\/device\/[a-z]+$/);
      expect(m.parent).toMatch(/^GET \/v1\/family\//);
    }
  });

  it('each mirror’s contract is exported as JSON Schema and has a shared fixture with a Rust type', () => {
    for (const m of DEVICE_MIRRORS) {
      expect(FAMILY_WIRE_CONTRACTS[m.contract], m.contract).toBeDefined();
      const entry = registry.contracts.find((c) => c.fixture === m.fixture);
      expect(entry, `${m.fixture} is registered`).toBeDefined();
      expect(entry!.rust, m.fixture).toBe(m.contract);
    }
  });

  it('the device’s alerts take a cursor only: its child comes from the credential', () => {
    expect(deviceAlertsQuery.safeParse({}).success).toBe(true);
    expect(deviceAlertsQuery.safeParse({ before: '0d4f7e2a-6f3c-4c1e-9a3b-6b9f0e1d2c3a' }).success).toBe(true);
    expect(deviceAlertsQuery.safeParse({ child: '0d4f7e2a-6f3c-4c1e-9a3b-6b9f0e1d2c3a' }).success).toBe(false);
    expect(FAMILY_WIRE_CONTRACTS['device-alerts.query']).toBe(deviceAlertsQuery);
  });

  it('reads: 30 a minute per credential; more than 10 a minute for 5 minutes is logged (S2-14)', () => {
    expect(DEVICE_READ_LIMITS).toEqual({ per_minute: 30, sustained_per_minute: 10, sustained_minutes: 5 });
    expect(DEVICE_READ_RATE_REASON).toBe('device_read_rate');
  });
});

describe('OK-139 CCb-6: time used on the child’s other devices today', () => {
  it('is `{local_date, minutes, as_of}` on the heartbeat answer (optional: an additive minor)', () => {
    const base = { policy_revision: 3, server_time: '2026-11-02T20:00:00.000Z', min_client_version: '0.3.0', category_map_version: 1 };
    const used = { local_date: '2026-11-02', minutes: 35, as_of: '2026-11-02T19:58:00.000Z' };
    expect(usedElsewhere.safeParse(used).success).toBe(true);
    expect(usedElsewhere.safeParse({ ...used, device_name: 'Sam laptop' }).success).toBe(false);
    expect(usedElsewhere.safeParse({ ...used, minutes: -1 }).success).toBe(false);
    expect(heartbeatV1Response.safeParse(base).success).toBe(true);
    expect(heartbeatV1Response.parse({ ...base, used_elsewhere: used }).used_elsewhere).toEqual(used);
  });
});
