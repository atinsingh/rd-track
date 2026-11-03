import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEVICE_ATTESTATION_STATEMENT_VERSION } from '@openkin/contracts';
import { makeFamily, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-109a (FR-18, FR-78, FR-79, NFR-9; architecture §5.2, §5.3, §6.2): the device link API with
 * the parent's attestation and a 5-minute code. The page is OK-109b; the agent side OK-157.
 */
let env: TestEnv;
let fam: FamilyFixture;
let other: FamilyFixture;
let ana: Client;
let bea: Client;
const FP = 'a'.repeat(64);

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, { name: 'The Moreno family', parents: ['Ana', 'Rui'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }, { name: 'Leo', birthYear: 2016, birthMonth: 1 }] });
  other = await makeFamily(env.deps, { name: 'The Other family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2013, birthMonth: 2 }] });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  bea = await login(env.app, other.parents[0]!.email, other.parents[0]!.password);
});
afterAll(() => env.close());

interface Opened {
  request_id: string;
  user_code: string;
  poll_secret: string;
  approve_url: string;
  expires_at: string;
  nonce: string;
}

let host = 10;
async function open(body: Record<string, unknown> = {}): Promise<Opened> {
  // A different address each time (same /24 as the parent's): the route allows 10 per minute per address.
  const res = await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', remoteAddress: `127.0.0.${host++}`, payload: { device_name: 'Maya’s laptop', os: 'macos', install_fingerprint: FP, ...body } });
  expect(res.statusCode, res.body).toBe(201);
  const b = JSON.parse(res.body);
  return { ...b, nonce: new URL(b.approve_url).searchParams.get('n') ?? '' };
}
const attest = { confirmed: true, statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION };
const approve = (c: Client, o: Opened, body: Record<string, unknown> = {}) =>
  c.post(`/v1/devices/link-requests/${o.request_id}/approve`, { child_id: fam.children[0]!.id, nonce: o.nonce, attestation: attest, ...body });
const token = async (o: Opened) => {
  const r = await env.app.inject({ method: 'POST', url: `/v1/devices/link-requests/${o.request_id}/token`, payload: { poll_secret: o.poll_secret } });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const rows = async (sql: string, args: unknown[] = []) => (await env.sys.query(sql, args)).rows;

describe('OK-109a AC1 the agent opens a request', () => {
  it('stores a hashed secret, the fingerprint HMAC and the network prefix, with a 5-minute TTL; returns a signed nonce in approve_url', async () => {
    const o = await open();
    expect(o.user_code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(new Date(o.expires_at).getTime() - env.clock.t).toBe(5 * 60_000);
    const url = new URL(o.approve_url);
    expect(url.pathname).toBe('/connect');
    expect(url.searchParams.get('request')).toBe(o.request_id);
    expect(o.nonce).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    const [r] = await rows('SELECT secret_hash, install_fingerprint_hmac, network_prefix, expires_at FROM device_link_requests WHERE id = $1', [o.request_id]);
    expect(r.secret_hash).not.toBe(o.poll_secret);
    expect(r.install_fingerprint_hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(r.install_fingerprint_hmac).not.toBe(FP);
    expect(r.network_prefix).toBe('127.0.0.0/24');
  });

  it('refuses a malformed fingerprint', async () => {
    const res = await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: 'x', os: 'macos', install_fingerprint: 'not-hex' } });
    expect(res.statusCode).toBe(400);
  });
});

describe('OK-109a AC2 the parent views the request with the nonce', () => {
  it('returns the code, the device, her children, the network match and the statement version', async () => {
    const o = await open();
    const v = await ana.get(`/v1/devices/link-requests/${o.request_id}?n=${o.nonce}`);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body).toMatchObject({ request_id: o.request_id, user_code: o.user_code, device_name: 'Maya’s laptop', os: 'macos', status: 'pending', network_matches: true, statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION });
    expect(v.body.children.map((c: { display_name: string }) => c.display_name).sort()).toEqual(['Leo', 'Maya']);
    expect(Object.keys(v.body.children[0]).sort()).toEqual(['display_name', 'id']);
  });

  it('a different network is reported, not refused', async () => {
    const res = await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', remoteAddress: '203.0.113.9', payload: { device_name: 'Far laptop', os: 'windows', install_fingerprint: FP } });
    const b = JSON.parse(res.body);
    const n = new URL(b.approve_url).searchParams.get('n');
    expect((await ana.get(`/v1/devices/link-requests/${b.request_id}?n=${n}`)).body.network_matches).toBe(false);
  });

  it('CR2b-9: on a different network the approval needs the parent’s “it is in front of me”: 422 presence_required without it', async () => {
    const res = await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', remoteAddress: '203.0.113.10', payload: { device_name: 'Far laptop', os: 'windows', install_fingerprint: FP } });
    const b = JSON.parse(res.body);
    const o = { ...b, nonce: new URL(b.approve_url).searchParams.get('n') ?? '' } as Opened;
    const refused = await approve(ana, o);
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('presence_required');
    expect(await rows('SELECT status FROM device_link_requests WHERE id = $1', [o.request_id])).toEqual([{ status: 'pending' }]);
    expect((await approve(ana, o, { nearby: true })).status).toBe(200);
  });

  it('a wrong or missing nonce, or another family once it is approved, is 404', async () => {
    const o = await open();
    expect((await ana.get(`/v1/devices/link-requests/${o.request_id}`)).status).toBe(404);
    expect((await ana.get(`/v1/devices/link-requests/${o.request_id}?n=${'x'.repeat(43)}`)).status).toBe(404);
    expect((await ana.post(`/v1/devices/link-requests/${o.request_id}/deny`, { nonce: 'x'.repeat(43) })).status).toBe(404);
    expect((await approve(ana, o, { nonce: 'x'.repeat(43) })).status).toBe(404);
    expect((await approve(ana, o)).status).toBe(200);
    expect((await bea.get(`/v1/devices/link-requests/${o.request_id}?n=${o.nonce}`)).status).toBe(404);
    expect((await bea.post(`/v1/devices/link-requests/${o.request_id}/deny`, { nonce: o.nonce })).status).toBe(404);
  });
});

describe('OK-109a AC3 approval with the attestation', () => {
  it('stores the attestation, audits, and tells the other parent without naming the child', async () => {
    const o = await open();
    const res = await approve(ana, o);
    expect(res).toEqual({ status: 200, body: { status: 'approved' } });
    const att = await rows('SELECT * FROM device_attestations WHERE device_link_request_id = $1', [o.request_id]);
    expect(att).toHaveLength(1);
    expect(att[0]).toMatchObject({ organization_id: fam.orgId, child_id: fam.children[0]!.id, parent_id: fam.parents[0]!.id, statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION, device_id: null });
    expect(new Date(att[0].attested_at).getTime()).toBe(env.clock.t);
    const audit = await rows(`SELECT actor_id, target_user_id, metadata FROM audit_logs WHERE action = 'device.link_approved' AND organization_id = $1 ORDER BY created_at DESC LIMIT 1`, [fam.orgId]);
    expect(audit[0]).toMatchObject({ actor_id: fam.parents[0]!.id, target_user_id: fam.children[0]!.id });
    const notes = await rows(`SELECT user_id, email_template, ref_type, ref_id, title, body FROM notifications WHERE organization_id = $1 AND ref_id = $2`, [fam.orgId, o.request_id]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ user_id: fam.parents[1]!.id, email_template: 'account_security', ref_type: 'device_link_request' });
    for (const leak of ['Maya', 'Moreno', 'laptop']) expect(JSON.stringify(notes[0])).not.toContain(leak);
  });
});

describe('OK-109a AC4 no attestation, no approval', () => {
  it.each([[{ attestation: undefined }], [{ attestation: { confirmed: false, statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION } }], [{ attestation: { confirmed: true, statement_version: 'v0-old' } }]])(
    '422 attestation_required and nothing stored (%j)',
    async (body) => {
      const o = await open();
      const res = await approve(ana, o, body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('attestation_required');
      expect(await rows('SELECT 1 FROM device_attestations WHERE device_link_request_id = $1', [o.request_id])).toHaveLength(0);
      expect((await token(o)).body).toEqual({ status: 'pending' });
    },
  );
});

describe('OK-109a AC5 consent first', () => {
  it('403 consent_required with the catalogue key, nothing stored', async () => {
    const nc = await makeFamily(env.deps, { parents: ['Nia'], consent: 'pending', children: [{ name: 'Ny', birthYear: 2015, birthMonth: 3 }] });
    const nia = await login(env.app, nc.parents[0]!.email, nc.parents[0]!.password);
    const o = await open();
    const res = await nia.post(`/v1/devices/link-requests/${o.request_id}/approve`, { child_id: nc.children[0]!.id, nonce: o.nonce, attestation: attest });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'consent_required', details: { message_key: 'error.consent_required' } });
    expect(await rows('SELECT 1 FROM device_attestations WHERE device_link_request_id = $1', [o.request_id])).toHaveLength(0);
  });
});

describe('OK-109a AC6 the code lasts 5 minutes (frozen clock)', () => {
  it('4 min 59 s is accepted', async () => {
    const o = await open();
    env.clock.advance(4 * 60_000 + 59_000);
    expect((await approve(ana, o)).status).toBe(200);
    expect((await token(o)).status).toBe(200);
  });

  it('5 min 01 s is 410 link_expired for approve and token, and no partial binding is stored', async () => {
    const o = await open();
    env.clock.advance(5 * 60_000 + 1_000);
    const a = await approve(ana, o);
    expect(a.status).toBe(410);
    expect(a.body.error.code).toBe('link_expired');
    const t = await token(o);
    expect(t.status).toBe(410);
    expect(t.body.error.code).toBe('link_expired');
    expect(await rows('SELECT 1 FROM device_attestations WHERE device_link_request_id = $1', [o.request_id])).toHaveLength(0);
    expect(await rows('SELECT organization_id, user_id FROM device_link_requests WHERE id = $1', [o.request_id])).toEqual([{ organization_id: null, user_id: null }]);
  });

  it('approved in time but collected after 5 minutes is 410 too', async () => {
    const o = await open();
    expect((await approve(ana, o)).status).toBe(200);
    env.clock.advance(5 * 60_000 + 1_000);
    expect((await token(o)).status).toBe(410);
    expect(await rows('SELECT 1 FROM enrollment_codes WHERE link_request_id = $1', [o.request_id])).toHaveLength(0);
  });
});

describe('OK-109a AC7 the enrollment code is handed out once', () => {
  it('the second token call is 410 link_expired', async () => {
    const o = await open();
    expect((await token(o)).body).toEqual({ status: 'pending' });
    expect((await approve(ana, o)).status).toBe(200);
    const first = await token(o);
    expect(first.status).toBe(200);
    expect(first.body.enrollment_code).toEqual(expect.any(String));
    const again = await token(o);
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe('link_expired');
  });
});

describe('OK-109a AC8 deny', () => {
  it('marks the request denied; the token call is 403 link_denied', async () => {
    const o = await open();
    expect(await ana.post(`/v1/devices/link-requests/${o.request_id}/deny`, { nonce: o.nonce })).toEqual({ status: 200, body: { status: 'denied' } });
    const t = await token(o);
    expect(t.status).toBe(403);
    expect(t.body.error.code).toBe('link_denied');
    expect((await approve(ana, o)).status).toBe(410);
  });
});

describe('OK-109a the link requests are behind FORCE RLS, read and written only through the definer functions', () => {
  it('rd_app in a family scope sees no link request rows directly', async () => {
    const o = await open();
    expect((await approve(ana, o)).status).toBe(200);
    const { withScope } = await import('../src/db/tenant-scope');
    const n = await withScope(fam.orgId, () => env.deps.pool.query('SELECT count(*)::int AS n FROM device_link_requests WHERE organization_id IS NULL'));
    expect(n.rows[0].n).toBe(0);
    const forced = await rows(`SELECT relforcerowsecurity AS f FROM pg_class WHERE relname = 'device_link_requests'`);
    expect(forced[0].f).toBe(true);
  });
});
