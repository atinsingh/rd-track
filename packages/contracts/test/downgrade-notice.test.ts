import { describe, expect, it } from 'vitest';
import { ACKNOWLEDGEMENT_KINDS, RULES_NOTICE_KINDS, acknowledgementV1, acknowledgementV1Response, familyRulesPayloadV1, rulesNotice } from '../src/index';
import { FAMILY_WIRE_CONTRACTS } from '../src/json-schema';
import fixture from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/family-rules.v1.json';

/**
 * OK-142b (FR-4, NFR-9, E14, ADR-0006, ADR-0008): the signed downgrade notice, its
 * acknowledgement by the teen's device, and the notice that it applied.
 */
const id = '6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b';

describe('OK-142b the signed notices', () => {
  it('three kinds, by id only: the open downgrade (with its version), its cancellation, its application', () => {
    expect([...RULES_NOTICE_KINDS]).toEqual(['downgrade', 'downgrade_cancelled', 'downgrade_applied']);
    expect(rulesNotice.safeParse({ kind: 'downgrade', version: 7, change_id: id }).success).toBe(true);
    expect(rulesNotice.safeParse({ kind: 'downgrade', change_id: id }).success).toBe(false);
    expect(rulesNotice.safeParse({ kind: 'downgrade_cancelled', change_id: id }).success).toBe(true);
    expect(rulesNotice.safeParse({ kind: 'downgrade_applied', change_id: id, applied_at: '2026-11-10T20:00:00.000Z' }).success).toBe(true);
    expect(rulesNotice.safeParse({ kind: 'downgrade_applied', change_id: id }).success).toBe(false);
    // Never a value: no birth year, month or place in a notice.
    expect(rulesNotice.safeParse({ kind: 'downgrade', version: 7, change_id: id, birth_year: 2014 }).success).toBe(false);
    const payload = JSON.parse(Buffer.from(fixture.envelope.payload_b64, 'base64').toString('utf8'));
    expect(familyRulesPayloadV1.safeParse({ ...payload, notice: { kind: 'downgrade', version: 7, change_id: id } }).success).toBe(true);
  });
});

describe('OK-142b POST /v1/device/acknowledgements', () => {
  it('`{kind: downgrade, version}`, strict; answered with the time it was recorded', () => {
    expect([...ACKNOWLEDGEMENT_KINDS]).toEqual(['downgrade']);
    expect(acknowledgementV1.safeParse({ kind: 'downgrade', version: 7 }).success).toBe(true);
    expect(acknowledgementV1.safeParse({ kind: 'teen_switch', version: 7 }).success).toBe(false);
    expect(acknowledgementV1.safeParse({ kind: 'downgrade', version: 0 }).success).toBe(false);
    expect(acknowledgementV1.safeParse({ kind: 'downgrade', version: 7, note: 'ok' }).success).toBe(false);
    expect(acknowledgementV1Response.safeParse({ kind: 'downgrade', version: 7, acknowledged_at: '2026-11-03T10:00:00.000Z' }).success).toBe(true);
    expect(FAMILY_WIRE_CONTRACTS['acknowledgement.v1']).toBe(acknowledgementV1);
    expect(FAMILY_WIRE_CONTRACTS['acknowledgement.v1.response']).toBe(acknowledgementV1Response);
  });
});
