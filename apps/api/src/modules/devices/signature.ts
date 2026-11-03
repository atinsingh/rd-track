import { createHash, createPublicKey, verify } from 'node:crypto';
import { DEVICE_SIGNATURE_MAX_SKEW_S, deviceSignatureBase, parseDeviceSignatureHeader } from '@openkin/contracts';
import { DeviceSignatureError } from '../../lib/errors';
import { ED25519_SPKI_PREFIX } from './service';

/** SHA-256 of the empty body (a GET, or a POST without one). */
export const EMPTY_BODY_SHA256 = createHash('sha256').update('').digest('hex');

/**
 * `x-ok-sig` (OK-111 AC2, NFR-7; architecture §5.1): a device enrolled with a key signs every
 * `/v1/device/*` call — method, path with query, SHA-256 of the raw body, unix time — with it.
 * Refused unless the header is well formed, `t` is within ±300 s of the server clock and the
 * Ed25519 signature verifies with the device's stored key: 401 `unauthenticated`, with the
 * server's time (D1). The window stays ±300 s (`DEVICE_SIGNATURE_MAX_SKEW_S`); there is no replay
 * cache inside it (CR2b-7, accepted and recorded in architecture §8.2).
 */
export function assertDeviceSignature(
  now: Date,
  publicKeyB64: string,
  req: { method: string; url: string; header: string | undefined; bodySha256: string | undefined },
): void {
  const refuse = (reason: 'time_skew' | 'bad_signature' = 'bad_signature') =>
    Object.assign(new DeviceSignatureError(401, 'unauthenticated', 'Request signature missing or invalid'), { reason });
  const h = parseDeviceSignatureHeader(req.header);
  if (!h) throw refuse();
  if (Math.abs(Math.floor(now.getTime() / 1000) - h.t) > DEVICE_SIGNATURE_MAX_SKEW_S) throw refuse('time_skew');
  const base = deviceSignatureBase(req.method, req.url, req.bodySha256 ?? EMPTY_BODY_SHA256, h.t);
  let ok = false;
  try {
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyB64, 'base64')]), format: 'der', type: 'spki' });
    ok = verify(null, Buffer.from(base), key, Buffer.from(h.s, 'base64'));
  } catch {
    ok = false;
  }
  if (!ok) throw refuse();
}
