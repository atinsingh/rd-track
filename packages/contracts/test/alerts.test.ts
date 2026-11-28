import { describe, expect, it } from 'vitest';
import {
  ALERT_CATEGORY_KEYS,
  ALERT_DATA,
  ALERT_KINDS,
  alertCategoryDTO,
  alertDTO,
  alertList,
  familyAlertsQuery,
  type AlertCategoryDTO,
} from '../src/index';
// The shared fixture rd-agent-core's serde types also read (the device's alerts read, OK-139).
import list from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/alert-list.v1.json';

const paths = (issues: { path: PropertyKey[]; keys?: string[] }[]) =>
  issues.flatMap((i) => [i.path.join('.'), ...(i.keys ?? []).map((k) => [...i.path, k].join('.'))]);

/**
 * OK-133 AC1 (FR-37, FR-5, FR-38, FR-81, FR-82; ADR-0006; architecture §4.3, §5.5): every alert
 * kind R1 clients produce has a zod `data` schema per tier, and the category-tier ones never
 * hold an app, a domain, a browser or minutes.
 */
describe('OK-133 AC1 alert kinds and their data schemas, per tier', () => {
  it('lists the kinds R1 clients produce', () => {
    expect([...ALERT_KINDS].sort()).toEqual(
      ['request_outcome', 'limit_reached', 'device_silent', 'device_back', 'extension_off', 'unsupported_browser', 'admin_account', 'clock_changed', 'age_notice', 'device_reenrolled', 'removal_attempt'].sort(),
    );
    for (const k of ALERT_KINDS) {
      expect(ALERT_DATA[k].detail, k).toBeDefined();
      expect(ALERT_DATA[k].category, k).toBeDefined();
    }
  });

  it('category-tier limit_reached is {rule_kind, category}: an app, minutes or a domain are refused', () => {
    const s = ALERT_DATA.limit_reached.category;
    expect(s.safeParse({ rule_kind: 'app_limit', category: 'games' }).success).toBe(true);
    expect(s.safeParse({ rule_kind: 'daily_budget' }).success).toBe(true);
    for (const extra of [{ app: 'com.mojang.minecraft' }, { minutes: 90 }, { domain: 'roblox.com' }]) {
      expect(s.safeParse({ rule_kind: 'app_limit', category: 'games', ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
    // An app limit names its category; a category-tier app limit without one is refused.
    expect(s.safeParse({ rule_kind: 'app_limit' }).success).toBe(false);
  });

  it('detail-tier limit_reached is {rule_kind, app, minutes} (and the category, for the teen switch)', () => {
    const s = ALERT_DATA.limit_reached.detail;
    expect(s.safeParse({ rule_kind: 'app_limit', app: 'com.mojang.minecraft', minutes: 90, category: 'games' }).success).toBe(true);
    expect(s.safeParse({ rule_kind: 'daily_budget', minutes: 120 }).success).toBe(true);
    expect(s.safeParse({ rule_kind: 'app_limit', minutes: 90 }).success, 'an app limit names its app').toBe(false);
  });

  it('category-tier unsupported_browser is {} ("an unsupported browser")', () => {
    expect(ALERT_DATA.unsupported_browser.category.safeParse({}).success).toBe(true);
    expect(ALERT_DATA.unsupported_browser.category.safeParse({ browser: 'firefox' }).success).toBe(false);
    expect(ALERT_DATA.unsupported_browser.detail.safeParse({ browser: 'org.mozilla.firefox' }).success).toBe(true);
  });

  it('extension_off names the browser for the detail tier only', () => {
    expect(ALERT_DATA.extension_off.detail.safeParse({ browser: 'chrome', state: 'missing' }).success).toBe(true);
    expect(ALERT_DATA.extension_off.category.safeParse({}).success).toBe(true);
    expect(ALERT_DATA.extension_off.category.safeParse({ browser: 'chrome' }).success).toBe(false);
  });

  it('request_outcome holds the reference, the decision and (detail) the minutes: never a note or a target (CCb-4)', () => {
    const id = '0d4f7e2a-6f3c-4c1e-9a3b-6b9f0e1d2c3a';
    expect(ALERT_DATA.request_outcome.detail.safeParse({ request_id: id, request_kind: 'more_time', decision: 'approve', minutes: 15 }).success).toBe(true);
    expect(ALERT_DATA.request_outcome.detail.safeParse({ request_id: id, request_kind: 'more_time', decision: 'expired' }).success).toBe(true);
    for (const extra of [{ note: 'please' }, { target: 'roblox.com' }]) {
      expect(ALERT_DATA.request_outcome.detail.safeParse({ request_id: id, request_kind: 'unblock_site', decision: 'not_now', ...extra }).success).toBe(false);
    }
    expect(ALERT_DATA.request_outcome.category.safeParse({ request_id: id, request_kind: 'more_time', decision: 'approve', minutes: 15 }).success).toBe(false);
  });

  it('no category-tier schema of any kind accepts app, domain, browser or minutes', () => {
    for (const k of ALERT_KINDS) {
      for (const key of ['app', 'domain', 'browser', 'minutes']) {
        expect(ALERT_CATEGORY_KEYS[k], `${k}.${key}`).not.toContain(key);
      }
    }
  });
});

describe('OK-133 the alerts read (GET /v1/family/alerts; the device read is OK-139)', () => {
  it('accepts every valid list of the shared fixture', () => {
    for (const v of list.valid) {
      const r = alertList.safeParse(v.body);
      expect(r.success, `${v.name}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
    }
  });

  it('refuses every invalid list, at the path the fixture names', () => {
    for (const v of list.invalid) {
      const r = alertList.safeParse(v.body);
      expect(r.success, v.name).toBe(false);
      expect(paths(r.error!.issues), v.name).toContain(v.path);
    }
  });

  it('a category-tier item is strict: an app, a domain, a browser or minutes are refused', () => {
    const base: AlertCategoryDTO = {
      tier: 'category',
      id: '0d4f7e2a-6f3c-4c1e-9a3b-6b9f0e1d2c3a',
      kind: 'limit_reached',
      child_id: '6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b',
      created_at: '2026-11-02T19:30:00.000Z',
      rule_kind: 'app_limit',
      category: 'games',
    };
    expect(alertCategoryDTO.safeParse(base).success).toBe(true);
    for (const extra of [{ app: 'com.mojang.minecraft' }, { domain: 'roblox.com' }, { browser: 'chrome' }, { minutes: 90 }]) {
      expect(alertDTO.safeParse({ ...base, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it('the query takes a child and a cursor, nothing else', () => {
    expect(familyAlertsQuery.safeParse({}).success).toBe(true);
    expect(familyAlertsQuery.safeParse({ child: '6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b', before: '0d4f7e2a-6f3c-4c1e-9a3b-6b9f0e1d2c3a' }).success).toBe(true);
    expect(familyAlertsQuery.safeParse({ child: 'maya' }).success).toBe(false);
    expect(familyAlertsQuery.safeParse({ limit: '500' }).success).toBe(false);
  });
});
