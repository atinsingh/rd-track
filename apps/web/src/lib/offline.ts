'use client';

import { useSyncExternalStore } from 'react';
import { matchLocale, type AppLocale, type ChildCardDTO, type ChildTodayDTO, type TodayDTO } from '@openkin/contracts';
import type { ApiError } from './api';
import { formatTime, isValidTimeZone } from './time';

/**
 * The page's side of the offline Today (OK-149; NFR-14, ADR-0002). The service worker
 * (`public/sw.js`) stores the last Today DTO and the shell; this module reads them back,
 * tells the worker what the shell is, and forgets everything at sign-out.
 */

/** Shared with public/sw.js (a unit test checks they agree). */
export const SHELL_CACHE = 'openkin-shell-v1';
export const TODAY_CACHE = 'openkin-today-v1';
export const TODAY_PATH = '/v1/family/today';
const PREFIX = 'openkin-';

/** The parent's language and time zone, so the offline page reads as the online one does. */
export const OFFLINE_CONTEXT_KEY = 'openkin.offline.context';

type CacheReader = Pick<CacheStorage, 'match'>;
type CacheDeleter = Pick<CacheStorage, 'keys' | 'delete'>;
type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Worker = { postMessage: (message: unknown, transfer: Transferable[]) => void };

const browserCaches = (): CacheStorage | undefined => (typeof caches === 'undefined' ? undefined : caches);
function browserStorage(): KeyValue | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined; // blocked storage
  }
}

export interface CachedToday {
  today: TodayDTO;
  /** When the worker stored it (ISO). */
  savedAt: string;
}

/** The last Today the worker stored, or null (no cache, nothing saved, or not a Today). */
export async function readCachedToday(store: CacheReader | undefined = browserCaches()): Promise<CachedToday | null> {
  if (!store) return null;
  try {
    const res = await store.match(TODAY_PATH, { cacheName: TODAY_CACHE });
    const savedAt = res?.headers.get('x-openkin-saved-at');
    if (!res || !savedAt || Number.isNaN(Date.parse(savedAt))) return null;
    const today = (await res.json()) as TodayDTO;
    if (!today || typeof today.family_name !== 'string' || !Array.isArray(today.children)) return null;
    return { today, savedAt };
  } catch {
    return null;
  }
}

/** "16:05": when Today was saved, as the parent's clock and language write it. */
export const offlineAsOf = (savedAt: string, timezone: string): string => formatTime(savedAt, timezone);

/** A network that is down (no answer at all), as opposed to the server saying no. */
export const isOfflineError = (e: ApiError | null | undefined): boolean => !!e && e.status === 0 && e.code === 'network_error';

/** A Today card in the shape the card components render. A teen's card has no apps (FR-5). */
export function asChildToday(c: ChildCardDTO): ChildTodayDTO {
  return {
    child_id: c.child_id,
    date: c.date,
    used_minutes: c.used_minutes,
    budget_minutes: c.budget.minutes === null ? null : c.budget.minutes + c.budget.bonus_minutes,
    apps: c.tier === 'detail' ? c.top_apps.map((a) => ({ name: a.name, minutes: a.minutes })) : [],
    routine_now: c.routine,
    paused_until: c.paused_until,
    devices: c.devices_line.map((d) => ({ id: d.device_id, name: d.name, os: d.os, last_seen_at: d.last_seen_at, online: d.online })),
  };
}

export interface OfflineContext {
  locale: AppLocale | null;
  timezone: string | null;
}

export function rememberOfflineContext(ctx: { locale: AppLocale; timezone: string }, storage: KeyValue | undefined = browserStorage()) {
  try {
    storage?.setItem(OFFLINE_CONTEXT_KEY, JSON.stringify({ locale: ctx.locale, timezone: ctx.timezone }));
  } catch {
    // Not remembered: the offline page falls back to the browser's language and zone.
  }
}

export function readOfflineContext(storage: KeyValue | undefined = browserStorage()): OfflineContext {
  try {
    const v = JSON.parse(storage?.getItem(OFFLINE_CONTEXT_KEY) ?? 'null') as { locale?: unknown; timezone?: unknown } | null;
    const locale = typeof v?.locale === 'string' ? matchLocale([v.locale]) : null;
    const timezone = typeof v?.timezone === 'string' && isValidTimeZone(v.timezone) ? v.timezone : null;
    return { locale: locale && locale === v?.locale ? locale : null, timezone };
  } catch {
    return { locale: null, timezone: null };
  }
}

/**
 * Sign-out on a shared device (AC5): asks the worker to clear (it also stops a Today in flight
 * from being stored), deletes every Openkin cache from the page too, and forgets the context.
 */
export async function clearOfflineData({
  caches: store = browserCaches(),
  storage = browserStorage(),
  worker = typeof navigator === 'undefined' ? null : (navigator.serviceWorker?.controller ?? null),
  timeoutMs = 1500,
}: { caches?: CacheDeleter; storage?: KeyValue; worker?: Worker | null; timeoutMs?: number } = {}): Promise<void> {
  if (worker) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      try {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          clearTimeout(timer);
          channel.port1.close();
          resolve();
        };
        worker.postMessage({ type: 'clear' }, [channel.port2]);
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
  try {
    if (store) {
      const names = await store.keys();
      await Promise.all(names.filter((n) => n.startsWith(PREFIX)).map((n) => store.delete(n)));
    }
  } catch {
    // No Cache API here.
  }
  try {
    storage?.removeItem(OFFLINE_CONTEXT_KEY);
  } catch {
    // blocked storage
  }
}

/** The shell to cache: the Today page, the manifest and the page's own static files. */
export function shellUrls(resources: readonly string[], origin: string): string[] {
  const out = new Set<string>(['/family', '/manifest.webmanifest']);
  for (const r of resources) {
    try {
      const u = new URL(r, origin);
      if (u.origin !== origin || u.search) continue;
      if (/^\/(_next\/static|brand|icons)\//.test(u.pathname)) out.add(u.pathname);
    } catch {
      // not a URL
    }
  }
  return [...out];
}

/** Hands the shell to the worker once Today has shown online (nothing is cached before). */
export async function cacheShell(): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const resources = performance.getEntriesByType('resource').map((e) => e.name);
    const scripts = [...document.querySelectorAll<HTMLScriptElement>('script[src]')].map((s) => s.src);
    const styles = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((l) => l.href);
    reg.active?.postMessage({ type: 'cache-shell', urls: shellUrls([...resources, ...scripts, ...styles], location.origin) });
  } catch {
    // No worker: Today just isn't available offline.
  }
}

/** Registers the worker (production builds only: dev chunks change on every edit). */
export function registerServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
    // Not installable here (e.g. an insecure origin); the app still works online.
  });
}

// ───────── online / offline ─────────

const subscribe = (f: () => void) => {
  window.addEventListener('online', f);
  window.addEventListener('offline', f);
  return () => {
    window.removeEventListener('online', f);
    window.removeEventListener('offline', f);
  };
};

/** Whether the browser has a network, live; true on the server and until hydrated. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}
