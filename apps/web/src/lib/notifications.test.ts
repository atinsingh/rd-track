import { describe, expect, it } from 'vitest';
import type { NotificationDTO } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import { ago, bellLabel, groupNotifications } from './notifications';

const n = (id: string, created_at: string, read = false): NotificationDTO => ({
  id,
  kind: 'k',
  category: 'approvals',
  title: id,
  body: '',
  link: null,
  created_at,
  read_at: read ? created_at : null,
});

describe('notification helpers', () => {
  const now = Date.parse('2026-10-29T12:00:00Z');
  it('says how long ago', () => {
    expect(ago('2026-10-29T11:59:30Z', now, 'UTC')).toBe('just now');
    expect(ago('2026-10-29T11:48:00Z', now, 'UTC')).toBe('12 min ago');
    expect(ago('2026-10-29T09:00:00Z', now, 'UTC')).toBe('3 h ago');
    expect(ago('2026-10-28T09:00:00Z', now, 'UTC')).toBe('yesterday');
    expect(ago('2026-10-20T09:00:00Z', now, 'UTC')).toBe('20 Oct');
  });
  it('puts unread first, each group newest first', () => {
    const g = groupNotifications([n('a', '2026-10-29T08:00:00Z', true), n('b', '2026-10-29T09:00:00Z'), n('c', '2026-10-29T10:00:00Z')]);
    expect(g.map((x) => [x.label, x.items.map((i) => i.id)])).toEqual([
      ['New', ['c', 'b']],
      ['Earlier', ['a']],
    ]);
    expect(groupNotifications([])).toEqual([]);
  });
  it('labels the bell', () => {
    expect(bellLabel(0)).toEqual({ label: 'Notifications', badge: null });
    expect(bellLabel(3)).toEqual({ label: 'Notifications, 3 unread', badge: '3' });
    expect(bellLabel(12).badge).toBe('9+');
  });
  it('past nine, the label says the badge’s own words, so the name contains the visible text (axe label-content-name-mismatch)', () => {
    expect(bellLabel(9)).toEqual({ label: 'Notifications, 9 unread', badge: '9' });
    expect(bellLabel(10)).toEqual({ label: 'Notifications, 9+ unread', badge: '9+' });
    expect(bellLabel(42)).toEqual({ label: 'Notifications, 9+ unread', badge: '9+' });
    const fr: Translate = (k, v) => translate('fr', k, v);
    expect(bellLabel(42, fr)).toEqual({ label: 'Notifications, 9+ non lues', badge: '9+' });
    expect(bellLabel(3, fr)).toEqual({ label: 'Notifications, 3 non lues', badge: '3' });
    for (const n of [1, 9, 10, 99]) {
      const { label, badge } = bellLabel(n);
      expect(label).toContain(badge!);
    }
  });
});
