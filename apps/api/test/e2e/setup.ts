/**
 * Prepares an organization for the agent end-to-end run and prints JSON:
 * { code, project_id, user_id, organization_id }. Used by scripts/e2e-agent.sh and
 * scripts/e2e-browser.sh (E2E_DOMAINS=1: the project records website domains).
 */
import { loadConfig } from '../../src/config';
import type { Deps } from '../../src/context';
import { createPool, one, withTx } from '../../src/db/pool';
import { withSystemScope } from '../../src/db/tenant-scope';
import { migrate } from '../../src/db/migrate';
import { enrollmentCode, normalizeEnrollmentCode, sha256Hex } from '../../src/lib/crypto';
import { createOrganization } from '../../src/modules/platform/routes';
import { MemoryObjectStore } from '../../src/storage/object-store';
import { ConsoleEmailSender } from '../../src/email/sender';

const config = loadConfig();
await migrate(config.databaseUrl, () => undefined);
const pool = createPool({ app: config.databaseUrl, system: config.systemDatabaseUrl });
const deps: Deps = { pool, config, store: new MemoryObjectStore(), email: new ConsoleEmailSender(), now: () => new Date() };

// Organization creation enters the new organization's scope, so it runs in one system-scoped transaction.
const { code, orgId, user, project } = await withSystemScope('test.fixture', () =>
  withTx(pool, async (tx) => {
    const org = await createOrganization(
      deps,
      tx,
      { name: 'E2E Inc', slug: `e2e-${Date.now()}`, region: 'ca-central-1', admin_email: `admin+${Date.now()}@e2e.test`, admin_name: 'E2E Admin', plan: 'pro', seats: 5 },
      { kind: 'system' },
    );
    const orgId = org.organization_id;
    const user = await one<{ id: string }>(
      tx,
      `INSERT INTO users (organization_id, email, display_name, tracking_enabled) VALUES ($1, $2, 'E2E Employee', true) RETURNING id`,
      [orgId, `emp+${Date.now()}@e2e.test`],
    );
    const project = await one<{ id: string }>(tx, `INSERT INTO projects (organization_id, name) VALUES ($1, 'E2E Project') RETURNING id`, [orgId]);
    const policy = await one<{ id: string }>(
      tx,
      `INSERT INTO policies (organization_id, scope_type, scope_id, current_version) VALUES ($1, 'project', $2, 1) RETURNING id`,
      [orgId, project!.id],
    );
    await tx.query(`UPDATE organizations SET policy_revision = 1 WHERE id = $1`, [orgId]);
    await tx.query(
      `INSERT INTO policy_versions (policy_id, organization_id, version, org_revision, settings, change_note, expands_collection, published_by)
       VALUES ($1, $2, 1, 1, $3, 'e2e: screenshots on', true, $4)`,
      [
        policy!.id,
        orgId,
        {
          // Blurred (SCR-12): the agent must blur before upload, or the server discards it.
          screenshots: { enabled: true, interval_minutes: 10, max_width_px: 640, blur: true },
          idle: { threshold_seconds: 60 },
          // scripts/e2e-browser.sh: the project records website domains (Pro).
          ...(process.env.E2E_DOMAINS === '1' ? { apps: { capture_domains: true } } : {}),
        },
        org.admin_user_id,
      ],
    );
    const code = enrollmentCode();
    await tx.query(
      `INSERT INTO enrollment_codes (organization_id, user_id, code_hash, created_by, expires_at) VALUES ($1, $2, $3, $4, now() + interval '30 minutes')`,
      [orgId, user!.id, sha256Hex(normalizeEnrollmentCode(code)), org.admin_user_id],
    );
    return { code, orgId, user, project };
  }),
);
console.log(JSON.stringify({ code, project_id: project!.id, user_id: user!.id, organization_id: orgId }));
await pool.end();
