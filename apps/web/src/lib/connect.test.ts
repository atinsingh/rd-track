import { describe, expect, it } from 'vitest';
import { DEVICE_ATTESTATION_STATEMENT_VERSION, type LinkRequestView } from '@openkin/contracts';
import { ApiError } from './api';
import { approvalBody, approvalFailure, canApprove, pickChild, spokenCode, type ApprovalChoice } from './connect';

/**
 * OK-109b (PRD FR-18, FR-78): the `/connect` approval page's rules, as pure functions. The page
 * renders them (components/family/connect.test.tsx) and the journeys run in
 * tests/e2e/specs/connect.spec.ts.
 */
const req = (over: Partial<LinkRequestView> = {}): LinkRequestView => ({
  request_id: 'r1',
  device_name: 'Maya’s MacBook',
  os: 'macos',
  user_code: 'ABCD-EFGH',
  status: 'pending',
  expires_at: '2026-11-02T15:05:00Z',
  children: [
    { id: 'c-maya', display_name: 'Maya' },
    { id: 'c-leo', display_name: 'Leo' },
  ],
  network_matches: true,
  statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION,
  ...over,
});
const none: ApprovalChoice = { childId: '', attested: false, nearby: false };

describe('spokenCode (AC5: announced character by character)', () => {
  it('spells the code with a space between characters and no dash', () => {
    expect(spokenCode('ABCD-EFGH')).toBe('A B C D E F G H');
    expect(spokenCode('k7m2-9qx4')).toBe('K 7 M 2 9 Q X 4');
  });
});

describe('canApprove (AC1, AC2)', () => {
  it('needs a child, then the ticked statement', () => {
    expect(canApprove(req(), none)).toBe(false);
    expect(canApprove(req(), { ...none, childId: 'c-maya' })).toBe(false);
    expect(canApprove(req(), { ...none, childId: 'c-maya', attested: true })).toBe(true);
  });
  it('refuses a child that is not one of the request’s children', () => {
    expect(canApprove(req(), { childId: 'c-other', attested: true, nearby: true })).toBe(false);
  });
  it('on another network, also needs "I’m in front of it" (AC2)', () => {
    const away = req({ network_matches: false });
    expect(canApprove(away, { childId: 'c-maya', attested: true, nearby: false })).toBe(false);
    expect(canApprove(away, { childId: 'c-maya', attested: true, nearby: true })).toBe(true);
  });
});

describe('pickChild', () => {
  it('a different child un-ticks the statement, which names the child', () => {
    expect(pickChild({ childId: 'c-maya', attested: true, nearby: true }, 'c-leo')).toEqual({ childId: 'c-leo', attested: false, nearby: true });
  });
  it('picking the same child again keeps the tick', () => {
    expect(pickChild({ childId: 'c-maya', attested: true, nearby: false }, 'c-maya')).toEqual({ childId: 'c-maya', attested: true, nearby: false });
  });
});

describe('approvalBody (OK-109a AC3: the attestation is sent)', () => {
  it('carries the child and the confirmed statement with the request’s statement version', () => {
    expect(approvalBody(req({ statement_version: 'device-attestation-v9' }), { childId: 'c-maya', attested: true, nearby: false })).toEqual({
      childId: 'c-maya',
      attestation: { confirmed: true, statement_version: 'device-attestation-v9' },
    });
  });
});

describe('approvalBody: nearby (CR2b-9)', () => {
  it('carries nearby: true when the parent confirmed the computer is in front of them, and nothing otherwise', () => {
    expect(approvalBody(req(), { childId: 'c-maya', attested: true, nearby: true })).toMatchObject({ nearby: true });
    expect(approvalBody(req(), { childId: 'c-maya', attested: true, nearby: false })).not.toHaveProperty('nearby');
  });
});

describe('approvalFailure (AC3)', () => {
  it('410 link_expired is the expired outcome', () => {
    expect(approvalFailure(new ApiError(410, 'link_expired', 'x', null))).toBe('expired');
  });
  it('403 consent_required is the consent copy (OK-146’s key)', () => {
    expect(approvalFailure(new ApiError(403, 'consent_required', 'x', null, { message_key: 'error.consent_required' }))).toBe('consent');
  });
  it('anything else is shown as the server or network says', () => {
    expect(approvalFailure(new ApiError(409, 'device_bound', 'In this version, one computer belongs to one child.', null))).toBe('other');
    expect(approvalFailure(new ApiError(0, 'network_error', 'x', null))).toBe('other');
    expect(approvalFailure(null)).toBe(null);
  });
});
