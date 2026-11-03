import { describe, expect, it } from 'vitest';
import {
  FAMILY_EMAIL_PREFERENCE_DEFAULTS,
  FAMILY_PREFERENCE_DEFAULTS,
  WHO_LOOKED_SETTING,
  childRemove,
  familyPreferencesSchema,
  isKnownTimezone,
} from '../src/family-children';
import { childCreate, childUpdate } from '../src/family';
import { lifecycleAckV1 } from '../src/family-lifecycle';
import { propertyNames, toJsonSchema } from '../src/json-schema';

/** OK-140 (FR-13, NFR-18 (e)) and OK-144a: the add, edit and remove shapes, and the privacy defaults. */
const maya = { display_name: 'Maya', birth_year: 2014, birth_month: 5, jurisdiction: 'CA-QC' };

describe('OK-140 childCreate', () => {
  it('AC1: takes an ISO jurisdiction, a language and a time zone; the API v1 region is still accepted', () => {
    expect(childCreate.parse({ ...maya, language: 'fr-CA', timezone: 'America/Toronto', color: 'teal' })).toMatchObject({ jurisdiction: 'CA-QC', language: 'fr-CA', timezone: 'America/Toronto' });
    expect(childCreate.parse({ display_name: 'Leo', birth_year: 2016, birth_month: 1, region: 'CA' })).toMatchObject({ region: 'CA', color: 'amber' });
    // Language and time zone default on the server (the parent's, the family's): optional here.
    expect(childCreate.safeParse(maya).success).toBe(true);
  });

  it('AC2: refuses an empty or 61-character name, a birth day, a jurisdiction that is not ISO, and an unknown zone', () => {
    const bad = (x: Record<string, unknown>) => childCreate.safeParse({ ...maya, ...x }).success;
    expect(bad({ display_name: '' })).toBe(false);
    expect(bad({ display_name: '   ' })).toBe(false);
    expect(bad({ display_name: 'x'.repeat(61) })).toBe(false);
    expect(bad({ display_name: 'x'.repeat(60) })).toBe(true);
    expect(bad({ birth_day: 12 })).toBe(false);
    for (const j of ['quebec', 'ca-qc', 'CAN', 'CA_QC', 'CA-QUEB', '']) expect(bad({ jurisdiction: j }), j).toBe(false);
    for (const j of ['CA', 'CA-QC', 'US-CA', 'FR', 'GB', 'DE']) expect(bad({ jurisdiction: j }), j).toBe(true);
    for (const tz of ['Mars/Olympus', 'America/Nowhere', '../etc/passwd', 'x'.repeat(65)]) expect(bad({ timezone: tz }), tz).toBe(false);
    expect(bad({ language: 'de-DE' })).toBe(false);
    // Neither where they live nor the legacy region: refused.
    const { jurisdiction: _j, ...none } = maya;
    expect(childCreate.safeParse(none).success).toBe(false);
  });

  it('a time zone is checked against the runtime, not only its form', () => {
    expect(isKnownTimezone('Europe/Paris')).toBe(true);
    expect(isKnownTimezone('UTC')).toBe(true);
    expect(isKnownTimezone('Europe/Atlantis')).toBe(false);
  });

  it('childUpdate takes the same fields, all optional and none defaulted', () => {
    expect(childUpdate.parse({})).toEqual({});
    expect(childUpdate.parse({ timezone: 'Europe/Paris' })).toEqual({ timezone: 'Europe/Paris' });
    expect(childUpdate.safeParse({ timezone: 'Nope/Nope' }).success).toBe(false);
  });
});

describe('OK-140 AC5: privacy by default (NFR-18 (e))', () => {
  it('a new parent is emailed only for requests and alerts, and has web push off', () => {
    expect(Object.entries(FAMILY_EMAIL_PREFERENCE_DEFAULTS).filter(([, on]) => on).map(([k]) => k)).toEqual(['new_request', 'needs_attention']);
    expect(FAMILY_PREFERENCE_DEFAULTS.web_push).toBe(false);
    expect(familyPreferencesSchema.parse(FAMILY_PREFERENCE_DEFAULTS)).toEqual(FAMILY_PREFERENCE_DEFAULTS);
  });

  it('"who looked" has no setting: no field in the child, family or preferences shapes can turn it off', () => {
    for (const [name, schema] of Object.entries({ childCreate, childUpdate, familyPreferencesSchema })) {
      const keys = propertyNames(toJsonSchema(schema)).map((p) => p.name);
      expect(keys.length, name).toBeGreaterThan(0);
      expect(keys.filter((k) => WHO_LOOKED_SETTING.test(k)), name).toEqual([]);
    }
    expect(familyPreferencesSchema.safeParse({ ...FAMILY_PREFERENCE_DEFAULTS, who_looked: false }).success).toBe(false);
    expect(childUpdate.safeParse({ who_looked: false }).success).toBe(false);
    expect(WHO_LOOKED_SETTING.test('who_looked')).toBe(true);
  });
});

describe('OK-144a wire shapes', () => {
  it('removal needs the typed name', () => {
    expect(childRemove.safeParse({}).success).toBe(false);
    expect(childRemove.safeParse({ confirm_name: '' }).success).toBe(false);
    expect(childRemove.parse({ confirm_name: 'Maya' })).toEqual({ confirm_name: 'Maya' });
  });

  it('lifecycle-ack.v1 names the signed state the device verified', () => {
    expect(lifecycleAckV1.parse({ schema: 'lifecycle-ack.v1', state: 'ended', revision: 12 })).toEqual({ schema: 'lifecycle-ack.v1', state: 'ended', revision: 12 });
    expect(lifecycleAckV1.safeParse({ schema: 'lifecycle-ack.v1', state: 'paused' }).success).toBe(false);
    expect(lifecycleAckV1.safeParse({ schema: 'lifecycle-ack.v2', state: 'ended' }).success).toBe(false);
    expect(lifecycleAckV1.safeParse({ schema: 'lifecycle-ack.v1', state: 'ended', extra: 1 }).success).toBe(false);
  });
});
