import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withScope } from '../src/db/tenant-scope';
import { metrics } from '../src/lib/metrics';
import { notify } from '../src/modules/engine/notify';
import { makeFamily, type FamilyFixture } from './fixtures';
import { TEST_DB, login, makeOrg, testEnv, type TestEnv } from './helpers';

/**
 * OK-107 (FR-39, NFR-4, ADR-0009): a family's notification emails say only that something
 * needs attention. Family rows store a template key and a reference, never text.
 */
let env: TestEnv;
let fam: FamilyFixture;

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana Moreno', 'Marc Moreno'],
    children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' }],
  });
  await env.sys.query(`UPDATE users SET locale = 'fr-CA' WHERE id = $1`, [fam.parents[1]!.id]);
});
afterAll(() => env.close());

const ana = () => fam.parents[0]!;
const maya = () => fam.children[0]!;
const inFamily = <T>(fn: () => Promise<T>) => withScope(fam.orgId, fn);

describe('OK-107 AC1 notify() for a family stores keys and a reference, never text', () => {
  it('throws for a family org without an email template and a reference', async () => {
    await expect(inFamily(() => notify(env.deps.pool, fam.orgId, [ana().id], { kind: 'request', category: 'my_requests', title: 'Maya asked for 15 more minutes', body: 'roblox.com' }))).rejects.toThrow(
      /family_notification_needs_template/,
    );
  });

  it('with them, stores the template, the reference and generic keys — not the caller’s words', async () => {
    const ref = { type: 'request', id: '6f1c2b8e-0000-4000-8000-000000000001' };
    const n = await inFamily(() =>
      notify(env.deps.pool, fam.orgId, [ana().id], { kind: 'request', category: 'my_requests', title: 'Maya asked for 15 more minutes', body: 'roblox.com', emailTemplate: 'new_request', ref }),
    );
    expect(n).toBe(1);
    const row = (await env.sys.query(`SELECT title, body, email_template, ref_type, ref_id FROM notifications WHERE organization_id = $1 AND ref_id = $2`, [fam.orgId, ref.id])).rows[0];
    expect(row).toEqual({ title: 'notify.family.new_request.title', body: 'notify.family.new_request.body', email_template: 'new_request', ref_type: 'request', ref_id: ref.id });
  });

  it('the database refuses text in a family notification row', async () => {
    await expect(
      env.sys.query(`INSERT INTO notifications (organization_id, user_id, kind, category, title, body, email_template) VALUES ($1, $2, 'x', 'devices', 'Maya’s laptop is off', '', 'needs_attention')`, [fam.orgId, ana().id]),
    ).rejects.toThrow(/family_notification_text/);
    await expect(
      env.sys.query(`INSERT INTO notifications (organization_id, user_id, kind, category, title, body) VALUES ($1, $2, 'x', 'devices', 'notify.family.needs_attention.title', 'notify.family.needs_attention.body')`, [fam.orgId, ana().id]),
    ).rejects.toThrow(/family_notification_text/);
  });

  it('a business organization is unchanged: its notifications keep their text', async () => {
    const biz = await makeOrg(env, 'notify-biz');
    await withScope(biz.id, () => notify(env.deps.pool, biz.id, [biz.adminId], { kind: 'x', category: 'devices', title: 'A laptop is off', body: 'Check it' }));
    const row = (await env.sys.query(`SELECT title, email_template FROM notifications WHERE user_id = $1`, [biz.adminId])).rows[0];
    expect(row).toEqual({ title: 'A laptop is off', email_template: null });
  });

  it('the bell shows the generic text in the parent’s language', async () => {
    const client = await login(env.app, ana().email, ana().password);
    const list = (await client.get('/v1/me/notifications')).body.items;
    expect(list[0]).toMatchObject({ title: 'There’s a new request in Clearkin', body: expect.not.stringContaining('Maya') });
  });
});

describe('OK-107 AC2/AC4/AC6 the email', () => {
  it('renders only the template, in the parent’s language, from Clearkin, linking to a generic page', async () => {
    await env.drain();
    env.email.sent.length = 0;
    await inFamily(() =>
      notify(env.deps.pool, fam.orgId, fam.parents.map((p) => p.id), {
        kind: 'alert',
        category: 'devices',
        title: 'Maya’s laptop stopped syncing',
        body: 'Maya, minecraft',
        emailTemplate: 'needs_attention',
        ref: { type: 'alert', id: '6f1c2b8e-0000-4000-8000-000000000002' },
      }),
    );
    await env.drain();
    const en = env.email.sent.find((m) => m.to === ana().email)!;
    const fr = env.email.sent.find((m) => m.to === fam.parents[1]!.email)!;
    expect(en.subject).toBe('Clearkin needs your attention');
    expect(fr.subject).toBe('Clearkin a besoin de votre attention');
    for (const m of [en, fr]) {
      expect(m.fromName).toBe('Clearkin');
      expect(m.text).toContain(`${env.deps.config.openkinWebUrl}/family/alerts`);
      expect(m.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
      expect(m.text).not.toMatch(/Moreno|Maya|minecraft/i);
      expect(m.html).not.toMatch(/Moreno|Maya|minecraft/i);
    }
    // AC6: a plain-text alternative, the language, and a descriptive link.
    expect(en.html).toMatch(/<html lang="en">/);
    expect(fr.html).toMatch(/<html lang="fr-CA">/);
    expect(en.html).toMatch(/>Open Clearkin<\/a>/);
    expect(fr.html).toMatch(/>Ouvrir Clearkin<\/a>/);
    expect(en.text.length).toBeGreaterThan(20);
  });

  it('a new request links to the requests page', async () => {
    await env.drain();
    env.email.sent.length = 0;
    await inFamily(() =>
      notify(env.deps.pool, fam.orgId, [ana().id], { kind: 'request', category: 'my_requests', title: 'x', body: 'y', emailTemplate: 'new_request', ref: { type: 'request', id: '6f1c2b8e-0000-4000-8000-000000000003' } }),
    );
    await env.drain();
    expect(env.email.sent[0]).toMatchObject({ subject: 'There’s a new request in Clearkin' });
    expect(env.email.sent[0]!.text).toContain(`${env.deps.config.openkinWebUrl}/family/requests`);
  });

  it('the email job never reads the stored title or body of a family row', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/modules/engine/notify.ts', import.meta.url), 'utf8');
    const familyPath = src.slice(src.indexOf('async function sendFamilyNotificationEmail'), src.indexOf('// ── end family email'));
    expect(familyPath.length).toBeGreaterThan(100);
    expect(familyPath).not.toMatch(/\btitle\b|\bbody\b/);
  });
});

describe('OK-107 AC3 a family row without a template is never emailed', () => {
  it('marks it email_refused, counts email_refused_total, and sends nothing', async () => {
    const owner = new pg.Client({ connectionString: TEST_DB });
    await owner.connect();
    let id: string;
    try {
      await owner.query('ALTER TABLE notifications DISABLE TRIGGER notifications_family_guard');
      id = (
        await owner.query(`INSERT INTO notifications (organization_id, user_id, kind, category, title, body) VALUES ($1, $2, 'legacy', 'devices', 'Maya’s laptop is off', 'roblox.com') RETURNING id`, [
          fam.orgId,
          ana().id,
        ])
      ).rows[0].id;
      await owner.query('ALTER TABLE notifications ENABLE TRIGGER notifications_family_guard');
      await owner.query(`INSERT INTO jobs (organization_id, kind, payload) VALUES ($1, 'notification.email', $2)`, [fam.orgId, { notification_id: id }]);
    } finally {
      await owner.end();
    }
    env.email.sent.length = 0;
    const before = metrics.get('email_refused_total', { template: 'none' });
    await env.drain();
    expect(env.email.sent).toEqual([]);
    expect(metrics.get('email_refused_total', { template: 'none' })).toBe(before + 1);
    const row = (await env.sys.query(`SELECT email_refused, emailed_at FROM notifications WHERE id = $1`, [id])).rows[0];
    expect(row).toEqual({ email_refused: true, emailed_at: null });
  });
});
