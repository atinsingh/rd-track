import { describe, expect, it } from 'vitest';
import { JURISDICTION_CODE, jurisdictionToRegion, localDateOf, regionToJurisdiction } from '../src/family';

/** OK-104: ISO jurisdictions, and the local calendar date the tier boundary is compared in. */
describe('jurisdiction codes', () => {
  it('accepts ISO 3166-1 and 3166-2 codes, upper case only', () => {
    for (const ok of ['CA', 'CA-QC', 'US', 'FR', 'GB-SCT', 'ZZ', 'EU']) expect(JURISDICTION_CODE.test(ok), ok).toBe(true);
    for (const bad of ['ca-qc', 'Ca', 'CA-', 'CAN', 'CA-QCXX', '']) expect(JURISDICTION_CODE.test(bad), bad).toBe(false);
    // `QC` has the shape of a country code; the foreign key to jurisdiction_rules refuses it.
    expect(JURISDICTION_CODE.test('QC')).toBe(true);
  });

  it('maps the legacy region field to and from jurisdictions', () => {
    expect(regionToJurisdiction('CA-QC')).toBe('CA-QC');
    expect(regionToJurisdiction('OTHER')).toBe('ZZ');
    expect(jurisdictionToRegion('CA')).toBe('CA');
    expect(jurisdictionToRegion('FR')).toBe('OTHER');
    expect(jurisdictionToRegion('ZZ')).toBe('OTHER');
  });
});

describe('localDateOf (the child’s own calendar day)', () => {
  it('turns the month at local midnight, not UTC midnight', () => {
    // 2028-05-01 00:00 in Toronto is 04:00 UTC (EDT).
    expect(localDateOf(new Date('2028-05-01T03:59:00Z'), 'America/Toronto')).toBe('2028-04-30');
    expect(localDateOf(new Date('2028-05-01T04:00:00Z'), 'America/Toronto')).toBe('2028-05-01');
  });

  it('turns December into January at local midnight', () => {
    // 2027-01-01 00:00 in Toronto is 05:00 UTC (EST).
    expect(localDateOf(new Date('2027-01-01T04:59:00Z'), 'America/Toronto')).toBe('2026-12-31');
    expect(localDateOf(new Date('2027-01-01T05:00:00Z'), 'America/Toronto')).toBe('2027-01-01');
  });

  it('holds across a daylight-saving month', () => {
    // March 2027: Toronto is still EST on the 1st (DST starts on the 14th).
    expect(localDateOf(new Date('2027-03-01T04:59:00Z'), 'America/Toronto')).toBe('2027-02-28');
    expect(localDateOf(new Date('2027-03-01T05:00:00Z'), 'America/Toronto')).toBe('2027-03-01');
    // November 2026: DST ends on the 1st at 02:00, local midnight is still EDT.
    expect(localDateOf(new Date('2026-11-01T03:59:00Z'), 'America/Toronto')).toBe('2026-10-31');
    expect(localDateOf(new Date('2026-11-01T04:00:00Z'), 'America/Toronto')).toBe('2026-11-01');
  });
});
