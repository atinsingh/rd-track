import { describe, expect, it, vi } from 'vitest';
import type { FamilyDeviceDTO } from '@rd/contracts';
import { ApiError, describeError } from './api';
import { translate } from './i18n';
import { en as EN } from './messages/en';
import { fr as FR } from './messages/fr';
import { canShowCode, deviceDetail, formatParentCode, groupByChild, isConsentLocked, protectionSummaryLabel, visibleCodes } from './removal';
import { isStepUpRequired, runWithStepUp, stepUpErrorKey } from './stepUp';

/**
 * OK-164 (PRD FR-7, FR-87, NFR-22): the logic behind the Removal protection screen, the Allow
 * removal sheet and the "Confirm it's you" step-up. The components render these.
 */
const en = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]) => translate('en', key, vars);
const fr = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]) => translate('fr', key, vars);

const dev = (over: Partial<FamilyDeviceDTO> = {}): FamilyDeviceDTO => ({
  id: 'd1',
  child_id: 'c1',
  child_name: 'Maya',
  name: 'Maya’s MacBook',
  os: 'macos',
  removal_protection: 'on',
  protection: 'protected',
  effective: 'on',
  turned_off_at: null,
  parent_code: true,
  removal_allowed_until: null,
  last_seen_at: null,
  online: false,
  ...over,
});

const stepUp = () => new ApiError(403, 'step_up_required', 'Sign in again to do this.', null);

describe('runWithStepUp (AC3: on 403 step_up_required, confirm, then retry once)', () => {
  it('runs the action once when it needs no step-up', async () => {
    const action = vi.fn().mockResolvedValue('ok');
    const confirm = vi.fn();
    expect(await runWithStepUp(action, confirm)).toEqual({ done: true, value: 'ok' });
    expect(action).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks, then retries the same action once after the parent confirms', async () => {
    const action = vi.fn().mockRejectedValueOnce(stepUp()).mockResolvedValueOnce({ code: '12345678' });
    const confirm = vi.fn().mockResolvedValue(true);
    expect(await runWithStepUp(action, confirm)).toEqual({ done: true, value: { code: '12345678' } });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledTimes(2);
  });

  it('cancelling leaves nothing done: no retry', async () => {
    const action = vi.fn().mockRejectedValue(stepUp());
    const confirm = vi.fn().mockResolvedValue(false);
    expect(await runWithStepUp(action, confirm)).toEqual({ done: false });
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('retries only once: a second step_up_required is thrown', async () => {
    const action = vi.fn().mockRejectedValue(stepUp());
    const confirm = vi.fn().mockResolvedValue(true);
    await expect(runWithStepUp(action, confirm)).rejects.toMatchObject({ code: 'step_up_required' });
    expect(action).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('any other error is thrown as is, with no prompt', async () => {
    const action = vi.fn().mockRejectedValue(new ApiError(409, 'device_ended', 'Clearkin is already off on this device.', null));
    const confirm = vi.fn();
    await expect(runWithStepUp(action, confirm)).rejects.toMatchObject({ code: 'device_ended' });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('recognises the step-up error and words the step-up failures', () => {
    expect(isStepUpRequired(stepUp())).toBe(true);
    expect(isStepUpRequired(new ApiError(403, 'forbidden', 'x', null))).toBe(false);
    expect(isStepUpRequired(new Error('x'))).toBe(false);
    expect(stepUpErrorKey(new ApiError(401, 'step_up_failed', 'x', null))).toBe('rp.stepUp.wrong');
    expect(stepUpErrorKey(new ApiError(401, 'mfa_code_required', 'x', null))).toBe('rp.stepUp.needCode');
    expect(stepUpErrorKey(new ApiError(429, 'rate_limited', 'x', null))).toBe('rp.stepUp.tooMany');
    expect(stepUpErrorKey(new ApiError(0, 'network_error', 'x', null))).toBeNull();
  });
});

describe('device lines (AC1, FR-7b: what each platform can and cannot do)', () => {
  const tz = 'America/Toronto';
  const now = Date.parse('2026-11-02T15:00:00Z');
  it('a protected computer says only a parent can remove it, and that its admin still can', () => {
    expect(deviceDetail(en, dev(), tz, now)).toBe('Protected. Only a parent can remove Clearkin from Maya’s account. A Mac admin can still remove it.');
    expect(deviceDetail(en, dev({ os: 'windows', name: 'PC' }), tz, now)).toMatch(/A Windows admin can still remove it\.$/);
    expect(deviceDetail(en, dev({ os: 'linux' }), tz, now)).toMatch(/An admin of this computer can still remove it\.$/);
  });
  it('iOS is Screen Time; Android has the parity line (ADR-0016 rev 4)', () => {
    expect(deviceDetail(en, dev({ os: 'ios' }), tz, now)).toBe('Protected by Screen Time. Deleting Clearkin needs your approval.');
    expect(deviceDetail(en, dev({ os: 'android' }), tz, now)).toBe('Protected. Only a parent can remove Clearkin.');
  });
  it('not protected yet, and turned off (with when)', () => {
    expect(deviceDetail(en, dev({ protection: 'not_protected', removal_protection: 'off' }), tz, now)).toBe('Not protected yet. Maya can remove Clearkin from this device.');
    expect(deviceDetail(en, dev({ protection: 'turned_off', removal_protection: 'off', turned_off_at: '2026-11-02T14:58:00Z' }), tz, now)).toMatch(/^Turned off .+\. Maya can remove Clearkin from this device\.$/);
  });
  it('an open approval is named with its end time', () => {
    expect(deviceDetail(en, dev({ removal_allowed_until: '2026-11-02T15:10:00Z' }), tz, now)).toMatch(/Removal allowed until 10:10/);
    // Past its end, it is no longer mentioned.
    expect(deviceDetail(en, dev({ removal_allowed_until: '2026-11-02T14:10:00Z' }), tz, now)).not.toMatch(/allowed until/);
  });
  it('French too', () => {
    expect(deviceDetail(fr, dev(), tz, now)).toMatch(/^Protégé\. Seul un parent peut retirer Clearkin/);
  });
});

describe('the parent code (AC2, AC4)', () => {
  it('is shown as two groups of four digits', () => {
    expect(formatParentCode('12345678')).toBe('1234 5678');
  });
  it('is offered only for a protected device with a secret, never on iOS', () => {
    expect(canShowCode(dev())).toBe(true);
    expect(canShowCode(dev({ os: 'ios' }))).toBe(false);
    expect(canShowCode(dev({ parent_code: false }))).toBe(false);
    expect(canShowCode(dev({ protection: 'not_protected', removal_protection: 'off' }))).toBe(false);
  });
  it('shows the current code until its step ends, then the next one if it was given', () => {
    const r = { code: '11112222', counter: 10, expires_at: '2026-11-02T15:10:00.000Z', next: { code: '33334444', counter: 11, expires_at: '2026-11-02T15:20:00.000Z' } };
    expect(visibleCodes(r, Date.parse('2026-11-02T15:09:00Z'))).toEqual({ current: { code: '11112222', expires_at: r.expires_at }, next: { code: '33334444', expires_at: r.next.expires_at } });
    expect(visibleCodes(r, Date.parse('2026-11-02T15:10:00Z'))).toEqual({ current: { code: '33334444', expires_at: r.next.expires_at }, next: null });
    expect(visibleCodes(r, Date.parse('2026-11-02T15:20:00Z'))).toEqual({ current: null, next: null });
    const single = { code: '11112222', counter: 10, expires_at: '2026-11-02T15:10:00.000Z' };
    expect(visibleCodes(single, Date.parse('2026-11-02T15:01:00Z'))).toEqual({ current: { code: '11112222', expires_at: single.expires_at }, next: null });
  });
});

describe('the Rules row and the grouping', () => {
  it('summarises: "On for 2 of 3 devices"', () => {
    const p = (protection: FamilyDeviceDTO['protection']) => dev({ protection });
    expect(protectionSummaryLabel(en, [p('protected'), p('protected'), p('not_protected')])).toBe('On for 2 of 3 devices');
    expect(protectionSummaryLabel(en, [p('protected'), p('protected')])).toBe('On');
    expect(protectionSummaryLabel(en, [p('turned_off')])).toBe('Off');
    expect(protectionSummaryLabel(en, [])).toBe('No devices yet');
    expect(protectionSummaryLabel(fr, [p('protected'), p('protected'), p('not_protected')])).toBe('Activée sur 2 des 3 appareils');
  });
  it('groups devices by child, in the order given', () => {
    const g = groupByChild([dev({ id: 'a' }), dev({ id: 'b', child_id: 'c2', child_name: 'Sam' }), dev({ id: 'c' })]);
    expect(g.map((x) => [x.childName, x.devices.map((d) => d.id)])).toEqual([
      ['Maya', ['a', 'c']],
      ['Sam', ['b']],
    ]);
  });
});

describe('CR1v-2: turning protection on while consent is revoked or rejected (403 consent_required)', () => {
  it('is recognised as the consent lock, and only that', () => {
    expect(isConsentLocked(new ApiError(403, 'consent_required', 'x', null, { message_key: 'error.consent_required' }))).toBe(true);
    // The old, undocumented 409 is not the contract.
    expect(isConsentLocked(new ApiError(409, 'consent_not_verified', 'x', null))).toBe(false);
    expect(isConsentLocked(new ApiError(403, 'step_up_required', 'x', null))).toBe(false);
    expect(isConsentLocked(new Error('x'))).toBe(false);
  });
  it('says why, in EN and FR', () => {
    expect(en('rp.locked')).toBe('Removal protection stays off while your consent isn’t confirmed.');
    expect(fr('rp.locked')).not.toBe(en('rp.locked'));
  });
});

describe('code counsel v1.2 CC-2: the line follows the effective state', () => {
  it('"Protected" only once the device has confirmed; until then it is waiting', () => {
    expect(deviceDetail(en, dev({ effective: 'waiting' }), 'America/Toronto')).toBe('Waiting for Maya’s MacBook to confirm protection. Maya can still remove Clearkin until then.');
    expect(deviceDetail(fr, dev({ effective: 'waiting' }), 'America/Toronto')).toMatch(/^En attente de Maya’s MacBook/);
    expect(deviceDetail(en, dev({ effective: 'waiting' }), 'America/Toronto')).not.toMatch(/Protected/);
    expect(deviceDetail(en, dev({ effective: 'on' }), 'America/Toronto')).toMatch(/^Protected\./);
  });

  it('a device that can’t hold protection says so', () => {
    expect(deviceDetail(en, dev({ os: 'android', effective: 'unsupported' }), 'America/Toronto')).toBe('This device can’t hold removal protection yet. Maya can remove Clearkin, and you’re told if it happens.');
  });

  it('code counsel Batch 2 CCb-1: a computer that can’t hold protection yet says so, in EN and FR, never "Protected"', () => {
    for (const os of ['macos', 'windows', 'linux']) {
      const line = deviceDetail(en, dev({ os, effective: 'unsupported' }), 'America/Toronto');
      expect(line, os).toBe('Not supported on this computer yet. Clearkin can’t stop Maya removing it here, and you’re told if it happens.');
      expect(line).not.toMatch(/Protected/);
      expect(deviceDetail(fr, dev({ os, effective: 'unsupported' }), 'America/Toronto'), os).toBe(
        'Pas encore pris en charge sur cet ordinateur. Clearkin ne peut pas empêcher Maya de le retirer ici, et vous êtes averti si cela arrive.',
      );
    }
    expect(en('rp.badge.unsupported')).toBe('Not supported yet');
    expect(fr('rp.badge.unsupported')).toBe('Pas encore pris en charge');
  });

  it('Android has the parity wording (ADR-0016 rev 4), only once confirmed', () => {
    expect(deviceDetail(en, dev({ os: 'android', effective: 'on' }), 'America/Toronto')).toBe('Protected. Only a parent can remove Clearkin.');
    expect(deviceDetail(fr, dev({ os: 'android', effective: 'on' }), 'America/Toronto')).toBe('Protégé. Seul un parent peut retirer Clearkin.');
    expect(deviceDetail(en, dev({ os: 'android', effective: 'waiting' }), 'America/Toronto')).toMatch(/^Waiting for/);
    // No out-of-date Android wording left anywhere in the catalogues.
    for (const cat of [EN, FR]) for (const [k, text] of Object.entries(cat)) expect(String(text), k).not.toMatch(/can’t fully stop|ne peut pas tout à fait|ne peut pas empêcher complètement|Removal alerts are on/i);
  });
});

describe('DEF-UAT-2G-02 the toggle’s consent refusal reads as the protection line', () => {
  it('maps error.removal_protection_consent_required to rp.locked, whatever the server’s words', () => {
    const e = new ApiError(403, 'consent_required', 'No device can connect until we do.', null, { message_key: 'error.removal_protection_consent_required' });
    expect(describeError(e)).toBe(en('rp.locked'));
    expect(isConsentLocked(e)).toBe(true);
  });
});
