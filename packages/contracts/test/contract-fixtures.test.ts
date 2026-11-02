import { createPublicKey, verify } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsPlugin from 'ajv-formats';
import * as contracts from '../src/index';
import { FAMILY_WIRE_CONTRACTS, toJsonSchema } from '../src/json-schema';

// ajv-formats is CommonJS: its default export is the plugin function.
const addFormats = addFormatsPlugin as unknown as (ajv: Ajv2020) => Ajv2020;

/**
 * OK-118 AC2 (NFR-25; architecture §5.1 contract policy rule 5), the zod side. Every shared
 * fixture under `agent/crates/rd-agent-core/tests/fixtures/` is registered in `contracts.json`
 * and checked here by the zod schemas, and by the Rust serde types in
 * `agent/crates/rd-agent-core/tests/contract_fixtures.rs` from the same registry: valid bodies
 * accepted and invalid ones refused on both sides. A new fixture fails both until it has a
 * registry entry naming its zod export and a Rust type.
 */

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const DIR = resolve(ROOT, 'agent/crates/rd-agent-core/tests/fixtures');

type Case = { name: string; body: unknown; path?: string; code?: string };
type Entry = {
  fixture: string;
  kind: 'cases' | 'signed-envelope' | 'vectors';
  zod?: string;
  zod_response?: string | null;
  rust?: string;
  rust_response?: string;
  ts_test?: string | null;
  ts_reason?: string;
  rust_test?: string;
};

const registry = JSON.parse(readFileSync(resolve(DIR, 'contracts.json'), 'utf8')) as { contracts: Entry[] };
const fixtureFiles = readdirSync(DIR)
  .filter((f) => f.endsWith('.v1.json'))
  .sort();
const read = (f: string) => JSON.parse(readFileSync(resolve(DIR, f), 'utf8'));

/** The zod schema exported from `@openkin/contracts` under `name`. */
function zodExport(name: string): z.ZodType {
  const s = (contracts as Record<string, unknown>)[name];
  expect(s instanceof z.ZodType, `${name} is an exported zod schema of @openkin/contracts`).toBe(true);
  return s as z.ZodType;
}

describe('OK-118 the fixture registry', () => {
  it('registers every *.v1.json fixture exactly once, and nothing that is not there', () => {
    const registered = registry.contracts.map((c) => c.fixture).sort();
    const missing = fixtureFiles.filter((f) => !registered.includes(f));
    expect(missing, `fixtures without an entry in ${DIR}/contracts.json (name the zod export and a Rust type)`).toEqual([]);
    expect(new Set(registered).size, 'one entry per fixture').toBe(registered.length);
    for (const f of registered) expect(fixtureFiles, `${f} is registered but missing`).toContain(f);
  });

  it('names an exported zod contract and a Rust type for every wire-shape fixture', () => {
    for (const c of registry.contracts.filter((e) => e.kind !== 'vectors')) {
      zodExport(c.zod!);
      if (c.zod_response) zodExport(c.zod_response);
      expect(c.rust, `${c.fixture}: the Rust type (contract_fixtures.rs check_case)`).toMatch(/^[a-z0-9.-]+$/);
      if (c.kind === 'cases') expect(c.rust_response, `${c.fixture}: the Rust response type`).toMatch(/^[a-z0-9.-]+$/);
    }
  });
});

describe('OK-118 AC2: every fixture through the zod schemas', () => {
  for (const c of registry.contracts.filter((e) => e.kind === 'cases')) {
    describe(c.fixture, () => {
      const f = read(c.fixture) as { valid: Case[]; invalid: Case[]; protected?: Case[]; response?: unknown };

      it('accepts every valid body (and every protected one: valid at the schema level)', () => {
        const s = zodExport(c.zod!);
        expect(f.valid.length).toBeGreaterThan(0);
        for (const v of [...f.valid, ...(f.protected ?? [])]) {
          const r = s.safeParse(v.body);
          expect(r.success, `${v.name}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
        }
      });

      it('refuses every invalid body at the path the fixture names', () => {
        const s = zodExport(c.zod!);
        expect(f.invalid.length).toBeGreaterThan(0);
        for (const v of f.invalid) {
          const r = s.safeParse(v.body);
          expect(r.success, v.name).toBe(false);
          // An unknown key is reported at the object ('') and by its own path (`url`).
          const paths = r.error!.issues.flatMap((i) => [i.path.join('.'), ...('keys' in i ? (i.keys as string[]) : []).map((k) => [...i.path, k].join('.'))]);
          if (v.path !== undefined) expect(paths, v.name).toContain(v.path);
        }
      });

      if (c.zod_response) {
        it('parses the response', () => {
          expect(f.response, 'a response example').toBeDefined();
          const r = zodExport(c.zod_response!).safeParse(f.response);
          expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
        });
      }
    });
  }

  for (const c of registry.contracts.filter((e) => e.kind === 'signed-envelope')) {
    it(`${c.fixture}: the API-signed payload parses with ${c.zod} and its signature verifies; one changed byte does not`, () => {
      const f = read(c.fixture) as {
        device_id: string;
        key_set: { keys: { key_id: string; public_key: string }[] };
        envelope: { payload_b64: string; signature_b64: string; key_id: string };
      };
      const bytes = Buffer.from(f.envelope.payload_b64, 'base64');
      const r = zodExport(c.zod!).safeParse(JSON.parse(bytes.toString('utf8')));
      expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
      expect((r.data as { device_id: string }).device_id).toBe(f.device_id);
      const k = f.key_set.keys.find((x) => x.key_id === f.envelope.key_id)!;
      const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(k.public_key, 'base64').toString('base64url') }, format: 'jwk' });
      const sig = Buffer.from(f.envelope.signature_b64, 'base64');
      expect(verify(null, bytes, pub, sig)).toBe(true);
      const tampered = Buffer.from(bytes);
      const mid = Math.floor(tampered.length / 2);
      tampered[mid] = tampered[mid]! ^ 0x01;
      expect(verify(null, tampered, pub, sig)).toBe(false);
    });
  }

  for (const c of registry.contracts.filter((e) => e.kind === 'vectors')) {
    it(`${c.fixture}: the shared vectors are read by a test on each side`, () => {
      const rust = resolve(ROOT, c.rust_test!);
      expect(existsSync(rust), c.rust_test).toBe(true);
      expect(readFileSync(rust, 'utf8')).toContain(c.fixture);
      if (c.ts_test === null) {
        expect(c.ts_reason, `${c.fixture}: a device-only fixture says why`).toBeTruthy();
      } else {
        const ts = resolve(ROOT, c.ts_test!);
        expect(existsSync(ts), c.ts_test!).toBe(true);
        expect(readFileSync(ts, 'utf8')).toContain(c.fixture);
      }
    });
  }
});

/**
 * OK-118 AC2 (CR1b-8): the same fixtures through the **exported JSON Schema** (what CI writes and
 * other languages read), with Ajv, so an exporter that loosens or drops a constraint fails here.
 * An invalid case marked `refinement` is refused by a zod refinement JSON Schema can't express;
 * the export must then accept it (so the marker can't hide a real gap).
 */
describe('OK-118 AC2: every fixture through the exported JSON Schema (Ajv)', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  const exportedName = (zodName: string): string => {
    const s = zodExport(zodName);
    const hit = Object.entries(FAMILY_WIRE_CONTRACTS).find(([, v]) => v === s);
    expect(hit, `${zodName} is exported in FAMILY_WIRE_CONTRACTS`).toBeDefined();
    return hit![0];
  };
  const validator = (zodName: string) => ajv.compile(toJsonSchema(zodExport(zodName)));

  it('covers every wire-shape fixture of the registry', () => {
    const cases = registry.contracts.filter((e) => e.kind === 'cases');
    expect(cases.map((c) => c.fixture)).toEqual(expect.arrayContaining(['link-request.v1.json', 'enroll.v1.json', 'device-request.v1.json', 'heartbeat.v1.json']));
  });

  for (const c of registry.contracts.filter((e) => e.kind === 'cases')) {
    describe(c.fixture, () => {
      const f = read(c.fixture) as { valid: (Case & { refinement?: string })[]; invalid: (Case & { refinement?: string })[]; protected?: Case[]; response?: unknown };

      it(`valid bodies pass ${c.zod}'s exported schema; invalid ones fail it`, () => {
        exportedName(c.zod!);
        const v = validator(c.zod!);
        for (const b of [...f.valid, ...(f.protected ?? [])]) expect(v(b.body), `${b.name}: ${ajv.errorsText(v.errors)}`).toBe(true);
        for (const b of f.invalid) expect(v(b.body), b.refinement ? `${b.name} (zod refinement only)` : b.name).toBe(Boolean(b.refinement));
      });

      if (c.zod_response) {
        it('the response passes the exported response schema', () => {
          exportedName(c.zod_response!);
          const v = validator(c.zod_response!);
          expect(v(f.response), ajv.errorsText(v.errors)).toBe(true);
        });
      }
    });
  }

  for (const c of registry.contracts.filter((e) => e.kind === 'signed-envelope')) {
    it(`${c.fixture}: the signed payload passes the exported family-rules schema`, () => {
      const f = read(c.fixture) as { envelope: { payload_b64: string } };
      const payload = JSON.parse(Buffer.from(f.envelope.payload_b64, 'base64').toString('utf8'));
      const arms = ['family-rules.v1', 'family-rules.v1.lifecycle'].map((n) => ajv.compile(toJsonSchema(FAMILY_WIRE_CONTRACTS[n]!)));
      expect(arms.some((v) => v(payload)), c.fixture).toBe(true);
    });
  }
});
