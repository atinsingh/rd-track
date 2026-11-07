import { describe, expect, it } from 'vitest';
import type { NotificationDTO, NotificationShapedDTO } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import { bellText } from './notifications';

/**
 * OK-134 — the bell's words, rebuilt at read from the shaped item (`shapeNotification`): the
 * child's name in-app; an app or minutes only when the server's detail-tier item carries them; a
 * teen's item names a category at most (FR-5, NFR-2). EN and FR.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);

const base: NotificationDTO = {
  id: 'n1',
  kind: 'family.request_created',
  category: 'approvals',
  title: 'There’s a new request in Openkin',
  body: 'Open Openkin to see it and answer.',
  link: '/family/requests?request=r1',
  created_at: '2026-11-02T20:58:00Z',
  read_at: null,
};
const item = (shaped: Pick<NotificationShapedDTO, 'tier' | 'message_key'> & { vars: Record<string, unknown> }): NotificationDTO => ({
  ...base,
  shaped: { id: 'n1', kind: base.kind, child_id: 'c1', created_at: base.created_at, read_at: null, link: base.link, ...shaped } as NotificationShapedDTO,
});

describe('requests (OK-134 AC1, CCb-15)', () => {
  it('Maya (detail): "Maya asked for 15 more minutes"', () => {
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.request.more_time', vars: { child_name: 'Maya', minutes: 15 } }))).toEqual({
      title: 'Maya asked for 15 more minutes',
      body: 'Open Requests and alerts to answer.',
    });
    expect(bellText(fr, item({ tier: 'detail', message_key: 'notify.request.more_time', vars: { child_name: 'Maya', minutes: 15 } })).title).toBe('Maya a demandé 15 minutes de plus');
  });
  it('Sam (a teen): "Sam asked for more time", "Sam asked to unblock a site" — no minutes, no site', () => {
    expect(bellText(en, item({ tier: 'category', message_key: 'notify.request.more_time', vars: { child_name: 'Sam' } })).title).toBe('Sam asked for more time');
    expect(bellText(en, item({ tier: 'category', message_key: 'notify.request.unblock_site', vars: { child_name: 'Sam' } })).title).toBe('Sam asked to unblock a site');
    expect(bellText(fr, item({ tier: 'category', message_key: 'notify.request.unblock_site', vars: { child_name: 'Sam' } })).title).toBe('Sam a demandé de débloquer un site');
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.request.unblock_app', vars: { child_name: 'Leo' } })).title).toBe('Leo asked to unblock an app');
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.request.removal', vars: { child_name: 'Leo' } })).title).toBe('Leo asked to remove Openkin from a device');
  });
});

describe('alerts (OK-134 AC1; OK-133 wording)', () => {
  it('Maya’s app limit names the app and its time; Sam’s names the category only', () => {
    const maya = bellText(en, item({ tier: 'detail', message_key: 'notify.alert.limit_reached.app_limit', vars: { child_name: 'Maya', app: 'com.mojang.minecraft', minutes: 90 } }));
    expect(maya).toEqual({ title: 'Maya reached the Minecraft limit (1 h 30)', body: 'Open Requests and alerts to see it.' });
    expect(bellText(en, item({ tier: 'category', message_key: 'notify.alert.limit_reached.app_limit', vars: { child_name: 'Sam', category: 'games' } })).title).toBe('Sam reached a Games limit');
    expect(bellText(fr, item({ tier: 'category', message_key: 'notify.alert.limit_reached.app_limit', vars: { child_name: 'Sam', category: 'games' } })).title).toBe('Sam a atteint une limite Jeux');
    // A protected app left out by the server: no name to show.
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.alert.limit_reached.app_limit', vars: { child_name: 'Maya' } })).title).toBe('Maya reached an app limit');
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.alert.limit_reached.daily_budget', vars: { child_name: 'Maya' } })).title).toBe('Maya reached today’s screen time limit');
  });
  it('device alerts name the child, never a browser or a device', () => {
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.alert.device_silent', vars: { child_name: 'Leo' } })).title).toBe('Leo’s device stopped checking in');
    expect(bellText(en, item({ tier: 'category', message_key: 'notify.alert.extension_off', vars: { child_name: 'Sam' } })).title).toBe('The Openkin browser extension is off on Sam’s device');
    expect(bellText(fr, item({ tier: 'detail', message_key: 'notify.alert.device_silent', vars: { child_name: 'Léo' } })).title).toBe('L’appareil de Léo ne donne plus de nouvelles');
  });
  it('the other parent’s outcome: "+15 min", "not now", "wasn’t answered"', () => {
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.alert.request_outcome.approve', vars: { child_name: 'Maya', minutes: 15 } })).title).toBe('Maya’s request was answered: +15 min');
    expect(bellText(en, item({ tier: 'category', message_key: 'notify.alert.request_outcome.approve', vars: { child_name: 'Sam' } })).title).toBe('Sam’s request was allowed');
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.alert.request_outcome.not_now', vars: { child_name: 'Maya' } })).title).toBe('Maya’s request was answered: not now');
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.alert.request_outcome.expired', vars: { child_name: 'Maya' } })).title).toBe('Maya’s request wasn’t answered');
  });
  it('every kind has words in both languages', () => {
    for (const k of ['device_back', 'unsupported_browser', 'admin_account', 'clock_changed', 'age_notice', 'device_reenrolled.left', 'device_reenrolled.joined']) {
      const e = bellText(en, item({ tier: 'detail', message_key: `notify.alert.${k}`, vars: { child_name: 'Leo' } }));
      const f = bellText(fr, item({ tier: 'detail', message_key: `notify.alert.${k}`, vars: { child_name: 'Leo' } }));
      expect(e.title).toContain('Leo');
      expect(f.title).toContain('Leo');
      expect(f.title).not.toBe(e.title);
    }
  });
});

describe('anything else', () => {
  it('a row without a shape (a business notice, an account notice) keeps the server’s text', () => {
    expect(bellText(en, { ...base })).toEqual({ title: base.title, body: base.body });
  });
  it('an unknown key falls back to the server’s generic text', () => {
    expect(bellText(en, item({ tier: 'detail', message_key: 'notify.alert.something_new', vars: { child_name: 'Maya' } }))).toEqual({ title: base.title, body: base.body });
  });
});
