import { describe, expect, it } from 'vitest';
import type { AlertDTO, RequestDTO } from '@openkin/contracts';
import { ApiError } from './api';
import { alertText, alertTime, groupAlerts, listedAlerts } from './alerts';
import { translate, type Translate } from './i18n';
import { outcomeOfError, outcomeText } from './requests';

/**
 * OK-135 — the alerts list's words (FR-37, FR-5; board Requests.dc.html "Earlier today"): a
 * title and a body per kind, a teen's in category form, the time as the board writes it, the
 * day groups, and the unblock answers a co-parent gave first (AC8). EN and FR.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const TZ = 'America/Toronto';
// 3 Nov 2026, 17:00 in Toronto (EST).
const NOW = Date.parse('2026-11-03T22:00:00Z');

const alert = (over: Partial<AlertDTO> & Pick<AlertDTO, 'kind'>): AlertDTO =>
  ({ tier: 'detail', id: 'a1', child_id: 'maya', created_at: '2026-11-03T21:58:00Z', ...over }) as AlertDTO;

describe('titles and bodies per kind (AC3)', () => {
  it('a device that stopped checking in, and came back', () => {
    expect(alertText(en, alert({ kind: 'device_silent', device_name: 'Leo’s tablet' }), 'Leo', TZ, 'en-CA')).toEqual({
      title: 'Leo’s tablet stopped checking in',
      body: 'It may be off or out of battery.',
    });
    expect(alertText(en, alert({ kind: 'device_silent', device_name: 'Leo’s tablet', closed_at: '2026-11-03T19:05:00Z', closed_reason: 'device_back' }), 'Leo', TZ, 'en-CA').body).toBe(
      'It may be off or out of battery. Back online at 2:05 pm.',
    );
    expect(alertText(en, alert({ kind: 'device_silent' }), 'Leo', TZ, 'en-CA').title).toBe('Leo’s device stopped checking in');
  });
  it('limits: Maya’s app and time; Sam’s category only', () => {
    expect(alertText(en, alert({ kind: 'limit_reached', rule_kind: 'app_limit', app: 'com.mojang.minecraft', minutes: 90 } as Partial<AlertDTO> as AlertDTO), 'Maya', TZ, 'en-CA').title).toBe(
      'Maya reached the Minecraft limit (1 h 30)',
    );
    const sam = alertText(en, alert({ tier: 'category', kind: 'limit_reached', rule_kind: 'app_limit', category: 'games' }), 'Sam', TZ, 'en-CA');
    expect(sam.title).toBe('Sam reached a Games limit');
    expect(alertText(en, alert({ kind: 'limit_reached', rule_kind: 'daily_budget' }), 'Maya', TZ, 'en-CA').title).toBe('Maya reached today’s screen time limit');
  });
  it('the extension: Maya’s names the browser; Sam’s does not (FR-81)', () => {
    expect(alertText(en, alert({ kind: 'extension_off', browser: 'chrome', device_name: 'Maya’s MacBook' } as Partial<AlertDTO> as AlertDTO), 'Maya', TZ, 'en-CA').title).toBe(
      'The Openkin extension is off in Chrome on Maya’s MacBook',
    );
    expect(alertText(en, alert({ tier: 'category', kind: 'extension_off', device_name: 'Sam’s Windows laptop' }), 'Sam', TZ, 'en-CA').title).toBe(
      'The Openkin browser extension is off on Sam’s Windows laptop',
    );
  });
  it('an outcome the list still shows: who answered and what', () => {
    expect(alertText(en, alert({ kind: 'request_outcome', request_kind: 'more_time', decision: 'approve', by_name: 'Ana Moreno', minutes: 15 } as Partial<AlertDTO> as AlertDTO), 'Maya', TZ, 'en-CA').title).toBe(
      'Ana gave Maya +15 min',
    );
    expect(alertText(en, alert({ kind: 'request_outcome', request_kind: 'unblock_site', decision: 'approve', by_name: 'Ana Moreno' }), 'Leo', TZ, 'en-CA')).toEqual({
      title: 'Ana allowed Leo’s request',
      body: 'It is on the always-allowed list now.',
    });
    expect(alertText(en, alert({ kind: 'request_outcome', request_kind: 'more_time', decision: 'expired' }), 'Maya', TZ, 'en-CA').title).toBe('Maya’s request wasn’t answered');
  });
  it('every kind has a title in both languages', () => {
    for (const kind of ['device_back', 'unsupported_browser', 'admin_account', 'clock_changed', 'age_notice', 'device_reenrolled'] as const) {
      const a = alert({ kind, device_name: 'Leo’s tablet' } as Partial<AlertDTO> as AlertDTO);
      expect(alertText(en, a, 'Leo', TZ, 'en-CA').title).toMatch(/Leo/);
      expect(alertText(fr, a, 'Leo', TZ, 'fr-CA').title).toMatch(/Leo/);
      expect(alertText(fr, a, 'Leo', TZ, 'fr-CA').title).not.toBe(alertText(en, a, 'Leo', TZ, 'en-CA').title);
    }
  });
  it('in French', () => {
    expect(alertText(fr, alert({ tier: 'category', kind: 'limit_reached', rule_kind: 'app_limit', category: 'games' }), 'Sam', TZ, 'fr-CA').title).toBe('Sam a atteint une limite Jeux');
    expect(alertText(fr, alert({ kind: 'device_silent', device_name: 'Tablette de Léo', closed_at: '2026-11-03T19:05:00Z' }), 'Léo', TZ, 'fr-CA')).toEqual({
      title: 'Tablette de Léo ne donne plus de nouvelles',
      body: 'Il est peut-être éteint ou sans batterie. De retour en ligne à 14 h 05.',
    });
  });
});

describe('time and days (AC3)', () => {
  it('the time as the board writes it', () => {
    expect(alertTime(alert({ kind: 'device_back', created_at: '2026-11-03T21:58:00Z' }), TZ, 'en-CA')).toBe('4:58 pm');
    expect(alertTime(alert({ kind: 'device_back', created_at: '2026-11-03T21:58:00Z' }), TZ, 'fr-CA')).toBe('16 h 58');
  });
  it('"Earlier today", "Yesterday", then the date; newest first in each', () => {
    const items = [
      alert({ id: 'old', kind: 'device_back', created_at: '2026-10-30T15:00:00Z' }),
      alert({ id: 't1', kind: 'device_back', created_at: '2026-11-03T14:00:00Z' }),
      alert({ id: 'y', kind: 'device_back', created_at: '2026-11-02T23:00:00Z' }),
      alert({ id: 't2', kind: 'device_back', created_at: '2026-11-03T21:00:00Z' }),
    ];
    expect(groupAlerts(en, items, TZ, NOW).map((g) => [g.label, g.items.map((a) => a.id)])).toEqual([
      ['Earlier today', ['t2', 't1']],
      ['Yesterday', ['y']],
      [expect.stringMatching(/30 Oct|Oct 30/), ['old']],
    ]);
    expect(groupAlerts(fr, items.slice(1, 2), TZ, NOW)[0]!.label).toBe('Plus tôt aujourd’hui');
  });
  it('an outcome whose request is in the list is shown by the request, not twice', () => {
    const req = { id: 'r1' } as RequestDTO;
    const items = [alert({ id: 'o1', kind: 'request_outcome', request_id: 'r1' }), alert({ id: 'o2', kind: 'request_outcome', request_id: 'r2' }), alert({ id: 'x', kind: 'device_back' })];
    expect(listedAlerts(items, [req]).map((a) => a.id)).toEqual(['o2', 'x']);
  });
});

describe('a co-parent answered an unblock first (AC8)', () => {
  const refused = (decision: 'approve' | 'not_now') =>
    new ApiError(409, 'already_answered', 'already', null, { answered_by_name: 'Marc Moreno', answer: decision === 'approve' ? 'Allowed' : 'Not now', decision, answered_at: '2026-11-03T21:00:00Z' });
  it('"Marc already allowed it." / "Marc said not now."', () => {
    expect(outcomeText(en, outcomeOfError(refused('approve'), 'unblock_site')!)).toBe('Marc already allowed it.');
    expect(outcomeText(en, outcomeOfError(refused('not_now'), 'unblock_site')!)).toBe('Marc said not now.');
    expect(outcomeText(fr, outcomeOfError(refused('approve'), 'unblock_site')!)).toBe('Marc l’a déjà permis.');
  });
  it('more time keeps "Marc already answered: +30 min"', () => {
    const e = new ApiError(409, 'already_answered', 'already', null, { answered_by_name: 'Marc Moreno', answer: '+30 min', decision: 'approve', minutes: 30, answered_at: '2026-11-03T21:00:00Z' });
    expect(outcomeText(en, outcomeOfError(e, 'more_time')!)).toBe('Marc already answered: +30 min');
  });
});
