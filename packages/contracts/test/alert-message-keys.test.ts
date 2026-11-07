import { describe, expect, it } from 'vitest';
import {
  ALERT_KINDS,
  ALERT_MESSAGE_KEYS,
  FAMILY_NOTICE_KEYS,
  FAMILY_NOTIFICATION_TEMPLATES,
  REQUEST_KINDS,
  REQUEST_MESSAGE_KEYS,
  alertMessageKey,
  allAlertMessageKeys,
} from '../src/index';

/**
 * Batch 2b gate, code counsel CCc-5: one contracts-level list of every alert and notice key the
 * bell, the alerts list and the emails word, so a new alert kind (or variant) fails CI in the
 * lane that adds it, not later as "Something about Maya needs your attention". The web and the
 * API test their catalogues against these lists.
 */
describe('CCc-5 every alert and notice key, listed once', () => {
  it('every alert kind has its keys, each under `notify.alert.<kind>`', () => {
    expect(Object.keys(ALERT_MESSAGE_KEYS).sort()).toEqual([...ALERT_KINDS].sort());
    for (const k of ALERT_KINDS) {
      expect(ALERT_MESSAGE_KEYS[k].length, k).toBeGreaterThan(0);
      for (const key of ALERT_MESSAGE_KEYS[k]) expect(key.startsWith(`notify.alert.${k}`), key).toBe(true);
    }
    expect(new Set(allAlertMessageKeys()).size).toBe(allAlertMessageKeys().length);
  });

  it('the variants of FR-38 (d), the informational silence (CC-8) and the two sides of a re-enrolment (CCc-4)', () => {
    expect(ALERT_MESSAGE_KEYS.removal_attempt).toEqual(['notify.alert.removal_attempt', 'notify.alert.removal_attempt.admin_uninstall']);
    expect(ALERT_MESSAGE_KEYS.device_silent).toEqual([
      'notify.alert.device_silent',
      'notify.alert.device_silent.after_removal_approval',
      'notify.alert.device_silent.after_removal_code',
    ]);
    expect(ALERT_MESSAGE_KEYS.device_reenrolled).toEqual(['notify.alert.device_reenrolled.left', 'notify.alert.device_reenrolled.joined']);
  });

  it('alertMessageKey: the one rule from an alert (a stored row, or its DTO) to its key, always a listed one', () => {
    const cases: [Parameters<typeof alertMessageKey>[0], string][] = [
      [{ kind: 'limit_reached', rule_kind: 'app_limit', category: 'games' }, 'notify.alert.limit_reached.app_limit'],
      [{ kind: 'limit_reached', rule_kind: 'daily_budget' }, 'notify.alert.limit_reached.daily_budget'],
      [{ kind: 'request_outcome', decision: 'not_now' }, 'notify.alert.request_outcome.not_now'],
      [{ kind: 'removal_attempt', count: 2 }, 'notify.alert.removal_attempt'],
      [{ kind: 'removal_attempt', count: 1, admin_removal: true }, 'notify.alert.removal_attempt.admin_uninstall'],
      [{ kind: 'device_silent' }, 'notify.alert.device_silent'],
      [{ kind: 'device_silent', after: 'removal_code' }, 'notify.alert.device_silent.after_removal_code'],
      // The family whose device left: the alert is about its own device (`device_id`).
      [{ kind: 'device_reenrolled', device_name: 'PC', device_id: '00000000-0000-4000-8000-000000000001' }, 'notify.alert.device_reenrolled.left'],
      // The family it joined: about the link it approved (no device of its own yet).
      [{ kind: 'device_reenrolled', device_name: 'PC' }, 'notify.alert.device_reenrolled.joined'],
      [{ kind: 'extension_off', browser: 'chrome' }, 'notify.alert.extension_off'],
    ];
    for (const [a, key] of cases) {
      expect(alertMessageKey(a), JSON.stringify(a)).toBe(key);
      expect(allAlertMessageKeys()).toContain(key);
    }
  });

  it('every request kind has its bell key', () => {
    expect([...REQUEST_MESSAGE_KEYS]).toEqual(REQUEST_KINDS.map((k) => `notify.request.${k}`));
  });

  it('every family notice template has its server keys (and removal protection its on/off variants)', () => {
    for (const t of FAMILY_NOTIFICATION_TEMPLATES) expect(FAMILY_NOTICE_KEYS).toContain(`notify.family.${t}`);
    expect(FAMILY_NOTICE_KEYS).toContain('notify.family.removal_protection_changed.on');
    expect(FAMILY_NOTICE_KEYS).toContain('notify.family.removal_protection_changed.off');
  });
});
