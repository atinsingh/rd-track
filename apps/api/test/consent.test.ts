import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routeTable } from '../src/app';
import { metrics } from '../src/lib/metrics';
import { assertConsentMethodAllowed, recordConsent, setConsentStatus } from '../src/modules/consent';
import { withScope } from '../src/db/tenant-scope';
import { withTx } from '../src/db/pool';
import { lang } from '../src/i18n';
import { enrollDevice, makeFamily, type FamilyFixture } from './fixtures';
import { Client, login, testEnv, type TestEnv } from './helpers';

/**
 * OK-108: the consent gate (FR-79, NFR-17). No device connects and no data leaves a child's
 * device until a parent's consent record is `verified`. Every route marked [VPC] refuses a
 * family without one: 403 `consent_required`, nothing stored.
 */

let env: TestEnv;
afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
});

const heartbeat = {
  agent_version: '0.2.0',
  client_time: '2026-10-26T13:00:00Z',
  permissions: { input_monitoring: 'granted', screen_recording: 'granted', accessibility: 'granted' },
  outbox_depth: 0,
  applied_policy_revision: null,
};

const family = (consent: 'verified' | 'pending' | 'rejected' | 'revoked' | null) =>
  makeFamily(env.deps, { name: 'The Morenos', parents: ['Ana'], consent, children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' }] });

async function parentOf(f: FamilyFixture): Promise<Client> {
  return login(env.app, f.parents[0]!.email, f.parents[0]!.password);
}

/** A pending link request opened by a computer (public), for the approval route. */
async function openLink(): Promise<string> {
  const r = await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: 'Maya’s laptop', os: 'macos' } });
  return JSON.parse(r.body).request_id;
}

/** Calls one [VPC] route the way its caller would; the gate runs before any body is read. */
async function callVpc(route: { method: string; url: string; auth: string | undefined }, f: FamilyFixture, credential: string, parent: Client) {
  if (route.auth === 'user') {
    const url = route.url.replace(':id', await openLink());
    return parent.req(route.method as 'POST', url, { child_id: f.children[0]!.id });
  }
  const url = route.url.replace(':name', 'gambling');
  const res = await env.app.inject({
    method: route.method as 'GET' | 'POST',
    url,
    headers: { authorization: `Device ${credential}` },
    payload: route.method === 'GET' ? undefined : url === '/v1/device/heartbeat' ? heartbeat : {},
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

// HEAD routes are Fastify's automatic twins of GET routes (same hooks, no body).
const vpcRoutes = () => routeTable(env.app).filter((r) => r.vpc && r.method !== 'HEAD');

async function storedFor(f: FamilyFixture): Promise<number> {
  const tables = ['screen_time_days', 'usage_category_days', 'usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts', 'policy_receipts'];
  let n = 0;
  for (const t of tables) n += (await env.sys.query(`SELECT count(*)::int AS n FROM ${t} WHERE organization_id = $1`, [f.orgId])).rows[0].n;
  // A heartbeat that got through would have moved last_seen_at and recorded an agent version.
  n += (await env.sys.query(`SELECT count(*)::int AS n FROM devices WHERE organization_id = $1 AND agent_version = '0.2.0' AND last_seen_at > '2026-10-26T13:00:00Z'`, [f.orgId])).rows[0].n;
  n += (await env.sys.query(`SELECT count(*)::int AS n FROM device_link_requests WHERE approved_by = ANY($1)`, [f.parents.map((p) => p.id)])).rows[0].n;
  return n;
}

describe('OK-108 the [VPC] routes', () => {
  it('are every device route a family reaches, and link approval', () => {
    const marked = vpcRoutes().map((r) => `${r.method} ${r.url}`);
    const deviceRoutes = routeTable(env.app)
      .filter((r) => r.method !== 'HEAD' && r.url.startsWith('/v1/device/') && (r.audience === 'family' || r.audience === 'shared'))
      .map((r) => `${r.method} ${r.url}`);
    expect(deviceRoutes.length).toBeGreaterThan(1);
    for (const r of deviceRoutes) expect(marked, `${r} must be marked vpc`).toContain(r);
    expect(marked).toContain('POST /v1/devices/link-requests/:id/approve');
    expect(marked).toContain('POST /v1/device/heartbeat');
    expect(marked).toContain('GET /v1/device/family-rules');
  });
});

describe('OK-108 AC1/AC3 without verified consent', () => {
  for (const consent of [null, 'pending', 'rejected', 'revoked'] as const) {
    it(`refuses every [VPC] route with 403 consent_required and stores nothing (consent: ${consent ?? 'none'})`, async () => {
      const f = await family(consent);
      const d = await enrollDevice(env.deps, f.children[0]!);
      const parent = await parentOf(f);
      const before = metrics.get('consent_gate_refusals_total');
      const routes = vpcRoutes();
      for (const r of routes) {
        const res = await callVpc(r, f, d.credential, parent);
        expect(res.status, `${r.method} ${r.url} ${JSON.stringify(res.body)}`).toBe(403);
        expect(res.body.error.code, `${r.method} ${r.url}`).toBe('consent_required');
      }
      expect(metrics.get('consent_gate_refusals_total') - before).toBe(routes.length);
      expect(await storedFor(f)).toBe(0);
    });
  }
});

describe('OK-108 AC2 with verified consent', () => {
  it('lets the same calls through', async () => {
    const f = await family('verified');
    const d = await enrollDevice(env.deps, f.children[0]!);
    const parent = await parentOf(f);
    const hb = await env.app.inject({ method: 'POST', url: '/v1/device/heartbeat', headers: { authorization: `Device ${d.credential}` }, payload: heartbeat });
    expect(hb.statusCode, hb.body).toBe(200);
    const rules = await env.app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: { authorization: `Device ${d.credential}` } });
    expect(rules.statusCode, rules.body).toBe(200);
    const approve = await parent.post(`/v1/devices/link-requests/${await openLink()}/approve`, { child_id: f.children[0]!.id });
    expect(approve.status, JSON.stringify(approve.body)).toBe(200);
  });

  it('leaves business organizations alone (they have no consent records)', async () => {
    // The gate is for family organizations only; a workforce device's heartbeat is untouched.
    const { makeOrg, enrollDevice: enrollBiz, deviceReq } = await import('./helpers');
    const biz = await makeOrg(env, 'gatebiz');
    const dev = await enrollBiz(env, biz, 'emp');
    expect((await deviceReq(env, dev, 'POST', '/v1/device/heartbeat', heartbeat)).status).toBe(200);
  });
});

describe('OK-108 AC4 GET /v1/family', () => {
  it('returns the consent status and the methods of the family’s jurisdictions', async () => {
    const f = await family('pending');
    const parent = await parentOf(f);
    const r = await parent.get('/v1/family');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.consent).toEqual({ status: 'pending', methods: ['stripe_card', 'signed_form'] });
    expect(r.body.name).toBe('The Morenos');
    expect(r.body.parents).toEqual([{ name: 'Ana' }]);
    expect(r.body.children.map((c: { display_name: string }) => c.display_name)).toEqual(['Maya']);
  });

  it('says none when the family has no consent record', async () => {
    const parent = await parentOf(await family(null));
    expect((await parent.get('/v1/family')).body.consent).toEqual({ status: 'none', methods: ['stripe_card', 'signed_form'] });
  });
});

describe('OK-108 AC5 the seeded method', () => {
  it('is refused by code in production unless counsel’s flag is on; allowed in dev and staging', () => {
    expect(() => assertConsentMethodAllowed('seeded', { env: 'production', seededConsentAllowed: false })).toThrow(/seeded/);
    expect(() => assertConsentMethodAllowed('seeded', { env: 'production', seededConsentAllowed: true })).not.toThrow();
    expect(() => assertConsentMethodAllowed('seeded', { env: 'development', seededConsentAllowed: false })).not.toThrow();
    expect(() => assertConsentMethodAllowed('seeded', { env: 'test', seededConsentAllowed: false })).not.toThrow();
    expect(() => assertConsentMethodAllowed('stripe_card', { env: 'production', seededConsentAllowed: false })).not.toThrow();
  });

  it('recordConsent refuses a seeded record in production and stores nothing', async () => {
    const f = await family(null);
    const prod = { ...env.deps, config: { ...env.deps.config, env: 'production' as const, seededConsentAllowed: false } };
    await expect(
      withScope(f.orgId, () => withTx(env.deps.pool, (tx) => recordConsent(prod, tx, { organizationId: f.orgId, parentId: f.parents[0]!.id, method: 'seeded', status: 'verified', actor: { kind: 'system' } }))),
    ).rejects.toThrow(/seeded/);
    expect((await env.sys.query('SELECT count(*)::int AS n FROM consent_records WHERE organization_id = $1', [f.orgId])).rows[0].n).toBe(0);
  });
});

describe('OK-108 AC6 audit', () => {
  it('records consent.recorded and consent.status_changed with actor, method and status only', async () => {
    const f = await family(null);
    const id = await withScope(f.orgId, () =>
      withTx(env.deps.pool, (tx) => recordConsent(env.deps, tx, { organizationId: f.orgId, parentId: f.parents[0]!.id, method: 'seeded', status: 'pending', actor: { kind: 'system' } })),
    );
    await withScope(f.orgId, () => withTx(env.deps.pool, (tx) => setConsentStatus(env.deps, tx, { organizationId: f.orgId, id, status: 'verified', actor: { kind: 'system' } })));
    const rows = (
      await env.sys.query(`SELECT action, actor_type, metadata FROM audit_logs WHERE organization_id = $1 AND action LIKE 'consent.%' ORDER BY id`, [f.orgId])
    ).rows;
    expect(rows).toEqual([
      { action: 'consent.recorded', actor_type: 'system', metadata: { method: 'seeded', status: 'pending' } },
      { action: 'consent.status_changed', actor_type: 'system', metadata: { method: 'seeded', status: 'verified' } },
    ]);
    // And now the gate opens.
    const d = await enrollDevice(env.deps, f.children[0]!);
    const hb = await env.app.inject({ method: 'POST', url: '/v1/device/heartbeat', headers: { authorization: `Device ${d.credential}` }, payload: heartbeat });
    expect(hb.statusCode).toBe(200);
  });
});

describe('OK-108 AC7 the refusal', () => {
  it('carries consent_required and a catalogue key, in EN and FR', async () => {
    const f = await family(null);
    const d = await enrollDevice(env.deps, f.children[0]!);
    const r = await env.app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: { authorization: `Device ${d.credential}`, 'accept-language': 'fr-CA' } });
    const body = JSON.parse(r.body);
    expect(body.error).toMatchObject({ code: 'consent_required', details: { message_key: 'error.consent_required' } });
    expect(lang('en-CA').t('error.consent_required')).toBe('We couldn’t confirm you’re the parent. No device can connect until we do.');
    expect(lang('fr-CA').t('error.consent_required')).not.toBe(lang('en-CA').t('error.consent_required'));
    expect(body.error.message).toBe(lang('fr-CA').t('error.consent_required'));
  });
});
