import { describe, expect, it } from 'vitest';
import { mfaRequired } from '../src/config';

describe('MFA for parents and admins', () => {
  it('is off by default only on a developer machine', () => {
    expect(mfaRequired('development', undefined)).toBe(false);
    expect(mfaRequired('test', undefined)).toBe(true);
    expect(mfaRequired('production', undefined)).toBe(true);
    expect(mfaRequired('production', '')).toBe(true);
  });
  it('follows an explicit setting', () => {
    expect(mfaRequired('development', 'true')).toBe(true);
    expect(mfaRequired('test', 'false')).toBe(false);
  });
  it('refuses to be turned off in production, and refuses a typo', () => {
    expect(() => mfaRequired('production', 'false')).toThrow(/refused in production/);
    expect(() => mfaRequired('development', 'no')).toThrow(/true or false/);
  });
});
