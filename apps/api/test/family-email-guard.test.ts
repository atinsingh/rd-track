import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_EMAIL_TEMPLATES, FAMILY_EMAIL_TEMPLATE_KEYS } from '@rd/contracts';
import { lang } from '../src/i18n';
import { en } from '../src/i18n/messages/en';
import { fr } from '../src/i18n/messages/fr';
import { metrics } from '../src/lib/metrics';
import * as templates from '../src/email/templates';
import type { EmailMessage } from '../src/email/sender';
import { purgeDue } from '../src/jobs/runner';
import { makeFamily, type FamilyFixture } from './fixtures';
import { login, makeOrg, testEnv, type Org, type TestEnv } from './helpers';

/**
 * OK-159 (FR-39, NFR-4, ADR-0009, RC-10): every email a family member can receive — not only
 * notifications — is built from the registry by familyEmail(); the sender refuses anything else.
 */
let env: TestEnv;
let fam: FamilyFixture;
let biz: Org;
const L = lang('en-CA');

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, { name: 'The Moreno family', parents: ['Ana Moreno', 'Marc Moreno'], children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  biz = await makeOrg(env, 'guard-biz');
});
afterAll(() => env.close());

const anaEmail = () => fam.parents[0]!.email;
const delivered = (to: string) => env.email.sent.filter((m) => m.to === to);

describe('OK-159 AC1 the registry', () => {
  it('is every email a family member can receive; the E3/E7 keys are reserved and unsendable', () => {
    expect(FAMILY_EMAIL_TEMPLATE_KEYS).toEqual([
      'new_request', 'needs_attention', 'account_security', 'consent_status', 'removal_protection_changed', 'removal_code_viewed',
      // OK-163b (CCb-5, CC-9): the removal request and a co-parent's approval notice.
      'removal_request', 'removal_approved',
      // Batch 2b gate: a computer connected elsewhere, held (CCc-3); a child removed, to the co-parent (CR2c-2).
      'device_move_held', 'child_removed', 'deletion_certificate',
      'verify_email', 'password_reset', 'invite', 'export_ready', 'weekly_summary_ready', 'payment', 'platform_available',
    ]);
    const sendable = FAMILY_EMAIL_TEMPLATE_KEYS.filter((k) => FAMILY_EMAIL_TEMPLATES[k].sendable);
    // v1.2 review (CR1v-4): the co-parent's removal-protection notices are registry templates too.
    expect(sendable).toEqual(['new_request', 'needs_attention', 'account_security', 'consent_status', 'removal_protection_changed', 'removal_code_viewed', 'removal_request', 'removal_approved', 'device_move_held', 'child_removed', 'deletion_certificate']);
    for (const k of FAMILY_EMAIL_TEMPLATE_KEYS.filter((k) => !FAMILY_EMAIL_TEMPLATES[k].sendable)) {
      expect(() => templates.familyEmail(anaEmail(), { template: k, l: L, webUrl: 'https://app.test' }), k).toThrow(/not sendable/);
    }
  });
});

describe('OK-159 AC2 the sender refuses a family email not built by familyEmail()', () => {
  it('delivers familyEmail() to a family member, refuses anything else (even a copy of one), and counts it', async () => {
    env.email.sent.length = 0;
    const ok = templates.familyEmail(anaEmail(), { template: 'needs_attention', l: L, webUrl: 'https://app.test' });
    await env.deps.email.send(ok);
    expect(delivered(anaEmail())).toHaveLength(1);

    const before = metrics.get('email_refused_total', { template: 'unregistered' });
    const forged = metrics.get('email_refused_total', { template: 'needs_attention' });
    await env.deps.email.send({ to: anaEmail(), subject: 'Maya asked for more time', text: 'roblox.com' });
    // A copy that claims the template is not one familyEmail() built (counted under the claim).
    await env.deps.email.send({ ...ok, subject: 'Maya asked for more time' });
    // Case and spaces don't get around it.
    await env.deps.email.send({ to: ` ${anaEmail().toUpperCase()} `, subject: 'x', text: 'y' });
    expect(delivered(anaEmail())).toHaveLength(1);
    expect(metrics.get('email_refused_total', { template: 'unregistered' })).toBe(before + 2);
    expect(metrics.get('email_refused_total', { template: 'needs_attention' })).toBe(forged + 1);
  });

  it('leaves business recipients and people with no account alone', async () => {
    env.email.sent.length = 0;
    await env.deps.email.send({ to: `admin@guard-biz.test`, subject: 'Your invoice', text: 'x' });
    await env.deps.email.send({ to: 'new-person@example.test', subject: 'Confirm your Clearkin account', text: 'x' });
    expect(env.email.sent.map((m) => m.to)).toEqual(['admin@guard-biz.test', 'new-person@example.test']);
  });

  it('AC4: a password reset for a family parent sends nothing until its family template ships (E3); the response does not tell', async () => {
    env.email.sent.length = 0;
    const r = await env.app.inject({ method: 'POST', url: '/v1/auth/password-reset', payload: { email: anaEmail() } });
    expect(r.statusCode).toBe(202);
    expect(delivered(anaEmail())).toEqual([]);
    const b = await env.app.inject({ method: 'POST', url: '/v1/auth/password-reset', payload: { email: 'admin@guard-biz.test' } });
    expect(b.statusCode).toBe(202);
    expect(delivered('admin@guard-biz.test')).toHaveLength(1);
  });
});

describe('OK-159 AC3 the deletion certificate', () => {
  it('for a family: "Your Clearkin deletion certificate is ready", no organisation or child name, no certificate text, a link behind sign-in', async () => {
    const closing = await makeFamily(env.deps, { name: 'The Lachance family', parents: ['Zoé Lachance'], children: [{ name: 'Félix', birthYear: 2015, birthMonth: 2 }] });
    const zoe = await login(env.app, closing.parents[0]!.email, closing.parents[0]!.password);
    const r = await zoe.post('/v1/admin/organization/close', { confirm_name: 'The Lachance family' });
    expect(r.status).toBe(200);
    env.clock.advance(31 * 86_400_000);
    env.email.sent.length = 0;
    expect(await purgeDue(env.deps)).toBeGreaterThanOrEqual(1);
    const mail = delivered(closing.parents[0]!.email);
    expect(mail).toHaveLength(1);
    const m = mail[0]!;
    expect(m.subject).toBe('Your Clearkin deletion certificate is ready');
    expect(m.familyTemplate).toBe('deletion_certificate');
    for (const part of [m.subject, m.text, m.html ?? '']) {
      expect(part).not.toMatch(/Lachance|Félix|Zoé|SHA-256|digest/i);
      expect(part).not.toContain(closing.orgId);
    }
    expect(m.text).toMatch(/\/family\/certificates\?id=cert_[0-9a-f-]{36}/);
    env.clock.advance(-31 * 86_400_000);
  });
});

describe('OK-159 AC6 registry completeness', () => {
  /** A sample of every function email/templates.ts exports, addressed to a family member. */
  const SAMPLES: Record<string, (to: string) => EmailMessage> = {
    notificationEmail: (to) => templates.notificationEmail({ to, orgName: 'The Moreno family', title: 'Maya', body: 'x', link: null, category: 'devices', webUrl: 'https://app.test', l: L }),
    actionEmail: (to) => templates.actionEmail({ to, orgName: 'The Moreno family', title: 't', body: 'b', actionLabel: 'Go', url: 'https://app.test/x', expires: '1 h', ignore: 'i', l: L }),
    invoiceEmail: (to) =>
      templates.invoiceEmail({ to, replyTo: 'a@b.test', orgName: 'The Moreno family', number: '1', clientName: 'c', period: 'p', due: null, lines: [], subtotal: '0', tax: null, total: '0', notes: null, message: null, l: L }),
    certificateEmail: (to) =>
      templates.certificateEmail(to, { id: '00000000-0000-4000-8000-000000000000', organization_id: 'x', organization_name: 'The Moreno family', digest: 'd' } as never, 'Certificate of deletion — The Moreno family'),
  };

  it('every exported email builder other than familyEmail is refused for a family recipient', async () => {
    const notBuilders = ['familyEmail', 'isBuiltByFamilyEmail'];
    const exported = Object.entries(templates).filter(([, v]) => typeof v === 'function').map(([k]) => k).sort();
    expect(exported.filter((k) => !notBuilders.includes(k))).toEqual(Object.keys(SAMPLES).sort());
    env.email.sent.length = 0;
    for (const [name, mk] of Object.entries(SAMPLES)) {
      await env.deps.email.send(mk(anaEmail()));
      expect(delivered(anaEmail()), name).toEqual([]);
    }
  });

  it('every registry key has its subject and body in EN and FR, and the FR differs', () => {
    for (const k of FAMILY_EMAIL_TEMPLATE_KEYS) {
      for (const part of ['subject', 'body'] as const) {
        const key = `email.family.${k}.${part}` as keyof typeof en;
        expect(en[key], `en ${key}`).toBeTruthy();
        expect(fr[key], `fr ${key}`).toBeTruthy();
        expect(fr[key], key).not.toBe(en[key]);
      }
    }
  });

  it('production wiring: the API and the worker send through the family guard', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['main.ts', 'worker.ts']) expect(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), f).toMatch(/guardFamilyEmail\(/);
  });
});

describe('CR2-5 an email to a new address never carries the family name', () => {
  const content = (m: EmailMessage) => `${m.subject}\n${m.text}\n${m.html ?? ''}\n${m.fromName ?? ''}`;

  it('the email-change confirmation to a family parent’s new address names Clearkin, not the family', async () => {
    const ana = await login(env.app, anaEmail(), fam.parents[0]!.password);
    const r = await ana.post('/v1/me/email', { new_email: 'ana.new@moreno.test', current_password: fam.parents[0]!.password });
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    const mails = delivered('ana.new@moreno.test');
    expect(mails).toHaveLength(1);
    expect(content(mails[0]!)).not.toMatch(/moreno family/i);
  });

  it('the signup verification email does not repeat the family name', async () => {
    const res = await env.app.inject({ method: 'POST', url: '/v1/signup', payload: { email: 'new.parent@lee.test', password: 'correct-horse-battery', display_name: 'Min Lee', org_name: 'The Lee family', accept_terms: true, kind: 'family' } });
    expect(res.statusCode, res.body).toBeLessThan(300);
    const mails = delivered('new.parent@lee.test');
    expect(mails).toHaveLength(1);
    expect(content(mails[0]!)).not.toMatch(/lee family/i);
  });
});
