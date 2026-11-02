import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as contracts from '../src/index';
import { FAMILY_WIRE_CONTRACTS, breakingChanges, toJsonSchema } from '../src/json-schema';

/**
 * OK-118 AC1 and AC4 (contract policy rules 2 and 5): CI exports JSON Schema from the zod
 * contracts of every family wire shape (`JSON_SCHEMA_OUT=<dir>` writes them; the CI job keeps
 * them as an artifact), and a change that is not additive within the major version fails with
 * the offending path. Snapshots: `packages/contracts/json-schema/<name>.schema.json`; an
 * additive change is accepted into them with `UPDATE_JSON_SCHEMA=1`.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SNAPSHOTS = resolve(HERE, '../json-schema');
const FIXTURES = resolve(HERE, '../../../agent/crates/rd-agent-core/tests/fixtures');
const snapshotPath = (name: string) => resolve(SNAPSHOTS, `${name}.schema.json`);

describe('OK-118 AC1: JSON Schema exported from the zod contracts', () => {
  it('exports every family wire contract (and writes them to JSON_SCHEMA_OUT in CI)', () => {
    const out = process.env.JSON_SCHEMA_OUT;
    if (out) mkdirSync(out, { recursive: true });
    for (const [name, schema] of Object.entries(FAMILY_WIRE_CONTRACTS)) {
      const js = toJsonSchema(schema);
      expect(js.$schema, name).toContain('2020-12');
      expect(JSON.stringify(js).length, name).toBeGreaterThan(20);
      if (out) writeFileSync(resolve(out, `${name}.schema.json`), `${JSON.stringify(js, null, 2)}\n`);
    }
  });

  it('includes the contract of every registered fixture (family-rules.v1, usage.v1, heartbeat.v1, device-request.v1)', () => {
    const registry = JSON.parse(readFileSync(resolve(FIXTURES, 'contracts.json'), 'utf8')) as { contracts: { zod?: string; zod_response?: string | null }[] };
    const exported = new Set(Object.values(FAMILY_WIRE_CONTRACTS));
    const all = contracts as Record<string, unknown>;
    for (const c of registry.contracts) {
      for (const n of [c.zod, c.zod_response].filter((x): x is string => !!x)) {
        const s = all[n] as z.ZodType;
        // A union document is covered by its arms (family-rules: the full and the lifecycle-only payload).
        const arms = s instanceof z.ZodUnion ? (s.options as z.ZodType[]) : [s];
        expect(exported.has(s) || arms.every((a) => exported.has(a)), `${n} is in FAMILY_WIRE_CONTRACTS`).toBe(true);
      }
    }
  });
});

describe('OK-118 AC4: changes within v1 are additive only', () => {
  for (const [name, schema] of Object.entries(FAMILY_WIRE_CONTRACTS)) {
    it(`${name} is an additive change of its snapshot`, () => {
      const now = toJsonSchema(schema);
      const file = snapshotPath(name);
      if (!existsSync(file)) {
        if (process.env.UPDATE_JSON_SCHEMA === '1') {
          mkdirSync(SNAPSHOTS, { recursive: true });
          writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
          return;
        }
        throw new Error(`no snapshot for ${name}: run UPDATE_JSON_SCHEMA=1 pnpm --filter @openkin/contracts test`);
      }
      const before = JSON.parse(readFileSync(file, 'utf8'));
      const breaking = breakingChanges(before, now);
      expect(breaking.map((b) => `${name}: ${b.path}: ${b.change}`), 'not additive within v1 (a new major version is needed)').toEqual([]);
      if (process.env.UPDATE_JSON_SCHEMA === '1') writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    });
  }
});

describe('breakingChanges names the offending path', () => {
  const base = toJsonSchema(
    z.strictObject({
      schema: z.literal('usage.v1'),
      seq: z.int().min(1),
      days: z.array(z.strictObject({ local_date: z.iso.date(), category: z.enum(['games', 'video']), note: z.string().max(140).optional() })),
    }),
  );
  const changed = (s: z.ZodType) => breakingChanges(base, toJsonSchema(s));

  it('allows an added optional field and an added enum value', () => {
    expect(
      changed(
        z.strictObject({
          schema: z.literal('usage.v1'),
          seq: z.int().min(1),
          minor: z.int().optional(),
          days: z.array(z.strictObject({ local_date: z.iso.date(), category: z.enum(['games', 'video', 'school']), note: z.string().max(200).optional() })),
        }),
      ),
    ).toEqual([]);
  });

  it('refuses a removed field, a newly required field, a removed enum value, a type change and a tighter bound', () => {
    const r = changed(
      z.strictObject({
        schema: z.literal('usage.v1'),
        seq: z.string(),
        sent_at: z.string(),
        days: z.array(z.strictObject({ category: z.enum(['games']), note: z.string().max(100).optional() })),
      }),
    );
    const paths = r.map((x) => `${x.path}: ${x.change}`);
    expect(paths).toEqual(
      expect.arrayContaining([
        'seq: type integer → string',
        'sent_at: new required property',
        'days[].local_date: property removed',
        'days[].category: enum value(s) removed: video',
        'days[].note: maxLength 140 → 100',
      ]),
    );
  });
});
