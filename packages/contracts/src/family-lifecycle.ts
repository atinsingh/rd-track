import { z } from 'zod';

/**
 * `POST /v1/device/lifecycle-ack` (OK-144a AC3, architecture §6.6; FR-14, FR-16b, FR-80): the
 * device confirms it verified a signed `ended` (or `released`) and stopped. From then on its
 * credential answers 401 `device_revoked` everywhere, `family-rules` included. Without an ack the
 * same happens 7 days after the state was issued. The agent half (the "Openkin is off" screen,
 * stop enforcing, send the ack) is OK-314.
 */
export const LIFECYCLE_ACK_STATES = ['ended', 'released'] as const;

export const lifecycleAckV1 = z.strictObject({
  schema: z.literal('lifecycle-ack.v1'),
  /** The signed state the device verified; it must be the device's current one (409 otherwise). */
  state: z.enum(LIFECYCLE_ACK_STATES),
  /** The revision of the signed document that carried it, for the audit trail. */
  revision: z.int().min(0).optional(),
});
export type LifecycleAckV1 = z.infer<typeof lifecycleAckV1>;

export const lifecycleAckV1Response = z.strictObject({
  acknowledged: z.literal(true),
  state: z.enum(LIFECYCLE_ACK_STATES),
});
export type LifecycleAckV1Response = z.infer<typeof lifecycleAckV1Response>;
