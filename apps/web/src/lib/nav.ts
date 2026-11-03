import type { ChildDTO, Entitlement, Me, OrgRole } from '@openkin/contracts';
import { t } from './i18n';

export type Capability =
  | 'me'
  | 'tracking'
  | 'screenshots'
  | 'team'
  | 'approvals'
  | 'projects'
  | 'admin'
  | 'trackAdmin'
  | 'work_limits'
  | 'audit'
  | 'exports'
  | 'webhooks'
  | 'developers'
  | 'expenses'
  | 'schedule'
  | 'teamSchedule'
  | 'adminSchedules'
  | 'adminHolidays'
  | 'adminTimeOff'
  | 'money'
  | 'finance';

export interface Access {
  role: OrgRole;
  isAdmin: boolean;
  isAuditor: boolean;
  /** The finance role: Money without full admin (slice 4, G21). */
  isFinance: boolean;
  /** Tracking is on for the signed-in person, so My day has something to show. */
  tracks: boolean;
  managesTeams: boolean;
  managesProjects: boolean;
  entitlements: readonly Entitlement[];
  /** A family organization (doc 08): the family app replaces the workforce one. */
  family: boolean;
}

export function accessFor(me: Me): Access {
  const role = me.user.org_role;
  return {
    role,
    isAdmin: role === 'org_admin' || role === 'super_admin',
    isAuditor: role === 'auditor',
    isFinance: role === 'finance',
    tracks: me.user.tracking_enabled,
    managesTeams: me.managed_team_ids.length > 0,
    managesProjects: me.managed_project_ids.length > 0,
    entitlements: me.entitlements,
    family: me.organization.kind === 'family',
  };
}

export function can(a: Access, c: Capability): boolean {
  const schedules = a.entitlements.includes('schedules');
  const timeOff = a.entitlements.includes('time_off');
  switch (c) {
    case 'me':
    case 'exports':
      return true;
    case 'tracking':
      // Your own time pages. People whose tracking was turned off keep their history; admins,
      // auditors and finance who never track don't get pages that can only be empty.
      return a.tracks || !(a.isAdmin || a.isAuditor || a.isFinance);
    case 'screenshots':
      return can(a, 'tracking') && a.entitlements.includes('screenshots');
    case 'team':
      return a.managesTeams;
    case 'approvals':
      // Org admins review deletion requests, and corrections, timesheets, time off and expenses for people without a team manager.
      return a.managesTeams || (a.isAdmin && (timeOff || (['correction_approvals', 'timesheets', 'screenshots', 'expenses'] as const).some((e) => a.entitlements.includes(e))));
    case 'projects':
      return a.managesProjects;
    case 'admin':
      return a.isAdmin;
    case 'trackAdmin':
      // The workforce product's organization settings (data export and closing, support access):
      // a Track organization's admins only, never a family's parents.
      return a.isAdmin && !a.family;
    case 'webhooks':
      return a.isAdmin && a.entitlements.includes('webhooks');
    case 'developers':
      return a.isAdmin;
    case 'expenses':
      return a.entitlements.includes('expenses');
    case 'work_limits':
      return a.isAdmin && a.entitlements.includes('timesheets');
    case 'audit':
      return a.isAdmin || a.isAuditor;
    case 'schedule':
      return schedules || timeOff;
    case 'teamSchedule':
      return a.managesTeams && (schedules || timeOff);
    case 'adminSchedules':
      return a.isAdmin && schedules;
    case 'adminHolidays':
      return a.isAdmin && (schedules || timeOff);
    case 'adminTimeOff':
      return a.isAdmin && timeOff;
    case 'money':
      // Clients, rates, budgets, invoices and payroll (Pro): org admins and finance.
      return (a.isAdmin || a.isFinance) && a.entitlements.includes('budgets_invoicing');
    case 'finance':
      // Finance people land on Money even before the plan includes it, to see what's needed.
      return a.isFinance || can(a, 'money');
  }
}

export interface NavItem {
  href: string;
  label: string;
  capability: Capability;
  badge?: 'approvals';
  /** Extra words the ⌘K palette matches on. */
  keywords?: string;
}
export type NavGroupKey = 'me' | 'team' | 'money' | 'admin' | 'settings' | 'family' | 'children';
export interface NavGroup {
  key: NavGroupKey;
  label: string;
  items: NavItem[];
}

/**
 * The family app's navigation (doc 08): the family's day, each child, the rules, connecting a
 * computer, and the parent's own settings. Nothing from the workforce app.
 */
export function familyNav(children: readonly Pick<ChildDTO, 'id' | 'display_name'>[]): NavGroup[] {
  const groups: NavGroup[] = [
    {
      key: 'family',
      label: t('fam.nav.group'),
      // The tab bar's four destinations (OK-149 AC1); Connect and Protection open from Family.
      items: [
        { href: '/family', label: t('fam.nav.today'), capability: 'me', keywords: 'home children screen time' },
        { href: '/family/rules', label: t('fam.nav.rules'), capability: 'me', keywords: 'limits routines bedtime apps web filter pause' },
        { href: '/family/places', label: t('fam.nav.places'), capability: 'me', keywords: 'location map where' },
        { href: '/family/members', label: t('fam.nav.family'), capability: 'me', keywords: 'children add child connect computer device install protection removal' },
      ],
    },
  ];
  if (children.length)
    groups.push({
      key: 'children',
      label: t('fam.nav.children'),
      items: children.map((c) => ({ href: `/family/children/${c.id}`, label: c.display_name, capability: 'me' as const })),
    });
  groups.push({
    key: 'settings',
    label: t('nav.group.settings'),
    items: [
      { href: '/me/settings', label: t('fam.nav.settings'), capability: 'me', keywords: 'account password language email notifications' },
      // Track-only: hidden for a family organization (the pages stay reachable by address).
      { href: '/admin/data', label: t('nav.orgData'), capability: 'trackAdmin', keywords: 'export download close delete account' },
      { href: '/admin/support', label: t('nav.support'), capability: 'trackAdmin', keywords: 'help grant operator' },
    ],
  });
  return groups;
}

export type TabIcon = 'today' | 'rules' | 'places' | 'family';
export interface TabItem {
  href: string;
  label: string;
  icon: TabIcon;
  current: boolean;
}

/**
 * The tab bar below 1024px (OK-149 AC1, as on the boards): Today · Rules · Places · Family.
 * Every tab is also a sidebar page; the rest of the sidebar (each child, settings, data,
 * support) stays in the menu.
 */
export function familyTabs(pathname: string): TabItem[] {
  const tabs: Omit<TabItem, 'current'>[] = [
    { href: '/family', label: t('fam.tab.today'), icon: 'today' },
    { href: '/family/rules', label: t('fam.tab.rules'), icon: 'rules' },
    { href: '/family/places', label: t('fam.tab.places'), icon: 'places' },
    { href: '/family/members', label: t('fam.tab.family'), icon: 'family' },
  ];
  const current = activeHref([{ key: 'family', label: '', items: tabs.map((i) => ({ ...i, capability: 'me' as const })) }], pathname);
  return tabs.map((i) => ({ ...i, current: i.href === current }));
}

/** Pages a family organization uses; everything else belongs to the workforce app. */
export function isFamilyPath(pathname: string): boolean {
  return ['/family', '/me/settings', '/connect', '/admin/data', '/admin/support'].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * A family organization only has the family app: any other page (a removed Track page such as
 * /timesheets, or a URL that doesn't exist) sends it to /family. "/" picks the home itself.
 */
export function sendsFamilyHome(family: boolean, pathname: string): boolean {
  return family && pathname !== '/' && !isFamilyPath(pathname);
}

/** The group holding the current page, which always stays open. */
export function groupOf(groups: NavGroup[], href: string | null): NavGroupKey | null {
  return groups.find((g) => g.items.some((i) => i.href === href))?.key ?? null;
}

/**
 * Pages that belong to a section whose path doesn't prefix theirs. DEF-UAT-2G-03: Removal
 * protection opens from the Rules page's "Protection" row, so Rules is selected, not Today.
 * OK-149 AC1: connecting a computer and adding a child open from the Family tab.
 */
const SECTION_OF: Readonly<Record<string, string>> = {
  '/family/protection': '/family/rules',
  '/family/connect': '/family/members',
  '/family/children/new': '/family/members',
};

/** The path that decides the selected row: the page's section when it has one. */
export function sectionPath(pathname: string): string {
  for (const [page, section] of Object.entries(SECTION_OF)) if (pathname === page || pathname.startsWith(`${page}/`)) return section;
  return pathname;
}

/** Longest nav href that prefixes the path, so /team/123 highlights "Team". */
export function activeHref(groups: NavGroup[], pathname: string): string | null {
  const path = sectionPath(pathname);
  let best: string | null = null;
  for (const g of groups)
    for (const i of g.items) {
      const match = path === i.href || path.startsWith(`${i.href}/`);
      if (match && (!best || i.href.length > best.length)) best = i.href;
    }
  return best;
}

export function roleLabel(me: Me): string {
  const parts: string[] = [];
  if (me.organization.kind === 'family') return me.user.org_role === 'child' ? t('role.child') : t('role.parent');
  switch (me.user.org_role) {
    case 'org_admin':
      parts.push(t('role.orgAdmin'));
      break;
    case 'super_admin':
      parts.push(t('role.superAdmin'));
      break;
    case 'auditor':
      parts.push(t('role.auditor'));
      break;
    case 'finance':
      parts.push(t('role.finance'));
      break;
    case 'child':
      parts.push(t('role.child'));
      break;
    default:
      parts.push(t('role.employee'));
  }
  if (me.managed_team_ids.length) parts.push(t('role.teamManager'));
  else if (me.managed_project_ids.length) parts.push(t('role.projectManager'));
  if ((me.user.org_role === 'org_admin' || me.user.org_role === 'super_admin' || me.user.org_role === 'finance') && me.mfa_verified)
    parts.push(t('role.mfaVerified'));
  return parts.join(' · ');
}

// ───────────── role homes (slice 4) ─────────────

export interface Home {
  href: string;
  label: string;
}

/** Openkin has one home: the family's day. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function homesFor(_a: Access): Home[] {
  return [{ href: '/family', label: t('fam.nav.today') }];
}

/** Where "/" goes: the saved choice if it's still one of theirs, else their first home. */
export function homeFor(a: Access, saved: string | null): string {
  const homes = homesFor(a);
  return homes.find((h) => h.href === saved)?.href ?? homes[0]!.href;
}

export const HOME_KEY = 'openkin.home';
