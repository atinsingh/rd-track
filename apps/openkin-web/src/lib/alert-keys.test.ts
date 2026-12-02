import { describe, expect, it } from 'vitest';
import { REQUEST_MESSAGE_KEYS, allAlertMessageKeys, alertMessageKey, type AlertDTO, type NotificationDTO, type NotificationShapedDTO } from '@rd/contracts';
import { alertText } from './alerts';
import { translate, type Translate } from './i18n';
import { bellText } from './notifications';

/**
 * Batch 2b gate, code counsel CCc-5 (and CCc-4): every alert and notice key the contracts list
 * has real words in the alerts list and in the bell, in English and in French — never the
 * generic "Something about Maya needs your attention" or the server's "Clearkin needs your
 * attention". A new key fails here, in the lane that adds it.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const TZ = 'America/Toronto';
const DEVICE = '00000000-0000-4000-8000-000000000001';

/** One alert per listed key, as the list reads it (detail tier unless the key is about a teen). */
const SAMPLES: Record<string, Partial<AlertDTO> & Pick<AlertDTO, 'kind'>> = {
  'notify.alert.request_outcome.approve': { kind: 'request_outcome', request_kind: 'more_time', decision: 'approve', by_name: 'Ana Moreno' },
  'notify.alert.request_outcome.not_now': { kind: 'request_outcome', request_kind: 'more_time', decision: 'not_now', by_name: 'Ana Moreno' },
  'notify.alert.request_outcome.expired': { kind: 'request_outcome', request_kind: 'more_time', decision: 'expired' },
  'notify.alert.limit_reached.app_limit': { kind: 'limit_reached', rule_kind: 'app_limit', category: 'games' },
  'notify.alert.limit_reached.daily_budget': { kind: 'limit_reached', rule_kind: 'daily_budget' },
  'notify.alert.device_silent': { kind: 'device_silent', device_id: DEVICE, device_name: 'Leo’s tablet' },
  'notify.alert.device_silent.after_removal_approval': { kind: 'device_silent', device_id: DEVICE, device_name: 'Leo’s tablet', after: 'removal_approval', informational: true },
  'notify.alert.device_silent.after_removal_code': { kind: 'device_silent', device_id: DEVICE, device_name: 'Leo’s tablet', after: 'removal_code', informational: true },
  'notify.alert.device_back': { kind: 'device_back', device_id: DEVICE, device_name: 'Leo’s tablet' },
  'notify.alert.extension_off': { kind: 'extension_off', device_id: DEVICE, device_name: 'Leo’s tablet' },
  'notify.alert.unsupported_browser': { kind: 'unsupported_browser' },
  'notify.alert.admin_account': { kind: 'admin_account', device_id: DEVICE, device_name: 'Leo’s tablet' },
  'notify.alert.clock_changed': { kind: 'clock_changed', device_id: DEVICE, device_name: 'Leo’s tablet' },
  'notify.alert.age_notice': { kind: 'age_notice', notice: 'teen_switch' },
  'notify.alert.device_reenrolled.left': { kind: 'device_reenrolled', device_id: DEVICE, device_name: 'The family PC' },
  'notify.alert.device_reenrolled.joined': { kind: 'device_reenrolled', device_name: 'The family PC' },
  'notify.alert.removal_attempt': { tier: 'category', kind: 'removal_attempt', device_id: DEVICE, device_name: 'Leo’s tablet', count: 1, last_at: '2026-11-03T21:58:00Z' },
  'notify.alert.removal_attempt.admin_uninstall': { kind: 'removal_attempt', device_id: DEVICE, device_name: 'Maya’s MacBook', count: 1, last_at: '2026-11-03T21:58:00Z', admin_removal: true },
};
const dto = (s: Partial<AlertDTO>): AlertDTO => ({ tier: 'detail', id: 'a1', child_id: 'c1', created_at: '2026-11-03T21:58:00Z', ...s }) as AlertDTO;

const bell = (message_key: string, tier: 'detail' | 'category' = 'detail'): NotificationDTO => ({
  id: 'n1',
  kind: 'family.alert',
  category: 'devices',
  title: 'Clearkin needs your attention',
  body: 'Open Clearkin to see what needs your attention.',
  link: '/family/requests',
  created_at: '2026-11-03T21:58:00Z',
  read_at: null,
  shaped: { id: 'n1', kind: 'family.alert', child_id: 'c1', created_at: '2026-11-03T21:58:00Z', read_at: null, link: '/family/requests', tier, message_key, vars: { child_name: 'Leo' } } as NotificationShapedDTO,
});

describe('CCc-5 every listed key has real words, in both languages', () => {
  it('the samples cover exactly the listed alert keys, and each maps to its key', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...allAlertMessageKeys()].sort());
    for (const [key, s] of Object.entries(SAMPLES)) expect(alertMessageKey(dto(s)), key).toBe(key);
  });

  it('the alerts list: no listed key falls to the generic line', () => {
    for (const [key, s] of Object.entries(SAMPLES)) {
      for (const [t, locale] of [
        [en, 'en-CA'],
        [fr, 'fr-CA'],
      ] as const) {
        const { title } = alertText(t, dto(s), 'Leo', TZ, locale);
        expect(title, key).not.toBe(t('fam.alerts.other', { name: 'Leo' }));
        expect(title, key).not.toMatch(/\{|\}/);
      }
      expect(alertText(fr, dto(s), 'Leo', TZ, 'fr-CA').title, key).not.toBe(alertText(en, dto(s), 'Leo', TZ, 'en-CA').title);
    }
  });

  it('the bell: every alert and request key is worded, never the server’s generic text', () => {
    for (const key of [...allAlertMessageKeys(), ...REQUEST_MESSAGE_KEYS]) {
      const e = bellText(en, bell(key));
      const f = bellText(fr, bell(key));
      expect(e.title, key).not.toBe('Clearkin needs your attention');
      expect(e.title, key).toContain('Leo');
      expect(f.title, key).toContain('Leo');
      expect(f.title, key).not.toBe(e.title);
    }
  });
});

describe('CCc-5 the removal attempt (FR-38 (d)), the informational silence (CC-8) and removal outcomes', () => {
  it('"Leo tried to turn off Clearkin on Leo’s tablet", with the count, the same for a teen (no app or setting)', () => {
    const one = alertText(en, dto({ ...SAMPLES['notify.alert.removal_attempt']! }), 'Leo', TZ, 'en-CA');
    expect(one).toEqual({ title: 'Leo tried to turn off Clearkin on Leo’s tablet', body: 'Clearkin stayed on.' });
    const three = alertText(en, dto({ ...SAMPLES['notify.alert.removal_attempt']!, count: 3 }), 'Leo', TZ, 'en-CA');
    expect(three.body).toBe('3 attempts, the last at 4:58 pm. Clearkin stayed on.');
    // The detail form names the kind of attempt on the wire; the words name no app or setting either way.
    const detail = alertText(en, dto({ ...SAMPLES['notify.alert.removal_attempt']!, tier: 'detail', attempt: 'vpn' } as Partial<AlertDTO>), 'Leo', TZ, 'en-CA');
    expect(detail).toEqual(one);
    expect(alertText(fr, dto({ ...SAMPLES['notify.alert.removal_attempt']!, count: 3 }), 'Léo', TZ, 'fr-CA')).toEqual({
      title: 'Léo a essayé de désactiver Clearkin sur Leo’s tablet',
      body: '3 tentatives, la dernière à 16 h 58. Clearkin est resté actif.',
    });
  });

  it('"Clearkin was removed by an administrator of Maya’s MacBook"', () => {
    expect(alertText(en, dto(SAMPLES['notify.alert.removal_attempt.admin_uninstall']!), 'Maya', TZ, 'en-CA')).toEqual({
      title: 'Clearkin was removed by an administrator of Maya’s MacBook',
      body: 'Someone with the computer’s administrator password removed it. Rules no longer apply on that device.',
    });
  });

  it('a silence after an approval or a shown code reads as expected, not as a tamper', () => {
    expect(alertText(en, dto(SAMPLES['notify.alert.device_silent.after_removal_approval']!), 'Leo', TZ, 'en-CA')).toEqual({
      title: 'Leo’s tablet stopped checking in after you allowed its removal',
      body: 'Clearkin was probably removed while it was offline. There’s nothing else to do.',
    });
    expect(alertText(en, dto(SAMPLES['notify.alert.device_silent.after_removal_code']!), 'Leo', TZ, 'en-CA').title).toBe(
      'Leo’s tablet stopped checking in after a parent code was shown',
    );
  });

  it('the bell: "Leo tried to turn off Clearkin", the administrator’s removal, the informational silence', () => {
    expect(bellText(en, bell('notify.alert.removal_attempt', 'category')).title).toBe('Leo tried to turn off Clearkin on a device');
    expect(bellText(en, bell('notify.alert.removal_attempt.admin_uninstall')).title).toBe('Clearkin was removed by an administrator of Leo’s device');
    expect(bellText(en, bell('notify.alert.device_silent.after_removal_approval')).title).toBe('Leo’s device stopped checking in after you allowed its removal');
    expect(bellText(en, bell('notify.request.removal')).title).toBe('Leo asked to remove Clearkin from a device');
  });

  it('a removal request’s outcome says what was allowed', () => {
    const allowed = alertText(en, dto({ kind: 'request_outcome', request_kind: 'removal', decision: 'approve', by_name: 'Ana Moreno' }), 'Leo', TZ, 'en-CA');
    expect(allowed).toEqual({ title: 'Ana allowed Clearkin to be removed from Leo’s device', body: 'For 10 minutes, on that device only.' });
    expect(alertText(en, dto({ kind: 'request_outcome', request_kind: 'removal', decision: 'not_now', by_name: 'Marc Moreno' }), 'Leo', TZ, 'en-CA').title).toBe(
      'Marc said not now to Leo',
    );
  });
});
