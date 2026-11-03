import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { NotificationDTO } from '@openkin/contracts';
import { NotificationItem } from './NotificationBell';

/** OK-134 — one bell item as rendered: the shaped words, the link to the request, unread said in words (AC1, AC3, AC4). */
const n: NotificationDTO = {
  id: 'n1',
  kind: 'family.request_created',
  category: 'approvals',
  title: 'There’s a new request in Openkin',
  body: 'Open Openkin to see it and answer.',
  link: '/family/requests?request=r1',
  created_at: '2026-11-02T20:58:00Z',
  read_at: null,
  shaped: {
    tier: 'detail',
    id: 'n1',
    kind: 'family.request_created',
    child_id: 'c1',
    created_at: '2026-11-02T20:58:00Z',
    read_at: null,
    message_key: 'notify.request.more_time',
    vars: { child_name: 'Maya', minutes: 15 },
    link: '/family/requests?request=r1',
  },
};
const noop = () => undefined;

describe('a bell item (OK-134)', () => {
  const out = renderToStaticMarkup(
    <ul>
      <NotificationItem n={n} now={Date.parse('2026-11-02T21:00:00Z')} tz="UTC" onRead={noop} onClose={noop} />
    </ul>,
  );
  it('reads the shaped title, not the stored generic text', () => {
    expect(out).toContain('Maya asked for 15 more minutes');
    expect(out).not.toContain('There’s a new request');
  });
  it('is a link to Requests and alerts on that request, with a time and "unread" in words', () => {
    expect(out).toMatch(/<a[^>]*href="\/family\/requests\?request=r1"/);
    expect(out).toMatch(/<time dateTime="2026-11-02T20:58:00Z">2 min ago<\/time>/);
    expect(out).toContain(', unread');
  });
});
