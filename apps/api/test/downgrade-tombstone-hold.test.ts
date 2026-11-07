import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PENDING_CHANGE_REASONS, RULES_NOTICE_TOMBSTONE_KEY, DOWNGRADE_TOMBSTONE_KEY, rulesNotice } from '@openkin/contracts';
import { lang } from '../src/i18n';
import { withScope } from '../src/db/tenant-scope';
import { childForTier, tierAt } from '../src/modules/visibility';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * Batch 2b gate, lane 1: CCc-2 (Critical). A hold has a reason: `parent_edit` (OK-142a, a parent's
 * edit that would make a teen's settings less private: the parent may withdraw it) or
 * `tombstone` (OK-110b, a removed teen's computer bound again within 90 days: it guards against
 * the parent, who can't withdraw it). `DELETE …/pending-change` on a tombstone hold is 409
 * `hold_not_cancellable`, and the child stays in the category tier. What the device and the
 * parents read is true for each reason (EN and FR).
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
const FP = (c: string) => c.repeat(64);
let env: TestEnv;
let fam: FamilyFixture;
let cy: Client;
let unaLaptop: EnrolledDevice;

const TESS = () => fam.children[0]!.id;
const UNA = () => fam.children[1]!.id;
const ZED = () => fam.children[2]!.id;
const open = async (childId: string) => (await env.sys.query(`SELECT * FROM pending_profile_changes WHERE child_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL`, [childId])).rows;
const tierNow = (childId: string) => withScope(fam.orgId, async () => tierAt(await childForTier(env.deps.pool, childId), env.clock.now()));
async function signedRules(d: EnrolledDevice) {
  const r = await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' });
  expect(r.statusCode, r.body).toBe(200);
  return JSON.parse(Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8'));
}

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  fam = await makeFamily(env.deps, {
    name: 'The Gamma family',
    parents: ['Cy'],
    consent: 'verified',
    children: [
      { name: 'Tess', birthYear: 2010, birthMonth: 2 },
      { name: 'Una', birthYear: 2016, birthMonth: 8 },
      { name: 'Zed', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
    ],
  });
  cy = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
  await connectChildDevice(env, fam, TESS(), { name: 'Tess laptop', fingerprint: FP('c') });
  // Removing a child needs a fresh sign-in (CR2c-2): this one is.
  expect((await cy.req('DELETE', `/v1/family/children/${TESS()}`, { confirm_name: 'Tess' })).status).toBe(204);
  env.clock.advance(10 * DAY);
  cy = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
  unaLaptop = await connectChildDevice(env, fam, UNA(), { name: 'Tess laptop', fingerprint: FP('c') });
});
afterAll(() => env.close());

describe('CCc-2 a hold records its reason', () => {
  it('the reasons are parent_edit and tombstone; the tombstone hold is stored and shown with its reason', async () => {
    expect(PENDING_CHANGE_REASONS).toEqual(['parent_edit', 'tombstone']);
    const rows = await open(UNA());
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toBe('tombstone');
    expect((await cy.get(`/v1/family/children/${UNA()}`)).body.pending_change).toMatchObject({ reason: 'tombstone', effective_at: null });
  });

  it('a parent’s downgrading edit is a parent_edit hold', async () => {
    const r = await cy.req('PATCH', `/v1/family/children/${ZED()}`, { birth_year: 2014 });
    expect(r.status).toBe(202);
    expect(r.body.pending_change.reason).toBe('parent_edit');
    expect((await open(ZED()))[0].reason).toBe('parent_edit');
  });
});

describe('CCc-2 the parent can’t cancel the hold that guards against them', () => {
  it('DELETE …/pending-change on a tombstone hold → 409 hold_not_cancellable; the hold stays and the child stays category tier', async () => {
    const r = await cy.req('DELETE', `/v1/family/children/${UNA()}/pending-change`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('hold_not_cancellable');
    expect(r.body.error.details).toEqual({ message_key: 'error.hold_not_cancellable' });
    expect(await open(UNA())).toHaveLength(1);
    expect(await tierNow(UNA())).toBe('category');
    // No withdrawal notice reaches the device.
    expect((await signedRules(unaLaptop)).notice.kind).toBe('downgrade');
  });

  it('a downgrading edit of a tombstone-held child replaces the values but keeps the reason (still not cancellable)', async () => {
    const r = await cy.req('PATCH', `/v1/family/children/${UNA()}`, { birth_year: 2017 });
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body.pending_change.reason).toBe('tombstone');
    expect((await cy.req('DELETE', `/v1/family/children/${UNA()}/pending-change`)).status).toBe(409);
    expect(await tierNow(UNA())).toBe('category');
  });

  it('a parent_edit hold is still withdrawn: 204 and the downgrade_cancelled notice', async () => {
    const zedLaptop = await connectChildDevice(env, fam, ZED(), { name: 'Zed laptop', fingerprint: FP('e') });
    expect((await cy.req('DELETE', `/v1/family/children/${ZED()}/pending-change`)).status).toBe(204);
    expect((await signedRules(zedLaptop)).notice.kind).toBe('downgrade_cancelled');
  });
});

describe('CCc-2 the words are true for each reason', () => {
  it('the device’s notice of a tombstone hold names no parent edit; EN and FR; the contract takes the key', async () => {
    const doc = await signedRules(unaLaptop);
    expect(doc.notice).toMatchObject({ kind: 'downgrade', message_key: RULES_NOTICE_TOMBSTONE_KEY });
    expect(RULES_NOTICE_TOMBSTONE_KEY).toBe('notice.downgrade_tombstone');
    expect(rulesNotice.safeParse(doc.notice).success).toBe(true);
    for (const l of ['en-CA', 'fr-CA'] as const) {
      const words = lang(l).t(RULES_NOTICE_TOMBSTONE_KEY);
      expect(words).not.toBe(RULES_NOTICE_TOMBSTONE_KEY);
      expect(words.toLowerCase()).not.toMatch(/parent changed|un parent a changé/);
    }
    expect(lang('en-CA').t(RULES_NOTICE_TOMBSTONE_KEY)).toBe(
      'This computer was recently used for an older child, so your settings stay more private for now. 7 days after you see this, your parents will see what they usually see at your age.',
    );
  });

  it('the parents’ sentence for a tombstone hold says it can’t be cancelled and isn’t their edit (EN, FR)', () => {
    expect(DOWNGRADE_TOMBSTONE_KEY).toBe('family.downgrade.tombstone');
    expect(lang('en-CA').t(DOWNGRADE_TOMBSTONE_KEY, { name: 'Una' })).toBe(
      'This computer was recently used for an older child, so Una’s settings stay more private for now. They change 7 days after Una’s device shows this. This can’t be cancelled.',
    );
    expect(lang('fr-CA').t(DOWNGRADE_TOMBSTONE_KEY, { name: 'Una' })).not.toBe(DOWNGRADE_TOMBSTONE_KEY);
    expect(lang('fr-CA').t('error.hold_not_cancellable')).not.toBe('error.hold_not_cancellable');
  });
});

describe('CCc-2 a tombstone hold withdrawn by an applied edit tells the device nothing false', () => {
  it('an edit that keeps the child a teen applies, supersedes the hold, and no downgrade_cancelled notice is signed', async () => {
    const r = await cy.req('PATCH', `/v1/family/children/${UNA()}`, { birth_year: 2010 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await open(UNA())).toHaveLength(0);
    expect(await tierNow(UNA())).toBe('category');
    expect((await signedRules(unaLaptop)).notice ?? null).toBeNull();
  });
});
