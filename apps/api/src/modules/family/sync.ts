import type { DeviceSyncResponse } from '@openkin/contracts';
import pg from 'pg';
import type { DeviceActor, Deps } from '../../context';
import { one, type Queryable } from '../../db/pool';
import { acquireDeviceLease } from '../devices/limits';
import { dbNow } from './clock';

/**
 * The sync long-poll (OK-113, ADR-0008, architecture §6.3). A child's desktop holds
 * `GET /v1/device/sync?revision=` for up to `config.syncHoldMs`; it returns as soon as
 * `NOTIFY rules_changed '<org>:<revision>'` names a newer revision for its family, or
 * `NOTIFY child_inbox '<child>'` names its child. Payloads are ids only. A lost notification
 * costs at most a minute: the device also learns the revision from its heartbeat.
 *
 * One LISTEN connection per API process, shared by every held request; one concurrent sync
 * per device credential across every API task: a lease row in Postgres (OK-156 AC6, carried
 * from OK-113 AC6 / CR1-17); a second gets 429.
 */

interface Waiter {
  organizationId: string;
  childId: string;
  revision: number;
  wake: (r: { revision?: number; inbox: boolean }) => void;
}

const RULES_CHANNEL = 'rules_changed';
const INBOX_CHANNEL = 'child_inbox';

export class ChangeBus {
  private client: pg.Client | null = null;
  private connecting: Promise<void> | null = null;
  private readonly waiters = new Set<Waiter>();
  private closed = false;

  constructor(private readonly url: string) {}

  /** Starts listening (once); a broken connection is re-made on the next wait. */
  private ensure(): Promise<void> {
    if (this.client) return Promise.resolve();
    if (this.connecting) return this.connecting;
    const c = new pg.Client({ connectionString: this.url });
    this.connecting = (async () => {
      c.on('notification', (n) => this.dispatch(n.channel, n.payload ?? ''));
      // CR1-6: a lost connection wakes every waiter, so each re-reads the revision instead of
      // holding on a connection that will never notify; the next wait re-connects.
      const lost = () => {
        if (this.client === c) this.client = null;
        c.end().catch(() => undefined);
        for (const w of [...this.waiters]) w.wake({ inbox: false });
      };
      c.on('error', lost);
      c.on('end', lost);
      await c.connect();
      await c.query(`LISTEN ${RULES_CHANNEL}; LISTEN ${INBOX_CHANNEL}`);
      this.client = c;
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private dispatch(channel: string, payload: string) {
    if (channel === RULES_CHANNEL) {
      const [org, rev] = payload.split(':');
      const revision = Number(rev);
      for (const w of this.waiters) if (w.organizationId === org && revision > w.revision) w.wake({ revision, inbox: false });
    } else if (channel === INBOX_CHANNEL) {
      for (const w of this.waiters) if (w.childId === payload) w.wake({ inbox: true });
    }
  }

  /** Registers a waiter now (before the caller reads the current revision, so nothing is missed). */
  async subscribe(organizationId: string, childId: string, revision: number): Promise<{ next: Promise<{ revision?: number; inbox: boolean }>; cancel: () => void }> {
    if (this.closed) throw new Error('the change bus is closed');
    await this.ensure();
    let waiter!: Waiter;
    const next = new Promise<{ revision?: number; inbox: boolean }>((resolve) => {
      waiter = { organizationId, childId, revision, wake: (r) => {
        this.waiters.delete(waiter);
        resolve(r);
      } };
    });
    this.waiters.add(waiter);
    return { next, cancel: () => this.waiters.delete(waiter) };
  }

  async close(): Promise<void> {
    this.closed = true;
    this.waiters.clear();
    const c = this.client;
    this.client = null;
    await c?.end().catch(() => undefined);
  }
}

const buses = new WeakMap<Deps, ChangeBus>();

/** The process's bus for these deps (one LISTEN connection). */
export function changeBus(deps: Deps): ChangeBus {
  let b = buses.get(deps);
  if (!b) {
    b = new ChangeBus(deps.config.databaseUrl);
    buses.set(deps, b);
  }
  return b;
}

export async function closeChangeBus(deps: Deps): Promise<void> {
  await buses.get(deps)?.close();
  buses.delete(deps);
}

/** Wakes the held sync of this child's devices: an answer or an alert waits (delivered at commit). */
export async function notifyChildInbox(q: Queryable, childId: string): Promise<void> {
  await q.query(`SELECT pg_notify('child_inbox', $1)`, [childId]);
}

/** A lease outlives the hold by this much, so a task that died mid-hold frees it soon after. */
const LEASE_MARGIN_MS = 10_000;

/**
 * `null` means 304: nothing changed while held. `signal` aborts the hold when the device drops
 * the connection, so its slot is free for the reconnect at once (CR1-6).
 */
export async function deviceSync(deps: Deps, q: Queryable, device: DeviceActor, revision: number, signal?: AbortSignal): Promise<DeviceSyncResponse | null> {
  // Architecture §5.3: 1 concurrent sync per credential, shared by every API task.
  const release = await acquireDeviceLease(q, device, 'sync', await dbNow(deps, q), deps.config.syncHoldMs + LEASE_MARGIN_MS);
  try {
    const sub = await changeBus(deps).subscribe(device.organizationId, device.userId, revision);
    const current = async () => (await one<{ policy_revision: number }>(q, 'SELECT policy_revision FROM organizations WHERE id = $1', [device.organizationId]))!.policy_revision;
    const now = await current();
    if (now > revision) {
      sub.cancel();
      return { policy_revision: now, inbox: false };
    }
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), deps.config.syncHoldMs);
      onAbort = () => resolve(null);
      if (signal?.aborted) resolve(null);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    const woke = await Promise.race([sub.next, timeout]);
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    sub.cancel();
    if (!woke) return null;
    return { policy_revision: woke.revision ?? (await current()), inbox: woke.inbox };
  } finally {
    await release();
  }
}
