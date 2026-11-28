import { describe, expect, it } from 'vitest';
import { DOWNGRADE_PENDING_KEY, PENDING_CHANGE_FIELDS, RULES_NOTICE_KINDS, familyRulesPayloadV1, rulesNotice } from '../src/index';
import fixture from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/family-rules.v1.json';

/** OK-142a (FR-4, E14): a downgrading edit waits; the signed rules carry its cancellation. */
describe('OK-142a the pending change and the signed notice', () => {
  it('only birth year, birth month and jurisdiction can make a teen detail tier', () => {
    expect([...PENDING_CHANGE_FIELDS]).toEqual(['birth_year', 'birth_month', 'jurisdiction']);
    expect(DOWNGRADE_PENDING_KEY).toBe('family.downgrade.pending');
  });

  it('family-rules.v1 may carry `notice: {kind: downgrade_cancelled, change_id}` (additive)', () => {
    // OK-142b adds `downgrade` and `downgrade_applied`.
    expect(RULES_NOTICE_KINDS).toContain('downgrade_cancelled');
    const id = '6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    expect(rulesNotice.safeParse({ kind: 'downgrade_cancelled', change_id: id }).success).toBe(true);
    expect(rulesNotice.safeParse({ kind: 'silence', change_id: id }).success).toBe(false);
    expect(rulesNotice.safeParse({ kind: 'downgrade_cancelled', change_id: id, birth_year: 2014 }).success).toBe(false);
    const payload = JSON.parse(Buffer.from(fixture.envelope.payload_b64, 'base64').toString('utf8'));
    expect(familyRulesPayloadV1.safeParse(payload).success).toBe(true);
    expect(familyRulesPayloadV1.safeParse({ ...payload, notice: { kind: 'downgrade_cancelled', change_id: id } }).success).toBe(true);
  });
});
