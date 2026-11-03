import type { Deps } from '../../context';
import { enterScope, one, type Queryable } from '../../db/pool';
import { sha256Hex } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { alertsWriter } from '../alerts';

/**
 * `POST /v1/x/u/:nonce` (architecture §5.3, §6.7; FR-38): the page the browser opens when the
 * Openkin extension is uninstalled. No cookie, no credential: the nonce (its hash) is verified
 * by the allow-listed `rd_uninstall_nonce`, which names one active device and its organization
 * (OK-155, ADR-0014 "Public writes"); the `extension_off` alert is written in that scope, in
 * this transaction. One alert per device within 24 h (the alerts writer, OK-133). Unknown nonce or inactive device: 404.
 */
export async function extensionUninstalled(deps: Pick<Deps, 'now'>, q: Queryable, nonce: string): Promise<{ ok: true; message_key: 'extension.uninstalled' }> {
  if (!/^[A-Za-z0-9_-]{16,200}$/.test(nonce)) throw errors.notFound('Device');
  const found = await one<{ device_id: string; organization_id: string }>(q, 'SELECT device_id, organization_id FROM rd_uninstall_nonce($1)', [sha256Hex(nonce)]);
  if (!found) throw errors.notFound('Device');
  await enterScope(q, found.organization_id);
  const dev = await one<{ user_id: string }>(q, `SELECT user_id FROM devices WHERE id = $1`, [found.device_id]);
  if (!dev) throw errors.notFound('Device');
  // The alerts writer (OK-133): one `extension_off` per device within 24 h, shared with the
  // heartbeat's case (b); no browser is named (the page doesn't know which), so `data` is {}.
  await alertsWriter.extensionOff(deps, q, { organizationId: found.organization_id, childId: dev.user_id, deviceId: found.device_id, at: deps.now() });
  return { ok: true, message_key: 'extension.uninstalled' };
}
