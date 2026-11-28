import { describe, expect, it } from 'vitest';
import {
  ALERT_CATEGORY_KEYS,
  ALERT_DATA,
  ALERT_KINDS,
  DEVICE_EVENT_RESULTS,
  FAMILY_EMAIL_TEMPLATES,
  FAMILY_NOTIFICATION_TEMPLATES,
  REMOVAL_ATTEMPT_KINDS,
  REMOVAL_REQUEST_LIFETIME_MS,
  SILENCE_AFTER,
  STORED_REMOVAL_ATTEMPT_KINDS,
  alertCategoryDTO,
  alertDetailDTO,
  deviceEventsRequest,
  deviceEventsResponse,
  deviceRequestV1,
  removalApprovalRequest,
  requestDTO,
  storedAttemptKind,
} from '../src/index';
import { FAMILY_WIRE_CONTRACTS } from '../src/json-schema';
import events from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/device-events.v1.json';

/**
 * OK-163b (FR-7, FR-38 case (d), FR-87, FR-28, FR-34; ADR-0016; architecture §16.1; code counsel
 * v1.2 CC-6, CC-8, CC-9; Batch 2 CCb-5): the contracts of the attempt alert, the device events
 * (tolerant and idempotent) and the `removal` request.
 */
const AT = '2026-11-02T12:00:00.000Z';
const ID = '6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b';

describe('OK-163b AC1 the removal_attempt alert kind', () => {
  it('is an alert kind; its stored kinds are the device kinds plus other', () => {
    expect(ALERT_KINDS).toContain('removal_attempt');
    expect(STORED_REMOVAL_ATTEMPT_KINDS).toEqual([...REMOVAL_ATTEMPT_KINDS, 'other']);
  });

  it('detail: the attempt kind, the count and the last time; admin_removal only with admin_uninstall', () => {
    const s = ALERT_DATA.removal_attempt.detail;
    expect(s.safeParse({ attempt: 'uninstall', count: 1, last_at: AT }).success).toBe(true);
    expect(s.safeParse({ attempt: 'admin_uninstall', count: 2, last_at: AT, admin_removal: true }).success).toBe(true);
    expect(s.safeParse({ attempt: 'admin_uninstall', count: 1, last_at: AT }).success, 'an admin removal says so').toBe(false);
    expect(s.safeParse({ attempt: 'vpn', count: 1, last_at: AT, admin_removal: true }).success).toBe(false);
    expect(s.safeParse({ attempt: 'uninstall', count: 0, last_at: AT }).success).toBe(false);
    expect(s.safeParse({ attempt: 'factory_reset', count: 1, last_at: AT }).success).toBe(false);
    expect(s.safeParse({ attempt: 'uninstall', count: 1, last_at: AT, app: 'com.openkin' }).success).toBe(false);
  });

  it('category (a teen): names no app or setting: the count, the time and an admin removal only', () => {
    const s = ALERT_DATA.removal_attempt.category;
    expect(s.safeParse({ count: 3, last_at: AT }).success).toBe(true);
    expect(s.safeParse({ count: 1, last_at: AT, admin_removal: true }).success).toBe(true);
    expect(s.safeParse({ count: 1, last_at: AT, attempt: 'vpn' }).success, 'the setting is never named for a teen').toBe(false);
    expect(ALERT_CATEGORY_KEYS.removal_attempt).toEqual(['count', 'last_at', 'admin_removal']);
  });

  it('the DTO: a teen item carries count and admin_removal, never the attempt kind', () => {
    const base = { id: ID, kind: 'removal_attempt', child_id: ID, device_id: ID, device_name: 'Sam’s laptop', created_at: AT };
    expect(alertCategoryDTO.safeParse({ tier: 'category', ...base, count: 2, last_at: AT }).success).toBe(true);
    expect(alertCategoryDTO.safeParse({ tier: 'category', ...base, count: 2, last_at: AT, attempt: 'vpn' }).success).toBe(false);
    expect(alertDetailDTO.safeParse({ tier: 'detail', ...base, count: 2, last_at: AT, attempt: 'vpn' }).success).toBe(true);
  });
});

describe('OK-163b AC3 / CC-8 silence after an approval or a shown code is informational', () => {
  it('device_silent may say what came before; both tiers; informational on the DTO', () => {
    expect(SILENCE_AFTER).toEqual(['removal_approval', 'removal_code']);
    for (const t of ['detail', 'category'] as const) {
      expect(ALERT_DATA.device_silent[t].safeParse({}).success).toBe(true);
      expect(ALERT_DATA.device_silent[t].safeParse({ after: 'removal_approval' }).success).toBe(true);
      expect(ALERT_DATA.device_silent[t].safeParse({ after: 'reboot' }).success).toBe(false);
    }
    expect(ALERT_CATEGORY_KEYS.device_silent).toEqual(['after']);
    const base = { id: ID, kind: 'device_silent', child_id: ID, created_at: AT };
    expect(alertCategoryDTO.safeParse({ tier: 'category', ...base, after: 'removal_code', informational: true }).success).toBe(true);
  });
});

describe('CC-6 device events: tolerant and idempotent', () => {
  it('an optional event_id (a UUID); an unknown kind is accepted (stored as other); an extra field is still refused', () => {
    expect(deviceEventsRequest.safeParse({ events: [{ type: 'removal_attempt', kind: 'uninstall', at: AT, event_id: ID }] }).success).toBe(true);
    expect(deviceEventsRequest.safeParse({ events: [{ type: 'removal_attempt', kind: 'factory_reset', at: AT }] }).success).toBe(true);
    expect(deviceEventsRequest.safeParse({ events: [{ type: 'removal_attempt', kind: 'uninstall', at: AT, event_id: 'x' }] }).success).toBe(false);
    expect(deviceEventsRequest.safeParse({ events: [{ type: 'removal_attempt', kind: 'Not A Kind!', at: AT }] }).success).toBe(false);
    expect(deviceEventsRequest.safeParse({ events: [{ type: 'removal_attempt', kind: 'vpn', at: AT, app: 'com.vpn' }] }).success).toBe(false);
    expect(storedAttemptKind('factory_reset')).toBe('other');
    expect(storedAttemptKind('vpn')).toBe('vpn');
  });

  it('answers a result per event, in order', () => {
    expect(DEVICE_EVENT_RESULTS).toEqual(['accepted', 'duplicate']);
    expect(deviceEventsResponse.safeParse({ accepted: 1, results: [{ result: 'accepted', event_id: ID }, { result: 'duplicate' }] }).success).toBe(true);
    expect(deviceEventsResponse.safeParse({ accepted: 1, results: [{ result: 'ignored_forever' }] }).success).toBe(false);
  });

  it('the shared fixture is registered as a wire contract', () => {
    expect(FAMILY_WIRE_CONTRACTS['device-events.v1']).toBe(deviceEventsRequest);
    expect(FAMILY_WIRE_CONTRACTS['device-events.v1.response']).toBe(deviceEventsResponse);
    for (const v of events.valid) expect(deviceEventsRequest.safeParse(v.body).success, v.name).toBe(true);
    for (const v of events.invalid) expect(deviceEventsRequest.safeParse(v.body).success, v.name).toBe(false);
    expect(deviceEventsResponse.safeParse(events.response).success).toBe(true);
  });
});

describe('OK-163b AC2 / CCb-5 the removal request', () => {
  it('device-request.v1 takes kind removal with an optional note, and nothing else', () => {
    expect(deviceRequestV1.safeParse({ schema: 'device-request.v1', kind: 'removal', note: 'For the exam software' }).success).toBe(true);
    expect(deviceRequestV1.safeParse({ schema: 'device-request.v1', kind: 'removal' }).success).toBe(true);
    expect(deviceRequestV1.safeParse({ schema: 'device-request.v1', kind: 'removal', minutes: 15 }).success).toBe(false);
    expect(deviceRequestV1.safeParse({ schema: 'device-request.v1', kind: 'removal', target: 'example.com' }).success).toBe(false);
  });

  it('lasts 24 hours (not the child’s midnight)', () => {
    expect(REMOVAL_REQUEST_LIFETIME_MS).toBe(24 * 3_600_000);
  });

  it('the request DTO may name the device a removal request came from', () => {
    const r = { id: ID, child_id: ID, kind: 'removal', status: 'open', created_at: AT, expires_at: AT, device_id: ID, device_name: 'Leo’s tablet' };
    expect(requestDTO.safeParse(r).success).toBe(true);
  });

  it('CC-9: the approval and code routes take an optional request_id', () => {
    expect(removalApprovalRequest.safeParse({}).success).toBe(true);
    expect(removalApprovalRequest.safeParse({ request_id: ID }).success).toBe(true);
    expect(removalApprovalRequest.safeParse({ request_id: 'x' }).success).toBe(false);
    expect(removalApprovalRequest.safeParse({ device_id: ID }).success).toBe(false);
  });

  it('its own emails: removal_request (to the parents) and removal_approved (to the co-parent)', () => {
    for (const k of ['removal_request', 'removal_approved'] as const) {
      expect(FAMILY_EMAIL_TEMPLATES[k]).toEqual({ sendable: true, notification: true });
      expect(FAMILY_NOTIFICATION_TEMPLATES).toContain(k);
    }
  });
});
