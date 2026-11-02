import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Api from './api';

/**
 * FLAKE-1 (05-functional-tests.md §4.1; OK-149): signing out ends the session, then navigates to
 * /login. A request the page already had in flight answers 401 meanwhile; it must not start a
 * second navigation (`/login?next=…`) that races the first.
 */
type Assign = ReturnType<typeof vi.fn>;
let assign: Assign;
let respond: Map<string, () => Promise<Response>>;
// A fresh module per test: the "signing out" flag is never cleared (the page is left).
let request: typeof Api.request;
let signOutAndLeave: typeof Api.signOutAndLeave;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const unauthenticated = () => json(401, { error: { code: 'unauthenticated', message: 'Sign in required' } });

beforeEach(async () => {
  vi.resetModules();
  ({ request, signOutAndLeave } = await import('./api'));
  assign = vi.fn();
  respond = new Map();
  vi.stubGlobal('window', { location: { pathname: '/family', search: '', assign } });
  vi.stubGlobal('fetch', vi.fn((url: string) => (respond.get(String(url).split('?')[0]!) ?? (() => Promise.resolve(json(200, {}))))()));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FLAKE-1 sign-out ignores in-flight 401s and lands on /login', () => {
  it('a 401 from a request already in flight while signing out does not navigate to /login?next=', async () => {
    let releaseToday!: () => void;
    const todayHeld = new Promise<void>((r) => (releaseToday = r));
    respond.set('/v1/family/today', () => todayHeld.then(unauthenticated));
    respond.set('/v1/auth/logout', () => Promise.resolve(new Response(null, { status: 204 })));
    const today = request('GET', '/v1/family/today').catch((e: unknown) => e);
    const out = signOutAndLeave();
    // The page's request answers 401 after the session ended, before or after the navigation.
    releaseToday();
    await Promise.all([today, out]);
    expect(assign.mock.calls.map((c) => c[0])).toEqual(['/login']);
  });

  it('also when the 401 comes back while the logout call itself is still pending', async () => {
    let releaseLogout!: () => void;
    respond.set('/v1/auth/logout', () => new Promise<Response>((r) => (releaseLogout = () => r(new Response(null, { status: 204 })))));
    respond.set('/v1/family/today', () => Promise.resolve(unauthenticated()));
    const out = signOutAndLeave();
    await request('GET', '/v1/family/today').catch(() => undefined);
    expect(assign).not.toHaveBeenCalled();
    releaseLogout();
    await out;
    expect(assign.mock.calls.map((c) => c[0])).toEqual(['/login']);
  });

  it('a failed logout call still leaves for /login', async () => {
    respond.set('/v1/auth/logout', () => Promise.reject(new TypeError('network down')));
    await signOutAndLeave().catch(() => undefined);
    expect(assign.mock.calls.map((c) => c[0])).toEqual(['/login']);
  });

  it('outside a sign-out, a 401 still sends the parent to /login?next= (the session ran out)', async () => {
    respond.set('/v1/family/today', () => Promise.resolve(unauthenticated()));
    await request('GET', '/v1/family/today').catch(() => undefined);
    expect(assign.mock.calls.map((c) => c[0])).toEqual(['/login?next=%2Ffamily']);
  });
});
