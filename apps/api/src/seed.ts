/**
 * Development seed: one demo organization with people, teams, projects, policies and
 * a few days of synthetic sessions so every screen has something to show.
 * Refuses to run in production. All passwords are DEMO_PASSWORD.
 */
import { randomUUID } from 'node:crypto';
import { loadConfig } from './config';
import type { Deps } from './context';
import { createPool, one, withTx, type Queryable } from './db/pool';
import { withSystemScope } from './db/tenant-scope';
import { migrate } from './db/migrate';
import { hashPassword, randomToken, sha256Hex } from './lib/crypto';
import { createOrganization } from './modules/platform/routes';
import { MemoryObjectStore } from './storage/object-store';
import { recordIdleDecision } from './modules/idle/service';
import { ConsoleEmailSender, childEmail } from './email/sender';

const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'openkin-demo-2026';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed a production database.');
  process.exit(1);
}

// Deterministic pseudo-random numbers so the demo looks the same on every machine.
let s = 42;
const rand = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

async function addUser(q: Queryable, orgId: string, email: string, name: string, role = 'employee', tracking = true) {
  const r = await one<{ id: string }>(
    q,
    `INSERT INTO users (organization_id, email, display_name, password_hash, org_role, tracking_enabled, timezone)
     VALUES ($1, $2, $3, $4, $5, $6, 'America/Toronto') RETURNING id`,
    [orgId, email, name, await hashPassword(DEMO_PASSWORD), role, tracking],
  );
  return r!.id;
}

async function publish(q: Queryable, orgId: string, by: string, scopeType: string, scopeId: string, settings: object, note: string) {
  const p = await one<{ id: string }>(
    q,
    `INSERT INTO policies (organization_id, scope_type, scope_id, current_version) VALUES ($1, $2, $3, 1) RETURNING id`,
    [orgId, scopeType, scopeId],
  );
  const rev = await one<{ policy_revision: number }>(
    q,
    'UPDATE organizations SET policy_revision = policy_revision + 1 WHERE id = $1 RETURNING policy_revision',
    [orgId],
  );
  await q.query(
    `INSERT INTO policy_versions (policy_id, organization_id, version, org_revision, settings, change_note, expands_collection, published_by)
     VALUES ($1, $2, 1, $3, $4, $5, $6, $7)`,
    [p!.id, orgId, rev!.policy_revision, settings, note, scopeType === 'project', by],
  );
}

async function demoDay(q: Queryable, orgId: string, userId: string, deviceId: string, projectId: string, day: Date, quality: string, domains = false) {
  const blocks: [number, number][] = [
    [9 * 60 + Math.floor(rand() * 20), 12 * 60 + Math.floor(rand() * 10)],
    [13 * 60 + Math.floor(rand() * 10), 17 * 60 + Math.floor(rand() * 40)],
  ];
  for (const [startMin, endMin] of blocks) {
    const sid = randomUUID();
    // 13:00 local Toronto ≈ 17:00/18:00 UTC; store in UTC using a fixed −4 h offset for the demo.
    const start = new Date(day.getTime() + (startMin + 240) * 60_000);
    const end = new Date(day.getTime() + (endMin + 240) * 60_000);
    if (end > new Date()) continue;
    await q.query(
      `INSERT INTO work_sessions (id, organization_id, user_id, device_id, project_id, state, source, started_at, ended_at, stop_reason)
       VALUES ($1, $2, $3, $4, $5, 'stopped', 'agent', $6, $7, 'user')`,
      [sid, orgId, userId, deviceId, projectId, start.toISOString(), end.toISOString()],
    );
    await q.query(
      `INSERT INTO session_transitions (session_id, organization_id, state, at, reason) VALUES ($1, $2, 'active', $3, 'start'), ($1, $2, 'stopped', $4, 'user')`,
      [sid, orgId, start.toISOString(), end.toISOString()],
    );
    const values: unknown[] = [];
    const rows: string[] = [];
    for (let t = start.getTime(); t + 60_000 <= end.getTime(); t += 60_000) {
      const active = Math.min(60, Math.max(0, Math.round(25 + rand() * 40 - (rand() < 0.1 ? 40 : 0))));
      const idle = 60 - active;
      const i = values.length;
      rows.push(`($${i + 1}, $${i + 2}, $${i + 3}, $${i + 4}, $${i + 5}, $${i + 6}, $${i + 7}, $${i + 8}, $${i + 9})`);
      values.push(sid, orgId, userId, new Date(t).toISOString(), active, idle, Math.round(active * 2.5), Math.round(active * 1.2), quality);
    }
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const vals = values.slice(i * 9, (i + chunk.length) * 9);
      const renumbered = chunk.map((_, j) => `(${Array.from({ length: 9 }, (_, k) => `$${j * 9 + k + 1}`).join(', ')})`);
      await q.query(
        `INSERT INTO activity_buckets (session_id, organization_id, user_id, bucket_start, active_seconds, idle_seconds, keyboard_count, mouse_count, data_quality)
         VALUES ${renumbered.join(', ')}`,
        vals,
      );
    }
    const apps = [
      ['com.microsoft.VSCode', 'Visual Studio Code', 0.45],
      ['com.google.Chrome', 'Google Chrome', 0.3],
      ['com.figma.Desktop', 'Figma', 0.1],
      ['com.tinyspeck.slackmacgap', 'Slack', 0.1],
      ['us.zoom.xos', 'Zoom', 0.05],
    ] as const;
    // Website domains (Pro), where the project's policy records them: the browser's time by site.
    const sites = ['github.com', 'docs.google.com', 'stackoverflow.com', 'developer.mozilla.org'];
    let cursor = start.getTime();
    const total = (end.getTime() - start.getTime()) / 1000;
    for (const [id, name, share] of apps) {
      let left = Math.round(total * share);
      let n = 0;
      while (left > 0) {
        const domain = domains && id === 'com.google.Chrome' ? sites[n++ % sites.length]! : null;
        const d = Math.min(domain ? 900 : 3600, left);
        await q.query(
          `INSERT INTO app_usage (organization_id, session_id, user_id, event_id, app_identifier, app_name, domain, started_at, duration_seconds)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [orgId, sid, userId, randomUUID(), id, name, domain, new Date(cursor).toISOString(), d],
        );
        cursor += d * 1000;
        left -= d;
      }
    }
  }
}

async function main() {
  const config = loadConfig();
  await migrate(config.databaseUrl, () => undefined);
  const pool = createPool({ app: config.databaseUrl, system: config.systemDatabaseUrl });
  const deps: Deps = { pool, config, store: new MemoryObjectStore(), email: new ConsoleEmailSender(), now: () => new Date() };

  // The seed writes one family it creates; it looks across families only to see if it exists.
  await withSystemScope('seed.dev', async () => {
    if (await one(pool, `SELECT 1 FROM organizations WHERE slug = 'moreno-family'`)) console.log('Demo family already exists.');
    else await seedFamily(deps);
  });

  console.log(`
Demo sign-ins (password: ${DEMO_PASSWORD})
  parent@family.example        a parent in "The Moreno family" (set MFA_REQUIRED_FOR_ADMINS=false locally,
                               or enroll TOTP on first sign-in)
`);
  await pool.end();
}

/**
 * Family (doc 08): "The Moreno family" in Toronto, with Maya (12) and Leo (9), a computer each,
 * family rules with a school routine, an override per child, and today's app use.
 */
async function seedFamily(deps: Deps) {
  await withTx(deps.pool, async (q) => {
    const { organization_id: orgId, admin_user_id: parentId } = await createOrganization(
      deps,
      q,
      { name: 'The Moreno family', slug: 'moreno-family', region: 'ca-central-1', admin_email: 'parent@family.example', admin_name: 'Ana Moreno', seats: 0 },
      { kind: 'system' },
      { kind: 'family', adminTracking: false },
    );
    await q.query(`UPDATE users SET password_hash = $2, timezone = 'America/Toronto' WHERE id = $1`, [parentId, await hashPassword(DEMO_PASSWORD)]);
    const tz = 'America/Toronto';
    const now = Date.now();
    // Local midnight in Toronto today (the demo uses the offset that applies now).
    const offsetMin = (() => {
      const p = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
          .formatToParts(new Date(now))
          .map((x) => [x.type, x.value]),
      );
      const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
      return Math.round((local - now) / 60_000);
    })();
    const localNow = now + offsetMin * 60_000;
    const midnight = Math.floor(localNow / 86_400_000) * 86_400_000 - offsetMin * 60_000;

    const kids: { name: string; year: number; month: number; color: string; device: string; os: string; seenAgo: number; apps: [string, string, number][] }[] = [
      {
        name: 'Maya',
        year: 2014,
        month: 5,
        color: 'amber',
        device: 'Maya’s MacBook',
        os: 'macos',
        seenAgo: 60_000,
        apps: [
          ['com.mojang.minecraftlauncher', 'Minecraft', 40],
          ['com.google.Chrome', 'Chrome', 25],
          ['com.roblox.client', 'Roblox', 15],
          ['org.khanacademy.Khan-Academy', 'Khan Academy', 15],
        ],
      },
      {
        name: 'Leo',
        year: 2017,
        month: 9,
        color: 'teal',
        device: 'Leo’s PC',
        os: 'windows',
        seenAgo: 3 * 3600_000,
        apps: [
          ['Minecraft.exe', 'Minecraft', 25],
          ['KhanAcademy.exe', 'Khan Academy', 15],
        ],
      },
    ];
    const ids: Record<string, string> = {};
    for (const k of kids) {
      const u = await one<{ id: string }>(
        q,
        `INSERT INTO users (organization_id, email, display_name, org_role, tracking_enabled, timezone)
         VALUES ($1, 'pending-' || gen_random_uuid() || '@family.invalid', $2, 'child', false, $3) RETURNING id`,
        [orgId, k.name, tz],
      );
      const id = u!.id;
      ids[k.name] = id;
      await q.query('UPDATE users SET email = $2 WHERE id = $1', [id, childEmail(id)]);
      await q.query(`INSERT INTO child_profiles (user_id, organization_id, birth_year, birth_month, jurisdiction, color) VALUES ($1, $2, $3, $4, 'CA-QC', $5)`, [
        id,
        orgId,
        k.year,
        k.month,
        k.color,
      ]);
      const dev = await one<{ id: string }>(
        q,
        `INSERT INTO devices (organization_id, user_id, name, os, os_version, agent_version, credential_hash, last_seen_at, last_sync_at, applied_policy_revision)
         VALUES ($1, $2, $3, $4, $5, '0.2.0', $6, $7, $7, 0) RETURNING id`,
        [orgId, id, k.device, k.os, k.os === 'macos' ? '15.6' : 'Windows 11 24H2', sha256Hex(randomToken()), new Date(now - k.seenAgo).toISOString()],
      );
      // Today's use, laid out back to back so it ends before now (and never before midnight).
      const total = k.apps.reduce((t, a) => t + a[2], 0) * 60_000;
      const start = Math.max(midnight + 60_000, now - k.seenAgo - total - 10 * 60_000);
      const sid = randomUUID();
      await q.query(
        `INSERT INTO work_sessions (id, organization_id, user_id, device_id, state, source, started_at, ended_at, stop_reason)
         VALUES ($1, $2, $3, $4, 'stopped', 'agent', $5, $6, 'user')`,
        [sid, orgId, id, dev!.id, new Date(start).toISOString(), new Date(Math.min(now, start + total)).toISOString()],
      );
      let cursor = start;
      for (const [appId, appName, minutes] of k.apps) {
        // Rows are at most an hour each; split into 15-minute segments.
        for (let left = minutes; left > 0; left -= 15) {
          const m = Math.min(15, left);
          const at = Math.min(cursor, now - m * 60_000);
          await q.query(
            `INSERT INTO app_usage (organization_id, session_id, user_id, event_id, app_identifier, app_name, started_at, duration_seconds)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [orgId, sid, id, randomUUID(), appId, appName, new Date(at).toISOString(), m * 60],
          );
          cursor += m * 60_000;
        }
      }
    }
    const put = (child: string | null, document: object) =>
      q.query(`INSERT INTO family_rules (organization_id, child_user_id, document, updated_by) VALUES ($1, $2, $3, $4)`, [orgId, child, JSON.stringify(document), parentId]);
    await put(null, {
      daily_budget: { mon: 90, tue: 90, wed: 90, thu: 90, fri: 120, sat: 180, sun: 150 },
      routines: [
        { id: 'bedtime', kind: 'bedtime', name: 'Bedtime', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '20:30', end: '07:00', allow_apps: [] },
        { id: 'school', kind: 'school', name: 'School', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '08:30', end: '15:00', allow_apps: ['org.khanacademy.Khan-Academy', 'KhanAcademy.exe'] },
      ],
      web: { block_adult: true, safe_search: true, blocked_domains: [], allowed_domains: ['khanacademy.org'] },
    });
    // Maya is older: more time on school days.
    await put(ids.Maya!, { daily_budget: { mon: 120, tue: 120, wed: 120, thu: 120, fri: 150, sat: 180, sun: 150 } });
    await put(ids.Leo!, { blocked_apps: ['com.roblox.client', 'RobloxPlayerBeta.exe'] });
    await q.query('UPDATE organizations SET policy_revision = policy_revision + 1 WHERE id = $1', [orgId]);
    console.log(`Seeded family "The Moreno family" (${orgId}).`);
  });
}

await main();
