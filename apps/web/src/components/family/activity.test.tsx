import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ActivityDetailDTO } from '@openkin/contracts';
import { ActivityDetailView } from './Activity';

/**
 * OK-137 — the under-13 activity view as rendered (server markup; the range switch, the tabs'
 * keys, axe and FR run in the e2e suite). Board: Activity.dc.html.
 */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

const maya: ActivityDetailDTO = {
  tier: 'detail',
  child_id: 'maya',
  range: 'today',
  from: '2026-11-02',
  to: '2026-11-02',
  total: 155,
  footer_facts: ['messages_never_shown'],
  sites: [
    { domain: 'google.com', category: 'browsing', minutes: 12, visits: 3, blocked: false, attempts: 0 },
    { domain: 'roblox.com', category: 'games', minutes: 0, visits: 0, blocked: true, attempts: 2 },
  ],
  apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70 }],
  videos: [{ title: 'How to build a redstone door', category: 'games', minutes: 14 }],
  devices: [{ device_id: '00000000-0000-4000-8000-0000000000d1', name: 'Maya’s MacBook', os: 'macos', online: true, last_seen_at: null }],
};
const rules = { safe_search: true, allowed_domains: [] };

describe('ActivityDetailView (OK-137)', () => {
  it('AC1, AC4, AC7: the tabs are a tablist reading exactly Websites | Apps and social; no YouTube tab', () => {
    const out = html(<ActivityDetailView name="Maya" activity={maya} rules={rules} tab="sites" onTab={() => undefined} />);
    expect(out).toMatch(/role="tablist"/);
    const tabs = [...out.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(tabs).toEqual(['Websites', 'Apps and social']);
    expect(out).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Websites</);
    expect(out).toMatch(/role="tabpanel"/);
    expect(text(out)).not.toContain('YouTube');
    expect(text(out)).not.toContain('redstone');
  });

  it('AC1, AC7: site rows: domain, category and note, time; Blocked is text', () => {
    const words = text(html(<ActivityDetailView name="Maya" activity={maya} rules={rules} tab="sites" onTab={() => undefined} />));
    expect(words).toMatch(/google\.com Search · SafeSearch on 12 min/);
    expect(words).toMatch(/roblox\.com Games · 2 tries Blocked/);
  });

  it('the Apps and social tab lists the apps', () => {
    const words = text(html(<ActivityDetailView name="Maya" activity={maya} rules={rules} tab="apps" onTab={() => undefined} />));
    expect(words).toMatch(/Minecraft Games 1 h 10/);
    expect(words).not.toContain('google.com');
  });

  it('AC3: the footer', () => {
    const words = text(html(<ActivityDetailView name="Maya" activity={maya} rules={rules} tab="sites" onTab={() => undefined} />));
    expect(words).toContain('From Maya’s MacBook. Maya can see this same list. Messages and posts are never shown.');
  });

  it('AC5: no activity', () => {
    const empty = { ...maya, total: 0, sites: [], apps: [] };
    expect(text(html(<ActivityDetailView name="Maya" activity={empty} rules={rules} tab="sites" onTab={() => undefined} />))).toContain('No activity yet for this day.');
  });
});
