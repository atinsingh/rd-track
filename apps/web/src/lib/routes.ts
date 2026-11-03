/**
 * The web router table (OK-150a AC1): every page of the app, with who sees it. The quality-gate
 * harness (tests/e2e/specs/quality-gate.spec.ts) visits each one in EN and FR on every profile;
 * a unit test (src/quality/routes.test.ts) fails while a page in `src/app` is missing here.
 *
 * Kept free of imports so the Playwright harness can read it as it is.
 */

export type RouteAudience =
  /** Anyone, signed out (sign-in, sign-up, links from emails). */
  | 'public'
  /** Signed in as a parent of the seeded family (Ana); workforce pages are visited the same way. */
  | 'parent'
  /** The operators' console; visited signed out, so it shows its own sign-in. */
  | 'platform';

export interface RouteEntry {
  /** The Next.js route, as the file system names it ("/family/children/[id]"). */
  route: string;
  audience: RouteAudience;
  /**
   * The path to visit, when it isn't `route`: `{maya}` and `{sam}` are seeded children's ids,
   * `{uuid}` any id, `{link}` a fresh link request's `?request=…&n=…` (OK-109a).
   */
  path?: string;
  /** Paths of this page that show Sam (a teen), for the DOM sweep (OK-150a AC3, FR-5). */
  teen?: string[];
  /**
   * The one exception to the sweep (PRD §5.9, "The child's own requests": shown as asked, the
   * teen chose to send it; OK-150a AC3, "Sam's own request target excepted on Requests"). On
   * this page the sweep removes Sam's own request elements (`data-request-id` of his requests)
   * before it looks, and checks each of them holds nothing of his detail beyond that request's
   * own target and note. Every other page, and the rest of this one, is swept in full.
   */
  teenOwnRequests?: true;
}

export const ROUTES: RouteEntry[] = [
  // Signed out
  { route: '/login', audience: 'public' },
  { route: '/login/mfa', audience: 'public' },
  { route: '/signup', audience: 'public' },
  { route: '/signup/verify', audience: 'public' },
  { route: '/reset', audience: 'public' },
  { route: '/invite', audience: 'public' },
  { route: '/email-change', audience: 'public' },

  // A parent (doc 08; OK-149's tabs Today · Rules · Places · Family)
  { route: '/', audience: 'parent' },
  { route: '/family', audience: 'parent', teen: ['/family'] },
  // Today's Answer opens it (OK-121); OK-124 answers there. A teen's own request shows as asked.
  { route: '/family/requests', audience: 'parent', teen: ['/family/requests'], teenOwnRequests: true },
  { route: '/family/rules', audience: 'parent', teen: ['/family/rules?child={sam}'] },
  { route: '/family/places', audience: 'parent' },
  { route: '/family/members', audience: 'parent', teen: ['/family/members'] },
  {
    route: '/family/children/[id]',
    audience: 'parent',
    path: '/family/children/{maya}',
    // OK-131: the child's day (a teen's by category). The old `?tab=` addresses open the pages below.
    teen: ['/family/children/{sam}'],
  },
  { route: '/family/children/[id]/activity', audience: 'parent', path: '/family/children/{maya}/activity', teen: ['/family/children/{sam}/activity'] },
  { route: '/family/children/[id]/settings', audience: 'parent', path: '/family/children/{maya}/settings', teen: ['/family/children/{sam}/settings'] },
  { route: '/family/children/[id]/preview', audience: 'parent', path: '/family/children/{maya}/preview', teen: ['/family/children/{sam}/preview'] },
  { route: '/family/children/new', audience: 'parent' },
  { route: '/family/connect', audience: 'parent' },
  { route: '/family/protection', audience: 'parent', teen: ['/family/protection'] },
  { route: '/connect', audience: 'parent', path: '/connect{link}' },
  { route: '/me/settings', audience: 'parent' },
  // Workforce pages a family is sent away from, and any unknown address (BUG-1).
  { route: '/admin/data', audience: 'parent' },
  { route: '/admin/support', audience: 'parent' },
  { route: '/[...rest]', audience: 'parent', path: '/no-such-page' },

  // The operators' console
  { route: '/platform/login', audience: 'platform' },
  { route: '/platform', audience: 'platform' },
  { route: '/platform/certificates', audience: 'platform' },
  { route: '/platform/support', audience: 'platform' },
  { route: '/platform/tenants/[id]', audience: 'platform', path: '/platform/tenants/{uuid}' },
];

/** "(app)/family/rules/page.tsx" → "/family/rules": route groups and the file name dropped. */
export function routeOfPageFile(file: string): string {
  const parts = file
    .split(/[\\/]/)
    .slice(0, -1)
    .filter((p) => !(p.startsWith('(') && p.endsWith(')')));
  return `/${parts.join('/')}`;
}
