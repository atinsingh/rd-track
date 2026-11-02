import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as agentApi from '../src/agent-api';
import * as deviceRequests from '../src/device-requests';
import * as family from '../src/family';
import * as familyDevice from '../src/family-device';
import * as heartbeat from '../src/heartbeat';
import { FAMILY_WIRE_CONTRACTS, propertyNames, toJsonSchema } from '../src/json-schema';
import * as removalProtection from '../src/removal-protection';

/**
 * OK-118 AC6, FR-1 "always visible" (S1-4): no family contract — device or parent — and not
 * the policy resolver's input or output has a field that could hide, rename or silence
 * Openkin, and the signed `family-rules.v1` document has no field that could suppress the
 * device's notices. Checked on the exported JSON Schemas, at every depth. A reviewed false
 * positive goes in `no-stealth-allow-list.json` with its reason.
 */

const STEALTH = /hid(e|den)|stealth|invisible|rename|app_name|icon|silent/i;
/** Anything that could switch off or quieten the first-run, sign-in or weekly notices or the tray line. */
const NOTICE_SUPPRESSION = /notice|notif|tray|banner|remind|quiet|mute|suppress|dismiss|snooze|visib|show|display/i;

const HERE = fileURLToPath(new URL('.', import.meta.url));
const allowList = JSON.parse(readFileSync(resolve(HERE, 'no-stealth-allow-list.json'), 'utf8')) as {
  entries: { contract: string; path: string; reason: string }[];
};

/** Every family contract: every zod export of the family modules, the link and enrol bodies, and the wire list. */
function familyContracts(): Record<string, z.ZodType> {
  const out: Record<string, z.ZodType> = {};
  const modules: Record<string, Record<string, unknown>> = { family, familyDevice, heartbeat, deviceRequests, removalProtection };
  for (const [m, mod] of Object.entries(modules)) {
    for (const [k, v] of Object.entries(mod)) if (v instanceof z.ZodType) out[`${m}.${k}`] = v;
  }
  // agent-api.ts mixes Track and family; the family ones are the link and enrol bodies.
  for (const k of ['familyEnrollRequest', 'linkRequestCreate', 'linkApprove', 'linkDeny', 'linkViewQuery', 'linkTokenRequest'] as const) {
    out[`agentApi.${k}`] = (agentApi as Record<string, unknown>)[k] as z.ZodType;
  }
  for (const [k, v] of Object.entries(FAMILY_WIRE_CONTRACTS)) out[k] = v;
  return out;
}

function offenders(schemas: Record<string, z.ZodType>, re: RegExp) {
  const allowed = new Set(allowList.entries.map((e) => `${e.contract} ${e.path}`));
  const hits: string[] = [];
  for (const [name, s] of Object.entries(schemas)) {
    for (const p of propertyNames(toJsonSchema(s))) {
      if (re.test(p.name) && !allowed.has(`${name} ${p.path}`)) hits.push(`${name}: ${p.path}`);
    }
  }
  return hits;
}

describe('OK-118 AC6: FR-1 no stealth, on the exported JSON Schemas', () => {
  const all = familyContracts();

  it('covers the family contracts, the policy resolver input and output and the signed document', () => {
    expect(Object.keys(all).length).toBeGreaterThan(30);
    for (const k of ['family-rules.resolver.input', 'family-rules.resolver.output', 'family-rules.v1', 'usage.v1', 'heartbeat.v1', 'device-request.v1']) {
      expect(all[k], k).toBeDefined();
    }
  });

  it('no property, at any depth, can hide, rename or silence Openkin', () => {
    expect(offenders(all, STEALTH)).toEqual([]);
  });

  it('the signed family-rules.v1 document has no field that can suppress the device notices', () => {
    const doc = { 'family-rules.v1': all['family-rules.v1']!, 'family-rules.v1.lifecycle': all['family-rules.v1.lifecycle']! };
    expect(offenders(doc, NOTICE_SUPPRESSION)).toEqual([]);
  });

  it('every allow-list entry is reviewed and still needed', () => {
    for (const e of allowList.entries) {
      expect(e.reason.length, `${e.contract} ${e.path}: a reason`).toBeGreaterThan(10);
      const s = all[e.contract];
      expect(s, e.contract).toBeDefined();
      expect(propertyNames(toJsonSchema(s!)).some((p) => p.path === e.path), `${e.contract} ${e.path} still exists`).toBe(true);
    }
  });

  it('would catch a stealth field (the check itself)', () => {
    const bad = { probe: z.strictObject({ rules: z.strictObject({ hide_tray_icon: z.boolean(), x: z.array(z.strictObject({ silent: z.boolean() })) }) }) };
    expect(offenders(bad, STEALTH)).toEqual(['probe: rules.hide_tray_icon', 'probe: rules.x[].silent']);
    const quiet = { probe: z.strictObject({ weekly_notice: z.boolean().optional() }) };
    expect(offenders(quiet, NOTICE_SUPPRESSION)).toEqual(['probe: weekly_notice']);
  });
});
