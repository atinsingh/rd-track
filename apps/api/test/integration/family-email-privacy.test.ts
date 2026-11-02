import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_NOTIFICATION_TEMPLATES } from '@openkin/contracts';
import { withScope } from '../../src/db/tenant-scope';
import { notify } from '../../src/modules/engine/notify';
import { enrollDevice, makeFamily, type FamilyFixture } from '../fixtures';
import { testEnv, type TestEnv } from '../helpers';

/**
 * OK-107 AC5 (extended by OK-159): no family email carries anything about the children or the
 * family name. The Moreno family, their notes, domains, apps and titles are passed in on
 * purpose; none of it may reach a subject, text or HTML.
 */
export const MORENO = {
  name: 'The Moreno family',
  parents: ['Ana Moreno', 'Marc Moreno'],
  children: [
    { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' },
    { name: 'Leo', birthYear: 2017, birthMonth: 9, jurisdiction: 'CA' },
    { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
  ],
};
/** Strings that must never appear in a family email. */
export const SEEDED = ['Maya', 'Leo', 'Sam', 'Moreno', 'Ana', 'Marc', 'can I finish my level', 'roblox.com', 'Minecraft', 'com.mojang.minecraft', 'How to build a redstone door', 'games', 'video', 'Maya’s laptop'];

let env: TestEnv;
let fam: FamilyFixture;

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, MORENO);
  await env.sys.query(`UPDATE users SET locale = 'fr-CA' WHERE id = $1`, [fam.parents[1]!.id]);
  await enrollDevice(env.deps, { id: fam.children[0]!.id }, undefined, { name: 'Maya’s laptop' });
});
afterAll(() => env.close());

describe('OK-107 AC5 family notification emails carry no child data', () => {
  it('for every notification template, rendered in EN and FR, nothing seeded appears in the subject, text or HTML', async () => {
    env.email.sent.length = 0;
    for (const template of FAMILY_NOTIFICATION_TEMPLATES) {
      await withScope(fam.orgId, () =>
        notify(env.deps.pool, fam.orgId, fam.parents.map((p) => p.id), {
          kind: template,
          category: 'devices',
          title: 'Maya asked: can I finish my level (roblox.com, Minecraft)',
          body: 'Leo watched How to build a redstone door; Sam: games, video. The Moreno family. Maya’s laptop',
          link: `/family/children/${fam.children[0]!.id}`,
          emailTemplate: template,
          ref: { type: 'request', id: fam.children[0]!.id },
        }),
      );
    }
    await env.drain();
    expect(env.email.sent.length).toBe(FAMILY_NOTIFICATION_TEMPLATES.length * 2);
    const langs = new Set(env.email.sent.map((m) => /lang="([^"]+)"/.exec(m.html ?? '')?.[1]));
    expect([...langs].sort()).toEqual(['en', 'fr-CA']);
    const ids = [fam.orgId, ...fam.children.map((c) => c.id)];
    for (const m of env.email.sent) {
      for (const part of [m.subject, m.text, m.html ?? '']) {
        for (const s of SEEDED) expect(part.includes(s), `${s} in ${m.subject}`).toBe(false);
        for (const id of ids) expect(part.includes(id), `id in ${m.subject}`).toBe(false);
      }
    }
  });
});
