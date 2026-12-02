import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';
import { SHELL_CACHE, TODAY_CACHE, TODAY_PATH } from '@/lib/offline';

/**
 * OK-149 AC4, AC5 (NFR-14, ADR-0002): the service worker in `public/sw.js`, run in a sandbox
 * with an in-memory Cache API. It caches the shell and the last Today DTO only, serves them
 * when the network is down, and forgets them at sign-out (and on a 401).
 */

const ORIGIN = 'http://127.0.0.1:3000';
const SOURCE = fs.readFileSync(path.resolve(__dirname, '../../public/sw.js'), 'utf8');

class FakeCache {
  readonly map = new Map<string, Response>();
  private key(r: RequestInfo | URL) {
    const u = new URL(typeof r === 'string' ? r : r instanceof URL ? r.href : r.url, ORIGIN);
    return u.pathname + u.search;
  }
  async match(r: RequestInfo | URL) {
    return this.map.get(this.key(r))?.clone();
  }
  async put(r: RequestInfo | URL, res: Response) {
    this.map.set(this.key(r), res);
  }
  async delete(r: RequestInfo | URL) {
    return this.map.delete(this.key(r));
  }
  async keys() {
    return [...this.map.keys()].map((k) => new Request(new URL(k, ORIGIN)));
  }
}

class FakeCaches {
  readonly stores = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name)!;
  }
  async has(name: string) {
    return this.stores.has(name);
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async match(r: RequestInfo | URL, opts?: { cacheName?: string }) {
    const names = opts?.cacheName ? [opts.cacheName] : [...this.stores.keys()];
    for (const n of names) {
      const hit = await this.stores.get(n)?.match(r);
      if (hit) return hit;
    }
    return undefined;
  }
  /** Every path held anywhere, for "nothing but Today" assertions. */
  all() {
    return [...this.stores.entries()].flatMap(([name, c]) => [...c.map.keys()].map((k) => `${name} ${k}`));
  }
}

type Handler = (e: unknown) => void;
type Net = (req: Request) => Promise<Response>;

interface Sandbox {
  caches: FakeCaches;
  handlers: Record<string, Handler[]>;
  setNet: (f: Net) => void;
  claimed: () => boolean;
  /** Dispatches a fetch; resolves to the response the worker gives, or `undefined` if it lets the browser handle it. */
  fetch: (url: string, init?: RequestInit & { mode?: RequestMode }) => Promise<Response | undefined>;
  message: (data: unknown) => Promise<unknown>;
  lifecycle: (type: 'install' | 'activate') => Promise<void>;
}

function load(): Sandbox {
  const caches = new FakeCaches();
  const handlers: Record<string, Handler[]> = {};
  let net: Net = async () => {
    throw new TypeError('Failed to fetch');
  };
  let claimed = false;
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type: string, h: Handler) => (handlers[type] ??= []).push(h),
    skipWaiting: async () => undefined,
    clients: { claim: async () => void (claimed = true) },
  };
  const context = vm.createContext({
    self,
    caches,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => net(input instanceof Request ? input : new Request(new URL(String(input), ORIGIN), init)),
    Request,
    Response,
    Headers,
    URL,
    Promise,
    Date,
    console,
  });
  vm.runInContext(SOURCE, context, { filename: 'sw.js' });

  const run = async (type: string, extra: Record<string, unknown>) => {
    const waits: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    const event = { ...extra, waitUntil: (p: Promise<unknown>) => void waits.push(p), respondWith: (p: Promise<Response> | Response) => void (responded = Promise.resolve(p)) };
    for (const h of handlers[type] ?? []) h(event);
    const res = responded ? await responded.catch((e: unknown) => ({ error: e }) as unknown as Response) : undefined;
    await Promise.all(waits);
    return res;
  };

  return {
    caches,
    handlers,
    setNet: (f) => (net = f),
    claimed: () => claimed,
    fetch: (url, init = {}) => {
      const { mode, ...rest } = init;
      const request = new Request(new URL(url, ORIGIN), rest);
      // Node's Request has no "navigate" mode; the worker only reads `request.mode`.
      if (mode) Object.defineProperty(request, 'mode', { value: mode });
      return run('fetch', { request });
    },
    message: async (data) => {
      let reply: unknown;
      await run('message', { data, ports: [{ postMessage: (m: unknown) => (reply = m) }] });
      return reply;
    },
    lifecycle: async (type) => void (await run(type, {})),
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const offline: Net = async () => {
  throw new TypeError('Failed to fetch');
};
const TODAY = { date: '2026-11-02', family_name: 'The Morenos', children: [] };

let sw: Sandbox;
beforeEach(() => {
  sw = load();
});

describe('the service worker (OK-149)', () => {
  it('takes control at once and drops caches of older versions on activate', async () => {
    (await sw.caches.open('openkin-shell-v0')).put('/family', new Response('old'));
    (await sw.caches.open('someone-else')).put('/x', new Response('kept'));
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect(sw.claimed()).toBe(true);
    expect(await sw.caches.keys()).toEqual(['someone-else']);
  });

  describe('Today (AC4, AC5): network first, the last answer kept for offline', () => {
    it('stores a successful Today with the time it was saved', async () => {
      sw.setNet(async () => json(TODAY));
      const res = await sw.fetch(TODAY_PATH);
      expect(res?.status).toBe(200);
      expect(await res!.json()).toEqual(TODAY);
      const cached = await (await sw.caches.open(TODAY_CACHE)).match(TODAY_PATH);
      expect(await cached!.json()).toEqual(TODAY);
      const savedAt = cached!.headers.get('x-openkin-saved-at');
      expect(savedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      expect(Math.abs(Date.parse(savedAt!) - Date.now())).toBeLessThan(5_000);
    });

    it('answers from the cache, marked offline, when the network is down', async () => {
      sw.setNet(async () => json(TODAY));
      await sw.fetch(TODAY_PATH);
      sw.setNet(offline);
      const res = await sw.fetch(TODAY_PATH);
      expect(res?.status).toBe(200);
      expect(res!.headers.get('x-openkin-offline')).toBe('1');
      expect(res!.headers.get('x-openkin-saved-at')).toBeTruthy();
      expect(await res!.json()).toEqual(TODAY);
    });

    it('CR2b-10: does not serve a Today saved more than 24 h ago, and forgets it (a session that timed out meanwhile)', async () => {
      sw.setNet(async () => json(TODAY));
      await sw.fetch(TODAY_PATH);
      const cache = await sw.caches.open(TODAY_CACHE);
      const old = await cache.match(TODAY_PATH);
      const headers = new Headers(old!.headers);
      headers.set('x-openkin-saved-at', new Date(Date.now() - 25 * 3_600_000).toISOString());
      await cache.put(TODAY_PATH, new Response(await old!.arrayBuffer(), { status: 200, headers }));
      sw.setNet(offline);
      const res = (await sw.fetch(TODAY_PATH)) as unknown as { error?: unknown };
      expect(res.error).toBeInstanceOf(TypeError);
      expect(sw.caches.all()).toEqual([]);
    });

    it('fails like the network when offline with nothing cached', async () => {
      sw.setNet(offline);
      const res = (await sw.fetch(TODAY_PATH)) as unknown as { error?: unknown };
      expect(res.error).toBeInstanceOf(TypeError);
    });

    it('forgets the cached Today when the session has ended (401) and never caches an error', async () => {
      sw.setNet(async () => json(TODAY));
      await sw.fetch(TODAY_PATH);
      sw.setNet(async () => json({ error: { code: 'unauthenticated' } }, 401));
      expect((await sw.fetch(TODAY_PATH))?.status).toBe(401);
      expect(await sw.caches.match(TODAY_PATH)).toBeUndefined();
      sw.setNet(async () => json({ error: { code: 'http_500' } }, 500));
      await sw.fetch(TODAY_PATH);
      expect(await sw.caches.match(TODAY_PATH)).toBeUndefined();
    });

    it('does not cache Today with a query (another shape) ', async () => {
      sw.setNet(async () => json(TODAY));
      expect(await sw.fetch(`${TODAY_PATH}?date=2026-11-01`)).toBeUndefined();
      expect(sw.caches.all()).toEqual([]);
    });
  });

  it('never touches any other API response (AC5: only Today is stored)', async () => {
    sw.setNet(async () => json({ ok: true }));
    for (const p of ['/v1/me', '/v1/family/children', '/v1/family/rules', '/v1/family/children/c1/day', '/v1/my/notifications', '/platform/v1/me'])
      expect(await sw.fetch(p), p).toBeUndefined();
    expect(await sw.fetch('/v1/family/rules', { method: 'PUT', body: '{}' })).toBeUndefined();
    expect(sw.caches.all()).toEqual([]);
  });

  it('never handles another origin (NFR-5: no third-party requests of its own)', async () => {
    expect(await sw.fetch('https://example.com/v1/family/today')).toBeUndefined();
    expect(await sw.fetch('https://example.com/family', { mode: 'navigate' })).toBeUndefined();
  });

  describe('sign-out on a shared device (AC5)', () => {
    async function fill() {
      sw.setNet(async (req) => (new URL(req.url).pathname === TODAY_PATH ? json(TODAY) : new Response('<html></html>', { headers: { 'content-type': 'text/html' } })));
      await sw.fetch(TODAY_PATH);
      await sw.message({ type: 'cache-shell', urls: ['/family'] });
      expect(sw.caches.all().length).toBeGreaterThan(1);
    }

    it('clears every Clearkin cache when the page asks, and answers when done', async () => {
      await fill();
      (await sw.caches.open('someone-else')).put('/x', new Response('kept'));
      expect(await sw.message({ type: 'clear' })).toEqual({ cleared: true });
      expect(await sw.caches.keys()).toEqual(['someone-else']);
    });

    it('clears them when it sees the sign-out or a sign-in go by, without answering for the page', async () => {
      for (const p of ['/v1/auth/logout', '/v1/auth/login']) {
        await fill();
        sw.setNet(async () => new Response(null, { status: 204 }));
        expect(await sw.fetch(p, { method: 'POST', body: '{}' }), p).toBeUndefined();
        expect(sw.caches.all(), p).toEqual([]);
      }
    });

    it('drops a Today that was in flight when the caches were cleared', async () => {
      let answer!: (r: Response) => void;
      sw.setNet(() => new Promise<Response>((r) => (answer = r)));
      const pending = sw.fetch(TODAY_PATH);
      await new Promise((r) => setTimeout(r, 0));
      await sw.message({ type: 'clear' });
      answer(json(TODAY));
      expect((await pending)?.status).toBe(200);
      expect(sw.caches.all()).toEqual([]);
    });
  });

  describe('the shell (AC3, AC4)', () => {
    const HTML = '<html><head><link rel="stylesheet" href="/_next/static/css/app.css"><script src="/_next/static/chunks/main.js" async></script></head><body></body></html>';

    it('caches the Today page and its own static files when asked, and nothing else', async () => {
      const fetched: string[] = [];
      sw.setNet(async (req) => {
        const p = new URL(req.url).pathname;
        fetched.push(p);
        return p === '/family' ? new Response(HTML, { headers: { 'content-type': 'text/html' } }) : new Response('x');
      });
      await sw.message({
        type: 'cache-shell',
        urls: ['/family', '/_next/static/chunks/page.js', '/icons/icon-192.png', '/v1/me', '/v1/family/today', '/family/rules', 'https://example.com/x.js'],
      });
      const held = [...(await sw.caches.open(SHELL_CACHE)).map.keys()].sort();
      expect(held).toEqual(['/_next/static/chunks/main.js', '/_next/static/chunks/page.js', '/_next/static/css/app.css', '/family', '/icons/icon-192.png']);
      expect(fetched.every((p) => !p.startsWith('/v1/'))).toBe(true);
      expect(fetched).not.toContain('/x.js');
    });

    it('serves static files from the cache first, else from the network without storing them', async () => {
      sw.setNet(async () => new Response('net'));
      await sw.message({ type: 'cache-shell', urls: ['/_next/static/chunks/a.js'] });
      sw.setNet(offline);
      expect(await (await sw.fetch('/_next/static/chunks/a.js'))!.text()).toBe('net');
      sw.setNet(async () => new Response('fresh'));
      expect(await (await sw.fetch('/_next/static/chunks/b.js'))!.text()).toBe('fresh');
      expect(await sw.caches.match('/_next/static/chunks/b.js')).toBeUndefined();
    });

    it('opens the cached Today page offline, and sends other family pages to it', async () => {
      sw.setNet(async () => new Response('<html>shell</html>', { headers: { 'content-type': 'text/html' } }));
      await sw.message({ type: 'cache-shell', urls: ['/family'] });
      sw.setNet(offline);
      expect(await (await sw.fetch('/family', { mode: 'navigate' }))!.text()).toBe('<html>shell</html>');
      const other = await sw.fetch('/family/rules', { mode: 'navigate' });
      expect(other!.status).toBe(302);
      expect(other!.headers.get('location')).toBe(`${ORIGIN}/family`);
    });

    it('loads pages from the network while online, and leaves pages outside the family app alone', async () => {
      sw.setNet(async () => new Response('live'));
      expect(await (await sw.fetch('/family', { mode: 'navigate' }))!.text()).toBe('live');
      expect(sw.caches.all()).toEqual([]);
      expect(await sw.fetch('/login', { mode: 'navigate' })).toBeUndefined();
      expect(await sw.fetch('/platform', { mode: 'navigate' })).toBeUndefined();
    });

    it('fails a navigation offline when no shell was ever cached', async () => {
      sw.setNet(offline);
      const res = (await sw.fetch('/family', { mode: 'navigate' })) as unknown as { error?: unknown };
      expect(res.error).toBeInstanceOf(TypeError);
    });
  });
});
