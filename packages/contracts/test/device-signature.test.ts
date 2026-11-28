import { describe, expect, it } from 'vitest';
import { deviceSignatureBase, deviceSignatureHeader, enrollRequest, familyEnrollRequest, linkRequestCreate, parseDeviceSignatureHeader } from '../src';

/**
 * OK-111 AC2: the bytes a device signs, as a fixed vector the agent's signer (OK-157, Rust)
 * reproduces. The Ed25519 signature over it is checked in `apps/api/test/device-enrolment.test.ts`.
 */
const SIG = 'A'.repeat(86) + '==';

describe('device request signature (x-ok-sig)', () => {
  it('builds a fixed canonical string', () => {
    // sha256('{"a":1}')
    const base = deviceSignatureBase('post', '/v1/device/heartbeat?x=1', '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862', 1793019600);
    expect(base).toBe('openkin-device-sig-v1\nPOST\n/v1/device/heartbeat?x=1\n015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862\n1793019600');
    expect(parseDeviceSignatureHeader(deviceSignatureHeader(1793019600, SIG))).toEqual({ t: 1793019600, s: SIG });
  });

  it('an empty body hashes the empty string', () => {
    expect(deviceSignatureBase('GET', '/v1/device/family-rules', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 1)).toBe('openkin-device-sig-v1\nGET\n/v1/device/family-rules\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n1');
  });

  it.each(['', 't=1', 's=abc', 't=1,s=short', 't=-1,s=' + 'A'.repeat(86) + '=='])('refuses a malformed header %j', (h) => {
    expect(parseDeviceSignatureHeader(h)).toBeNull();
  });
});

describe('OK-111 enrol and link schemas', () => {
  const pk = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';
  it('accepts the family shape and the Track shape, strictly', () => {
    expect(enrollRequest.safeParse({ code: 'ABCD-EFGH-JKLM', os: 'macos', os_version: '15', device_public_key: pk }).success).toBe(true);
    expect(enrollRequest.safeParse({ enrollment_code: 'ABCD-EFGH', device_name: 'x', os: 'macos', os_version: '15', agent_version: '1' }).success).toBe(true);
    expect(enrollRequest.safeParse({ code: 'ABCD-EFGH-JKLM', os: 'macos', os_version: '15', device_public_key: pk, extra: 1 }).success).toBe(false);
    expect(familyEnrollRequest.safeParse({ code: 'ABCD-EFGH-JKLM', os: 'macos', os_version: '15', device_public_key: 'short' }).success).toBe(false);
  });

  it.each(['android', 'ios'])('AC4: %s is accepted by link and enrol', (os) => {
    expect(linkRequestCreate.safeParse({ device_name: 'Tablet', os, install_fingerprint: 'a'.repeat(64) }).success).toBe(true);
    expect(familyEnrollRequest.safeParse({ code: 'ABCD-EFGH-JKLM', os, os_version: '17', device_public_key: pk }).success).toBe(true);
  });
});
