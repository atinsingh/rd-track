import type { ExtensionStatesV1 } from '@openkin/contracts';
import type { Deps } from '../../context';
import type { Queryable } from '../../db/pool';

/**
 * The alerts writer's hooks (architecture §3.3 `alerts`, §6.7). The heartbeat handler calls
 * them inline, in its transaction; OK-133 fills them in (case (b) `extension_off`, written
 * through `family_alerts` and read only through `visibility.shapeAlert`). Until then they do
 * nothing. They are properties of one object so a test can observe the call.
 */
export interface ExtensionStateChange {
  organizationId: string;
  childId: string;
  deviceId: string;
  /** The last reported state (null before the first `heartbeat.v1`). */
  before: ExtensionStatesV1 | null;
  after: ExtensionStatesV1;
  /** The server time of the heartbeat. */
  at: Date;
}

export const alertsWriter = {
  /** OK-156 AC5: a device's extension state changed. A no-op until OK-133 adds `extension_off`. */
  async extensionStateChanged(_deps: Deps, _q: Queryable, _change: ExtensionStateChange): Promise<void> {},
};
