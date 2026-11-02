import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { removalCode, removalCounter } from '../src/lib/crypto';

/**
 * OK-163a AC5 (arch §16.1 "Code scheme"): the parent code is TOTP per RFC 6238 with
 * HMAC-SHA-256, 8 digits and a 600-s step. The server computes the same codes as the device
 * verifiers: these are the shared vectors rd-agent-core runs too (tests/removal_vectors.rs).
 */
const VECTORS = resolve(__dirname, '../../../agent/crates/rd-agent-core/tests/fixtures/removal-code.v1.json');

interface Row {
  secret_hex: string;
  time?: string;
  unix: number;
  counter: number;
  code: string;
}
const v = JSON.parse(readFileSync(VECTORS, 'utf8')) as { algorithm: string; digits: number; step_seconds: number; vectors: Row[]; rfc6238: Row[] };

describe('OK-163a the parent code (shared vectors)', () => {
  it('is HMAC-SHA-256, 8 digits, 600-s step', () => {
    expect([v.algorithm, v.digits, v.step_seconds]).toEqual(['HMAC-SHA-256', 8, 600]);
  });

  for (const row of v.vectors) {
    it(`${row.time} → ${row.code}`, () => {
      expect(removalCounter(new Date(row.time!))).toBe(row.counter);
      expect(removalCode(Buffer.from(row.secret_hex, 'hex'), row.counter)).toBe(row.code);
    });
  }

  it('matches RFC 6238 appendix B (SHA-256, 8 digits)', () => {
    for (const row of v.rfc6238) expect(removalCode(Buffer.from(row.secret_hex, 'hex'), row.counter), String(row.unix)).toBe(row.code);
  });
});
