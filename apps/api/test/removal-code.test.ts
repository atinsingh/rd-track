import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acceptedCodeCounters } from '@rd/contracts';
import { removalCode, removalCounter } from '../src/lib/crypto';

/**
 * OK-163a AC5 (arch §16.1 "Code scheme"): the parent code is TOTP per RFC 6238 with
 * HMAC-SHA-256, 8 digits and a 600-s step. The server computes the same codes as the device
 * verifiers: these are the shared vectors rd-agent-core runs too (tests/removal_vectors.rs).
 */
const VECTORS = resolve(__dirname, '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/removal-code.v1.json');

interface Row {
  secret_hex: string;
  time?: string;
  unix: number;
  counter: number;
  code: string;
}
interface Verify {
  name: string;
  secret_hex: string;
  trusted: string;
  wall: string;
  code_counter: number;
  last_counter?: number;
  expect: { ok: number } | { err: 'wrong' | 'used' };
}
const v = JSON.parse(readFileSync(VECTORS, 'utf8')) as {
  algorithm: string;
  digits: number;
  step_seconds: number;
  edge_seconds: number;
  vectors: Row[];
  rfc6238: Row[];
  acceptance: { time: string; counters: number[] }[];
  verify: Verify[];
};

/**
 * The device's code entry (CC-4), as the TypeScript reference for the native ports: the steps of
 * `max(trusted, wall)` with the 120-s edges, single use above the highest accepted counter.
 */
function enter(secret: Buffer, code: string, trusted: Date, wall: Date, last?: number): { ok: number } | { err: 'wrong' | 'used' } {
  const at = Math.max(trusted.getTime(), wall.getTime());
  const hit = acceptedCodeCounters(at).find((c) => removalCode(secret, c) === code);
  if (hit === undefined) return { err: 'wrong' };
  return last !== undefined && hit <= last ? { err: 'used' } : { ok: hit };
}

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

  it('CC-4: the server’s step counter is the shared one at every acceptance boundary', () => {
    expect(v.edge_seconds).toBe(120);
    for (const row of v.acceptance) expect(row.counters, row.time).toContain(removalCounter(new Date(row.time)));
  });

  for (const c of v.verify) {
    it(`CC-4 code entry: ${c.name}`, () => {
      const secret = Buffer.from(c.secret_hex, 'hex');
      expect(enter(secret, removalCode(secret, c.code_counter), new Date(c.trusted), new Date(c.wall), c.last_counter)).toEqual(c.expect);
    });
  }

  it('matches RFC 6238 appendix B (SHA-256, 8 digits)', () => {
    for (const row of v.rfc6238) expect(removalCode(Buffer.from(row.secret_hex, 'hex'), row.counter), String(row.unix)).toBe(row.code);
  });
});
