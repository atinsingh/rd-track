import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import type { TestKeySet } from './index';

/**
 * The CI signing key set (OK-113 AC7, OK-115a AC6): two fixed Ed25519 keys made from public
 * test seeds, so the API's test signer and the Rust verifier's tests agree without a server.
 * Test-only: these keys sign nothing outside CI.
 */
function fromSeed(byte: number): { privateKey: KeyObject; publicKeyB64: string } {
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, byte)]);
  const privateKey = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  return { privateKey, publicKeyB64: Buffer.from(spki.subarray(spki.length - 32)).toString('base64') };
}

export const CI_CURRENT = { keyId: 'ci-1', ...fromSeed(0x31) };
export const CI_NEXT = { keyId: 'ci-2', ...fromSeed(0x32) };

/** What a device pins: the current key and the next one (architecture §5.3, REC-4). */
export const CI_KEY_SET: TestKeySet = {
  keys: [
    { key_id: CI_CURRENT.keyId, public_key: CI_CURRENT.publicKeyB64, status: 'current' },
    { key_id: CI_NEXT.keyId, public_key: CI_NEXT.publicKeyB64, status: 'next' },
  ],
};

/** The API's signing key, as config wants it, set to the CI current key. */
export const CI_SIGNING_KEY = { keyId: CI_CURRENT.keyId, privateKey: CI_CURRENT.privateKey, publicKeyB64: CI_CURRENT.publicKeyB64 };
