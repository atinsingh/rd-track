import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TERMS_VERSION } from '@rd/contracts';
import { encodeForm, signStripePayload } from '../src/billing/stripe';
import { makeOrg, testEnv, type TestEnv } from './helpers';

/** A tiny stand-in for the Stripe REST API that records requests. */
function fakeStripe() {
  const calls: { method: string; path: string; body: URLSearchParams }[] = [];
  let customers = 0;
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = new URLSearchParams(raw);
      calls.push({ method: req.method!, path: req.url!, body });
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization !== 'Bearer sk_test_123') {
        res.statusCode = 401;
        return res.end(JSON.stringify({ error: { message: 'bad key' } }));
      }
      if (req.url === '/v1/customers') return res.end(JSON.stringify({ id: `cus_${++customers}` }));
      if (req.url === '/v1/checkout/sessions') return res.end(JSON.stringify({ id: 'cs_1', url: 'https://checkout.stripe.test/cs_1' }));
      if (req.url === '/v1/billing_portal/sessions') return res.end(JSON.stringify({ url: 'https://billing.stripe.test/p_1' }));
      if (req.url?.startsWith('/v1/subscriptions/')) return res.end(JSON.stringify({ id: 'sub_1' }));
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { message: 'not found' } }));
    });
  });
  return { server, calls };
}

const WEBHOOK_SECRET = 'whsec_test';
let env: TestEnv;
let stripe: ReturnType<typeof fakeStripe>;

beforeAll(async () => {
  stripe = fakeStripe();
  await new Promise<void>((r) => stripe.server.listen(0, '127.0.0.1', r));
  const port = (stripe.server.address() as AddressInfo).port;
  env = await testEnv({
    webUrl: 'https://app.track.test',
    billing: {
      provider: 'stripe',
      stripe: {
        secretKey: 'sk_test_123',
        webhookSecret: WEBHOOK_SECRET,
        apiBase: `http://127.0.0.1:${port}`,
        prices: { standard: { month: 'price_std', year: 'price_std_y' }, pro: { month: 'price_pro', year: 'price_pro_y' } },
      },
    },
  });
});
afterAll(async () => {
  await env.close();
  stripe.server.close();
});

async function webhook(event: object, opts: { secret?: string; t?: number } = {}) {
  const raw = JSON.stringify(event);
  const t = opts.t ?? Math.floor(env.clock.t / 1000);
  return env.app.inject({
    method: 'POST',
    url: '/v1/webhooks/billing/stripe',
    payload: raw,
    headers: { 'content-type': 'application/json', 'stripe-signature': signStripePayload(raw, opts.secret ?? WEBHOOK_SECRET, t) },
  });
}

describe('self-serve signup', () => {
  it('creates the organization only after email verification, on a Pro trial', async () => {
    const res = await env.app.inject({
      method: 'POST',
      url: '/v1/signup',
      payload: { org_name: 'Acme Studio', display_name: 'Ada', email: 'ada@acme.test', password: 'a-long-enough-password', accept_terms: true },
    });
    expect(res.statusCode).toBe(202);
    expect(await env.sys.query(`SELECT 1 FROM users WHERE email = 'ada@acme.test'`).then((r) => r.rowCount)).toBe(0);

    const mail = env.email.sent.at(-1)!;
    expect(mail.to).toBe('ada@acme.test');
    const token = /token=([A-Za-z0-9_-]+)/.exec(mail.text)![1]!;
    expect(mail.text).toContain('https://app.track.test/signup/verify?token=');

    const verify = await env.app.inject({ method: 'POST', url: '/v1/signup/verify', payload: { token } });
    expect(verify.statusCode).toBe(201);
    const cookie = String(verify.headers['set-cookie']).split(';')[0]!;
    const me = await env.app.inject({ method: 'GET', url: '/v1/me', headers: { cookie } });
    const body = JSON.parse(me.body);
    expect(body.user).toMatchObject({ email: 'ada@acme.test', org_role: 'org_admin', tracking_enabled: true });
    expect(body.organization).toMatchObject({ name: 'Acme Studio', plan: 'pro' });

    const again = await env.app.inject({ method: 'POST', url: '/v1/signup/verify', payload: { token } });
    expect(again.statusCode).toBe(400);
    expect(JSON.parse(again.body).error.code).toBe('signup_link_invalid');
  });

  it('needs the terms accepted, and records which version against the organization', async () => {
    const without = await env.app.inject({
      method: 'POST',
      url: '/v1/signup',
      payload: { org_name: 'No Terms', display_name: 'Bo', email: 'bo@noterms.test', password: 'a-long-enough-password' },
    });
    expect(without.statusCode).toBe(400);
    const org = await env.sys.query(`SELECT o.terms_version, o.terms_accepted_at IS NOT NULL AS accepted, u.email = 'ada@acme.test' AS by_signer
      FROM organizations o JOIN users u ON u.id = o.terms_accepted_by WHERE o.name = 'Acme Studio'`);
    expect(org.rows[0]).toEqual({ terms_version: TERMS_VERSION, accepted: true, by_signer: true });
  });

  it('takes the names at the confirmation step when signup left them out', async () => {
    const res = await env.app.inject({
      method: 'POST',
      url: '/v1/signup',
      payload: { email: 'cy@later.test', password: 'a-long-enough-password', accept_terms: true },
    });
    expect(res.statusCode).toBe(202);
    const token = /token=([A-Za-z0-9_-]+)/.exec(env.email.sent.at(-1)!.text)![1]!;

    const bare = await env.app.inject({ method: 'POST', url: '/v1/signup/verify', payload: { token } });
    expect(bare.statusCode).toBe(400);
    expect(JSON.parse(bare.body).error.code).toBe('signup_details_required');

    // The failed attempt didn't use up the link.
    const verify = await env.app.inject({ method: 'POST', url: '/v1/signup/verify', payload: { token, org_name: 'Later Ltd', display_name: 'Cy' } });
    expect(verify.statusCode).toBe(201);
    const cookie = String(verify.headers['set-cookie']).split(';')[0]!;
    const me = JSON.parse((await env.app.inject({ method: 'GET', url: '/v1/me', headers: { cookie } })).body);
    expect(me.user).toMatchObject({ email: 'cy@later.test', display_name: 'Cy' });
    expect(me.organization.name).toBe('Later Ltd');
  });

  it('answers a failed confirmation email with a retryable error, and the retry works', async () => {
    const payload = { email: 'di@flaky.test', password: 'a-long-enough-password', accept_terms: true };
    const send = vi.spyOn(env.email, 'send').mockRejectedValueOnce(new Error('SES is down'));
    const failed = await env.app.inject({ method: 'POST', url: '/v1/signup', payload });
    send.mockRestore();
    expect(failed.statusCode).toBe(503);
    expect(JSON.parse(failed.body).error.code).toBe('email_unavailable');

    const retry = await env.app.inject({ method: 'POST', url: '/v1/signup', payload });
    expect(retry.statusCode).toBe(202);
    expect(env.email.sent.at(-1)).toMatchObject({ to: 'di@flaky.test' });
    expect(env.email.sent.at(-1)!.text).toContain('token=');
  });

  it("doesn't reveal whether an email already has an account", async () => {
    const res = await env.app.inject({
      method: 'POST',
      url: '/v1/signup',
      payload: { org_name: 'Again', display_name: 'Ada', email: 'ada@acme.test', password: 'a-long-enough-password', accept_terms: true },
    });
    expect(res.statusCode).toBe(202);
    // ada@acme.test is a family's parent (every signup is a family): the Track "you already have
    // an account" email is not a family registry template, so the guard withholds it (OK-159)
    // until E3 adds a family key for it. The answer is the same 202 either way.
    const before = env.email.sent.length;
    const fresh = await env.app.inject({
      method: 'POST',
      url: '/v1/signup',
      payload: { org_name: 'New', display_name: 'Bea', email: 'bea-new@acme.test', password: 'a-long-enough-password', accept_terms: true },
    });
    expect(fresh.statusCode).toBe(res.statusCode);
    expect(fresh.body).toBe(res.body);
    expect(env.email.sent.filter((m) => m.to === 'ada@acme.test').some((m) => /already have/.test(m.subject))).toBe(false);
    expect(env.email.sent.length).toBe(before + 1);
    expect(env.email.sent.at(-1)!.to).toBe('bea-new@acme.test');
  });
});

describe('Stripe billing', () => {
  it('sends a new paid plan to Checkout and applies it from the webhook', async () => {
    const org = await makeOrg(env, 'stripe1', 'free');
    const res = await org.admin.post('/v1/billing/plan', { plan: 'pro', seats: 4 });
    expect(res.status).toBe(200);
    expect(res.body.checkout_url).toBe('https://checkout.stripe.test/cs_1');
    expect(res.body.subscription.plan).toBe('free'); // nothing changes until payment

    const checkout = stripe.calls.find((c) => c.path === '/v1/checkout/sessions')!;
    expect(checkout.body.get('line_items[0][price]')).toBe('price_pro');
    expect(checkout.body.get('line_items[0][quantity]')).toBe('4');
    expect(checkout.body.get('client_reference_id')).toBe(org.id);
    expect(checkout.body.get('success_url')).toBe('https://app.track.test/admin/billing?checkout=success');

    const sub = {
      id: 'evt_sub_created',
      type: 'customer.subscription.created',
      created: 0,
      data: {
        object: {
          id: 'sub_1',
          customer: 'cus_1',
          status: 'active',
          cancel_at_period_end: false,
          metadata: { organization_id: org.id },
          items: { data: [{ id: 'si_1', quantity: 4, price: { id: 'price_pro' }, current_period_end: 1795000000 }] },
        },
      },
    };
    expect((await webhook(sub)).statusCode).toBe(200);
    const after = await org.admin.get('/v1/billing/subscription');
    expect(after.body).toMatchObject({ plan: 'pro', seats: 4, status: 'active', billing_provider: 'stripe', billing_interval: 'month', estimated_monthly_cents: 4000 });

    // Replays are ignored.
    expect((await webhook(sub)).statusCode).toBe(200);
    const processed = await env.sys.query(`SELECT count(*)::int AS n FROM billing_webhook_events WHERE event_id = 'evt_sub_created'`);
    expect(processed.rows[0].n).toBe(1);

    // With a live subscription, seat changes update it in place.
    const more = await org.admin.post('/v1/billing/plan', { plan: 'pro', seats: 6 });
    expect(more.body.checkout_url).toBeNull();
    expect(more.body.subscription.seats).toBe(6);
    const update = stripe.calls.find((c) => c.path === '/v1/subscriptions/sub_1')!;
    expect(update.body.get('items[0][id]')).toBe('si_1');
    expect(update.body.get('items[0][quantity]')).toBe('6');

    const portal = await org.admin.post('/v1/billing/portal');
    expect(portal.body.url).toBe('https://billing.stripe.test/p_1');
  });

  it('uses the annual price for an annual term and reads the term back from Stripe', async () => {
    const org = await makeOrg(env, 'stripe3', 'free');
    const res = await org.admin.post('/v1/billing/plan', { plan: 'standard', seats: 3, interval: 'year' });
    expect(res.status).toBe(200);
    const checkout = stripe.calls.filter((c) => c.path === '/v1/checkout/sessions').at(-1)!;
    expect(checkout.body.get('line_items[0][price]')).toBe('price_std_y');
    const created = {
      id: 'evt_sub_annual',
      type: 'customer.subscription.created',
      created: 0,
      data: {
        object: {
          id: 'sub_3',
          customer: 'cus_3',
          status: 'active',
          cancel_at_period_end: false,
          metadata: { organization_id: org.id },
          items: { data: [{ id: 'si_3', quantity: 3, price: { id: 'price_std_y' }, current_period_end: 1820000000 }] },
        },
      },
    };
    expect((await webhook(created)).statusCode).toBe(200);
    const after = await org.admin.get('/v1/billing/subscription');
    expect(after.body).toMatchObject({ plan: 'standard', billing_interval: 'year', price_per_seat_cents: 250, estimated_invoice_cents: 9000 });
  });

  it('moves to grace on payment failure and back on payment', async () => {
    const org = await makeOrg(env, 'stripe2', 'pro', 5);
    await env.sys.query(`UPDATE subscriptions SET provider = 'stripe', provider_customer_id = 'cus_2' WHERE organization_id = $1`, [org.id]);
    await webhook({ id: 'evt_fail', type: 'invoice.payment_failed', created: 0, data: { object: { customer: 'cus_2' } } });
    expect((await org.admin.get('/v1/billing/subscription')).body).toMatchObject({ status: 'grace', license: 'grace' });
    await webhook({ id: 'evt_paid', type: 'invoice.paid', created: 0, data: { object: { customer: 'cus_2' } } });
    expect((await org.admin.get('/v1/billing/subscription')).body).toMatchObject({ status: 'active', license: 'active' });
    await webhook({ id: 'evt_del', type: 'customer.subscription.deleted', created: 0, data: { object: { id: 'sub_x', customer: 'cus_2', metadata: {} } } });
    // 3 tracked users > Free's 2: grace, not an abrupt stop.
    expect((await org.admin.get('/v1/billing/subscription')).body).toMatchObject({ plan: 'free', status: 'grace' });
  });

  it('rejects unsigned, mis-signed and stale webhooks', async () => {
    const event = { id: 'evt_bad', type: 'invoice.paid', created: 0, data: { object: { customer: 'cus_2' } } };
    expect((await webhook(event, { secret: 'whsec_wrong' })).statusCode).toBe(400);
    expect((await webhook(event, { t: Math.floor(env.clock.t / 1000) - 3600 })).statusCode).toBe(400);
    const unsigned = await env.app.inject({ method: 'POST', url: '/v1/webhooks/billing/stripe', payload: JSON.stringify(event), headers: { 'content-type': 'application/json' } });
    expect(unsigned.statusCode).toBe(400);
  });

  it('encodes nested parameters the way Stripe expects', () => {
    expect(decodeURIComponent(encodeForm({ a: 1, line_items: [{ price: 'p', quantity: 2 }], metadata: { org: 'x' } }))).toBe(
      'a=1&line_items[0][price]=p&line_items[0][quantity]=2&metadata[org]=x',
    );
  });
});
