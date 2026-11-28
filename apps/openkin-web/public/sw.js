/*
 * Openkin parent app service worker (OK-149; NFR-14, ADR-0002, architecture §3.2 C1).
 *
 * What it keeps, and nothing else:
 *   - the shell: the Today page (/family) and its own static files, written only when the page
 *     asks after Today has shown (`cache-shell`), so a signed-out visitor caches nothing;
 *   - the last Today DTO (GET /v1/family/today), network first, stamped with the time it was
 *     saved. It is the only API response ever stored (AC5).
 * Offline, it answers Today from the cache (marked `x-openkin-offline: 1`) and opens the cached
 * Today page; other family pages go to it. It never handles another origin, any other API
 * call or any write. Sign-out (and a sign-in, or a 401 on Today) clears every Openkin cache:
 * parents share devices. So does any 401 the page sees (src/lib/api.ts, CR2b-10), and a Today
 * saved more than 24 h ago is never served offline.
 *
 * Plain script, no imports: it is served as-is from /sw.js. Unit tests: src/sw/sw.test.ts.
 * The cache names are shared with src/lib/offline.ts (a test checks they agree).
 */
'use strict';

const SHELL_CACHE = 'openkin-shell-v1';
const TODAY_CACHE = 'openkin-today-v1';
const TODAY_PATH = '/v1/family/today';
const SHELL_PAGE = '/family';
const PREFIX = 'openkin-';
/** A Today older than this is not served offline (CR2b-10): the session may have ended since. */
const MAX_OFFLINE_AGE_MS = 24 * 3600 * 1000;

/** Bumped by every clear: a Today or shell answer that started before it is not stored. */
let generation = 0;
/** Cache writes and clears run one after another, so a clear can't interleave with a write. */
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

const isStatic = (p) => p.startsWith('/_next/static/') || p.startsWith('/icons/') || p.startsWith('/brand/') || p === '/manifest.webmanifest';
const isFamilyPage = (p) => p === SHELL_PAGE || p.startsWith(`${SHELL_PAGE}/`);
const sameOrigin = (u) => u.origin === self.location.origin;

function clearAll() {
  generation += 1;
  return serial(async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith(PREFIX)).map((n) => caches.delete(n)));
  });
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== SHELL_CACHE && n !== TODAY_CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  const reply = (m) => event.ports && event.ports[0] && event.ports[0].postMessage(m);
  if (data.type === 'clear') event.waitUntil(clearAll().then(() => reply({ cleared: true })));
  else if (data.type === 'cache-shell' && Array.isArray(data.urls)) event.waitUntil(cacheShell(data.urls));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (!sameOrigin(url)) return;
  if (req.method !== 'GET') {
    // A sign-out or a sign-in: whatever was cached belongs to the session that is ending.
    if (req.method === 'POST' && (url.pathname === '/v1/auth/logout' || url.pathname === '/v1/auth/login')) event.waitUntil(clearAll());
    return;
  }
  if (url.pathname === TODAY_PATH && !url.search) return event.respondWith(today(event, req));
  if (url.pathname.startsWith('/v1/') || url.pathname.startsWith('/platform/') || url.pathname.startsWith('/scim/')) return;
  if (req.mode === 'navigate') {
    if (isFamilyPage(url.pathname)) event.respondWith(page(req, url));
    return;
  }
  if (isStatic(url.pathname)) event.respondWith(asset(req));
});

/** Today: the network's answer, stored when it is a 200; the stored one when the network is down. */
async function today(event, req) {
  const gen = generation;
  let res;
  try {
    res = await fetch(req);
  } catch (err) {
    const hit = await caches.match(TODAY_PATH, { cacheName: TODAY_CACHE });
    if (!hit) throw err;
    if (!(Date.now() - Date.parse(hit.headers.get('x-openkin-saved-at') || '') <= MAX_OFFLINE_AGE_MS)) {
      event.waitUntil(clearAll());
      throw err;
    }
    const headers = new Headers(hit.headers);
    headers.set('x-openkin-offline', '1');
    return new Response(await hit.arrayBuffer(), { status: 200, headers });
  }
  if (res.ok) {
    const copy = res.clone();
    event.waitUntil(
      (async () => {
        const body = await copy.arrayBuffer();
        const headers = new Headers({ 'content-type': copy.headers.get('content-type') || 'application/json' });
        headers.set('x-openkin-saved-at', new Date().toISOString());
        await serial(async () => {
          if (gen !== generation) return;
          await (await caches.open(TODAY_CACHE)).put(TODAY_PATH, new Response(body, { status: 200, headers }));
        });
      })(),
    );
  } else if (res.status === 401 || res.status === 403) {
    // The session ended (or this parent may no longer see it): forget the family's day.
    event.waitUntil(clearAll());
  }
  return res;
}

/** A family page: from the network; offline, the cached Today page, which other pages go to. */
async function page(req, url) {
  try {
    return await fetch(req);
  } catch (err) {
    const shell = await caches.match(SHELL_PAGE, { cacheName: SHELL_CACHE });
    if (!shell) throw err;
    if (url.pathname === SHELL_PAGE) return shell;
    return Response.redirect(new URL(SHELL_PAGE, self.location.href).href, 302);
  }
}

/** The app's own static files: the cached copy first, else the network (not stored here). */
async function asset(req) {
  const hit = await caches.match(req, { cacheName: SHELL_CACHE });
  return hit || fetch(req);
}

/**
 * Stores the Today page and the static files the page lists, plus those the page's HTML
 * names. Only this origin's /family page and static paths; never the API.
 */
async function cacheShell(urls) {
  const gen = generation;
  const paths = new Set();
  const add = (u) => {
    try {
      const x = new URL(u, self.location.href);
      if (sameOrigin(x) && !x.search && (x.pathname === SHELL_PAGE || isStatic(x.pathname))) paths.add(x.pathname);
    } catch {
      // not a URL
    }
  };
  urls.forEach(add);
  const fetched = new Map();
  const get = async (p) => {
    try {
      const r = await fetch(p, { credentials: 'same-origin', cache: 'no-cache' });
      if (r.ok && r.type !== 'opaque') fetched.set(p, r);
    } catch {
      // offline or gone: keep what is cached
    }
  };
  if (paths.has(SHELL_PAGE)) {
    await get(SHELL_PAGE);
    const html = fetched.get(SHELL_PAGE);
    if (html) {
      const text = await html.clone().text();
      for (const m of text.matchAll(/["'(](\/_next\/static\/[^"'()\s?#]+)/g)) add(m[1]);
    }
  }
  await Promise.all([...paths].filter((p) => !fetched.has(p)).map(get));
  await serial(async () => {
    if (gen !== generation) return;
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all([...fetched].map(([p, r]) => cache.put(p, r)));
  });
}
