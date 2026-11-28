import { AsyncLocalStorage } from 'node:async_hooks';
import { metrics } from '../lib/metrics';
import { SYSTEM_SCOPE_REASONS } from './system-scope-registry';

/**
 * Which organization the current unit of work may see in Postgres (`rd.org_id`, enforced by
 * row-level security). Fail-closed (ADR-0014, OK-101a):
 * - every request starts in NO_SCOPE, which matches no row; `user` and `device` auth narrow it
 *   to the caller's organization;
 * - code outside any scope (worker loop, scripts) is in NO_SCOPE too;
 * - the system scope '*' is entered only through `withSystemScope(reason, fn)`, which runs on
 *   the `rd_system` connection — the only role for which '*' matches rows (migration 031).
 */
export interface ScopeStore {
  org: string;
  /** Why the system scope was entered (only set when org is '*'). */
  reason?: string;
}

export const tenantScope = new AsyncLocalStorage<ScopeStore>();

export const NO_SCOPE = 'none';
const SYSTEM = '*';

export function currentScope(): string {
  return tenantScope.getStore()?.org ?? NO_SCOPE;
}

export function isSystemScope(scope = currentScope()): boolean {
  return scope === SYSTEM;
}

/** Runs `fn` with database access limited to one organization (or NO_SCOPE). */
export function withScope<T>(org: string, fn: () => Promise<T>): Promise<T> {
  if (org === SYSTEM) throw new Error("withScope cannot enter the system scope '*'; use withSystemScope(reason, fn)");
  return tenantScope.run({ org }, fn);
}

/**
 * Runs `fn` in the system scope: every family's rows, on the `rd_system` connection. Counted
 * in `system_scope_entries_total{reason}`.
 */
export function withSystemScope<T>(reason: string, fn: () => Promise<T>): Promise<T> {
  if (!Object.hasOwn(SYSTEM_SCOPE_REASONS, reason)) throw new Error(`'${reason}' is not a registered system-scope reason`);
  if (reason === 'test.fixture' && process.env.NODE_ENV === 'production') throw new Error('test fixtures never enter the system scope in production');
  metrics.inc('system_scope_entries_total', { reason });
  return tenantScope.run({ org: SYSTEM, reason }, fn);
}
