import { FAMILY_NOTICE_KEYS, allAlertMessageKeys } from '@openkin/contracts';
import { describe, expect, it } from 'vitest';
import { lang } from '../src/i18n';
import type { ServerMessageKey } from '../src/i18n/messages/en';
import { en } from '../src/i18n/messages/en';
import { fr } from '../src/i18n/messages/fr';
import { bellMessageKey } from '../src/modules/engine/family-bell';

/**
 * Batch 2b gate, code counsel CCc-5: the server words what it renders — each family notice's
 * generic bell text (`notify.family.<template>[.<variant>].title|body`) — in both languages,
 * and the bell's per-alert key is always one the contracts list (the web words those).
 */
describe('CCc-5 the server catalogue has every family notice key it renders, EN and FR', () => {
  it('every listed notice key has a title and a body in both catalogues, worded apart', () => {
    for (const k of FAMILY_NOTICE_KEYS) {
      for (const part of ['title', 'body'] as const) {
        const key = `${k}.${part}` as ServerMessageKey;
        expect(en[key], key).toBeTruthy();
        expect((fr as Record<string, string>)[key], key).toBeTruthy();
        expect(lang('fr-CA').t(key), key).not.toBe(lang('en-CA').t(key));
      }
    }
  });

  it('the bell’s alert key is the contracts’ rule (a listed key), for every variant', () => {
    const keys = allAlertMessageKeys();
    const rows: { kind: string; device_id: string | null; data: Record<string, unknown> }[] = [
      { kind: 'removal_attempt', device_id: 'd', data: { count: 2, last_at: '2026-11-03T21:58:00Z' } },
      { kind: 'removal_attempt', device_id: 'd', data: { count: 1, last_at: '2026-11-03T21:58:00Z', admin_removal: true } },
      { kind: 'device_silent', device_id: 'd', data: { after: 'removal_approval' } },
      { kind: 'device_reenrolled', device_id: 'd', data: { device_name: 'PC' } },
      { kind: 'device_reenrolled', device_id: null, data: { device_name: 'PC' } },
      { kind: 'limit_reached', device_id: 'd', data: { rule_kind: 'app_limit', category: 'games' } },
    ];
    for (const r of rows) expect(keys, JSON.stringify(r)).toContain(bellMessageKey(r.kind, r.data, r.device_id));
    expect(bellMessageKey('device_reenrolled', { device_name: 'PC' }, 'd')).toBe('notify.alert.device_reenrolled.left');
    expect(bellMessageKey('device_reenrolled', { device_name: 'PC' }, null)).toBe('notify.alert.device_reenrolled.joined');
  });
});
