import { describe, expect, it } from 'vitest';
import { VIEW_SURFACES, VIEW_BUCKET_MS, whoLookedList } from '../src/index';
// The shared fixture rd-agent-core's serde types also read (`GET /v1/device/views`, OK-132 AC4).
import views from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/who-looked.v1.json';

const paths = (issues: { path: PropertyKey[]; keys?: string[] }[]) =>
  issues.flatMap((i) => [i.path.join('.'), ...(i.keys ?? []).map((k) => [...i.path, k].join('.'))]);

/** OK-132 (FR-47, NFR-9): who looked at a child's day, activity and alerts, and profile changes. */
describe('OK-132 who looked', () => {
  it('logs the day, the activity and the alerts (location joins with R2), one row per 10 minutes', () => {
    expect([...VIEW_SURFACES]).toEqual(['day', 'activity', 'alerts', 'location']);
    expect(VIEW_BUCKET_MS).toBe(10 * 60_000);
  });

  it('accepts every valid list of the shared fixture', () => {
    for (const v of views.valid) {
      const r = whoLookedList.safeParse(v.body);
      expect(r.success, `${v.name}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
    }
  });

  it('refuses every invalid list, at the path the fixture names', () => {
    for (const v of views.invalid) {
      const r = whoLookedList.safeParse(v.body);
      expect(r.success, v.name).toBe(false);
      expect(paths(r.error!.issues), v.name).toContain(v.path);
    }
  });
});
