import { describe, expect, it } from 'vitest';
import type { Me } from '@openkin/contracts';
import { buildPath, parseErrorBody, unwrapList } from './api';
import { accessFor, activeHref, can, familyNav, familyTabs, groupOf, homesFor, sendsFamilyHome } from './nav';

describe('api helpers', () => {
  it('parses the error envelope', () => {
    const e = parseErrorBody(409, { error: { code: 'expansion_requires_confirmation', message: 'Confirm', request_id: 'r1', details: { affected_users: 3, changes: [] } } });
    expect(e).toMatchObject({ status: 409, code: 'expansion_requires_confirmation', requestId: 'r1' });
    expect(e.details).toEqual({ affected_users: 3, changes: [] });
    expect(parseErrorBody(401, undefined, 'h1')).toMatchObject({ code: 'unauthenticated', requestId: 'h1' });
    expect(parseErrorBody(502, 'x').code).toBe('http_502');
  });
  it('builds query strings and unwraps lists', () => {
    expect(buildPath('/v1/x', { from: 'a b', to: undefined, n: 2 })).toBe('/v1/x?from=a+b&n=2');
    expect(unwrapList({ items: [1, 2] })).toEqual([1, 2]);
    expect(unwrapList([3])).toEqual([3]);
    expect(unwrapList(undefined)).toEqual([]);
  });
});

describe('family navigation', () => {
  const me: Me = {
    user: { id: 'u', email: 'e', display_name: 'D', org_role: 'org_admin', timezone: 'UTC', tracking_enabled: false, mfa_enabled: false, locale: null },
    organization: { id: 'o', name: 'Family', kind: 'family', plan: 'family', license: 'active', locale: null, logo_url: null },
    mfa_verified: false,
    managed_team_ids: [],
    managed_project_ids: [],
    entitlements: [],
  };
  it('lists the family pages, each child, then the parent\u2019s settings', () => {
    const groups = familyNav([{ id: 'c1', display_name: 'Maya' }]);
    expect(groups.map((g) => g.key)).toEqual(['family', 'children', 'settings']);
    const access = accessFor(me);
    const hrefs = groups.flatMap((g) => g.items.filter((i) => can(access, i.capability)).map((i) => i.href));
    // OK-149 AC1: the sidebar's first group is the tab bar's four destinations.
    // A family parent has none of the workforce product's settings (Organization data, Support access).
    expect(hrefs).toEqual(['/family', '/family/rules', '/family/places', '/family/members', '/family/children/c1', '/me/settings']);
    expect(groups[0]!.items.map((i) => i.label)).toEqual(['Today', 'Rules', 'Places', 'Family']);
    expect(groupOf(groups, '/family/rules')).toBe('family');
    expect(activeHref(groups, '/family/children/c1')).toBe('/family/children/c1');
    expect(homesFor(access).map((h) => h.href)).toEqual(['/family']);
  });

  it('keeps Organization data and Support access for a Track organization’s admins only', () => {
    const groups = familyNav([]);
    const hrefsFor = (m: Me) => groups.flatMap((g) => g.items.filter((i) => can(accessFor(m), i.capability)).map((i) => i.href));
    const track: Me = { ...me, organization: { ...me.organization, kind: 'business', plan: 'pro' } as Me['organization'] };
    expect(hrefsFor(track)).toEqual(expect.arrayContaining(['/admin/data', '/admin/support']));
    expect(hrefsFor({ ...track, user: { ...track.user, org_role: 'employee' } })).not.toContain('/admin/data');
    expect(hrefsFor(me)).not.toContain('/admin/data');
    expect(hrefsFor(me)).not.toContain('/admin/support');
  });

  it('sends a family to /family from any page outside the family app (BUG-1)', () => {
    for (const path of ['/timesheets', '/projects', '/team', '/team/123', '/no-such-page']) expect(sendsFamilyHome(true, path), path).toBe(true);
    for (const path of ['/', '/family', '/family/rules', '/me/settings', '/connect', '/admin/data']) expect(sendsFamilyHome(true, path), path).toBe(false);
    expect(sendsFamilyHome(false, '/timesheets')).toBe(false);
  });
});

describe('the family tab bar (OK-149 AC1, OK-162 AC7: narrow screens)', () => {
  it('has the boards\u2019 four tabs: Today, Rules, Places and Family, each a page of the sidebar too', () => {
    const tabs = familyTabs('/family');
    expect(tabs.map((t) => [t.href, t.icon])).toEqual([
      ['/family', 'today'],
      ['/family/rules', 'rules'],
      ['/family/places', 'places'],
      ['/family/members', 'family'],
    ]);
    expect(tabs.map((t) => t.label)).toEqual(['Today', 'Rules', 'Places', 'Family']);
    const sidebar = familyNav([]).flatMap((g) => g.items.map((i) => i.href));
    for (const t of tabs) expect(sidebar).toContain(t.href);
  });
  it('marks one current tab, by the longest matching path (a child\u2019s page is under Today)', () => {
    const current = (p: string) => familyTabs(p).filter((t) => t.current).map((t) => t.href);
    expect(current('/family')).toEqual(['/family']);
    expect(current('/family/rules')).toEqual(['/family/rules']);
    expect(current('/family/places')).toEqual(['/family/places']);
    expect(current('/family/members')).toEqual(['/family/members']);
    expect(current('/family/children/c1')).toEqual(['/family']);
    expect(current('/admin/data')).toEqual([]);
  });
  it('puts the pages the Family tab opens under Family, in the tab bar and the sidebar', () => {
    const current = (p: string) => familyTabs(p).filter((t) => t.current).map((t) => t.href);
    const groups = familyNav([{ id: 'c1', display_name: 'Maya' }]);
    for (const p of ['/family/connect', '/family/children/new']) {
      expect(current(p), p).toEqual(['/family/members']);
      expect(activeHref(groups, p), p).toBe('/family/members');
    }
    // A child's own page is still that child's row in the sidebar.
    expect(activeHref(groups, '/family/children/c1')).toBe('/family/children/c1');
  });
  it('DEF-UAT-2G-03: Removal protection belongs to Rules (its row lives there), in the tab bar and the sidebar', () => {
    const current = (p: string) => familyTabs(p).filter((t) => t.current).map((t) => t.href);
    expect(current('/family/protection')).toEqual(['/family/rules']);
    const groups = familyNav([{ id: 'c1', display_name: 'Maya' }]);
    expect(activeHref(groups, '/family/protection')).toBe('/family/rules');
    expect(groupOf(groups, activeHref(groups, '/family/protection'))).toBe('family');
  });
});
