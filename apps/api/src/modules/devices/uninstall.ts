import { localDateOf } from '@openkin/contracts';
import type { Deps } from '../../context';
import { enterScope, one, type Queryable } from '../../db/pool';
import { sha256Hex } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { notifyChildInbox } from '../family/sync';
import { childForTier, tierAt } from '../visibility';

/**
 * `POST /v1/x/u/:nonce` (architecture §5.3, §6.7; FR-38): the page the browser opens when the
 * Openkin extension is uninstalled. No cookie, no credential: the nonce (its hash) is verified
 * by the allow-listed `rd_uninstall_nonce`, which names one active device and its organization
 * (OK-155, ADR-0014 "Public writes"); the `extension_off` alert is written in that scope, in
 * this transaction. One alert per device and local day. Unknown nonce or inactive device: 404.
 */
export async function extensionUninstalled(deps: Pick<Deps, 'now'>, q: Queryable, nonce: string): Promise<{ ok: true; message_key: 'extension.uninstalled' }> {
  if (!/^[A-Za-z0-9_-]{16,200}$/.test(nonce)) throw errors.notFound('Device');
  const found = await one<{ device_id: string; organization_id: string }>(q, 'SELECT device_id, organization_id FROM rd_uninstall_nonce($1)', [sha256Hex(nonce)]);
  if (!found) throw errors.notFound('Device');
  await enterScope(q, found.organization_id);
  const dev = await one<{ user_id: string }>(q, `SELECT user_id FROM devices WHERE id = $1`, [found.device_id]);
  if (!dev) throw errors.notFound('Device');
  const child = await childForTier(q, dev.user_id);
  const now = deps.now();
  const day = localDateOf(now, child.timezone || 'UTC');
  // Structured data only, never the browser (a category-tier alert can't hold one, ADR-0006).
  const r = await q.query(
    `INSERT INTO family_alerts (organization_id, child_id, device_id, kind, data, tier_at_write, dedupe_key, created_at)
     VALUES ($1, $2, $3, 'extension_off', '{}', $4, $5, $6) ON CONFLICT (organization_id, dedupe_key) DO NOTHING`,
    [found.organization_id, dev.user_id, found.device_id, tierAt(child, now), `extension_off:${found.device_id}:${day}`, now.toISOString()],
  );
  if (r.rowCount) await notifyChildInbox(q, dev.user_id);
  return { ok: true, message_key: 'extension.uninstalled' };
}
