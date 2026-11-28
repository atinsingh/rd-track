import { describe, expect, it } from 'vitest';
import { latestBy, parseHoursInput, parseMoneyInput, parsePercentBp, parseThresholds, formatPercentBp } from './money';

describe('money inputs', () => {
  it('parses amounts to cents without floating-point drift', () => {
    expect(parseMoneyInput('45')).toBe(4500);
    expect(parseMoneyInput('45.5')).toBe(4550);
    expect(parseMoneyInput('1,200.07')).toBe(120_007);
    expect(parseMoneyInput('0.29')).toBe(29);
    expect(parseMoneyInput('-1')).toBeNull();
    expect(parseMoneyInput('1.005')).toBeNull();
    expect(parseMoneyInput('abc')).toBeNull();
  });
  it('parses hours, thresholds and tax rates', () => {
    expect(parseHoursInput('1.25')).toBe(1.25);
    expect(parseHoursInput('1.255')).toBeNull();
    expect(parseThresholds('100, 80')).toEqual([80, 100]);
    expect(parseThresholds('80%, 80')).toEqual([80]);
    expect(parseThresholds('')).toEqual([]);
    expect(parseThresholds('0')).toBeNull();
    expect(parsePercentBp('8.25')).toBe(825);
    expect(parsePercentBp('')).toBe(0);
    expect(parsePercentBp('101')).toBeNull();
    expect(formatPercentBp(825)).toBe('8.25%');
    expect(formatPercentBp(1300)).toBe('13%');
  });
  it('picks the rate in effect today per key', () => {
    const rows = [
      { k: 'a', effective_from: '2026-01-01' },
      { k: 'a', effective_from: '2026-10-01' },
      { k: 'a', effective_from: '2027-01-01' },
      { k: 'b', effective_from: '2027-02-01' },
    ];
    const cur = latestBy(rows, (r) => r.k, '2026-10-28');
    expect(cur.get('a')?.effective_from).toBe('2026-10-01');
    expect(cur.has('b')).toBe(false);
  });
});
