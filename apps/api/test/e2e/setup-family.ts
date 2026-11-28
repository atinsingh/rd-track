/**
 * Prepares a family for the family-mode agent end-to-end run (OK-157, OK-115b) and prints JSON:
 * { organization_id, child_id, parent_email, parent_password }. A parent with a password,
 * verified consent and one child, Maya, made with the fixture factory (OK-101a). Used by
 * scripts/e2e-agent.sh (family phase); the agent then links, the parent approves through the
 * API, and the agent enrols with its own key.
 */
import { loadConfig } from '../../src/config';
import { createPool } from '../../src/db/pool';
import { migrate } from '../../src/db/migrate';
import { MemoryObjectStore } from '../../src/storage/object-store';
import { ConsoleEmailSender } from '../../src/email/sender';
import { makeFamily } from '../fixtures';

const config = loadConfig();
await migrate(config.databaseUrl, () => undefined);
const pool = createPool({ app: config.databaseUrl, system: config.systemDatabaseUrl });
const deps = { pool, config, store: new MemoryObjectStore(), email: new ConsoleEmailSender(), now: () => new Date() };
const fam = await makeFamily(deps, {
  name: 'The E2E family',
  parents: ['Ana'],
  children: [{ name: 'Maya', birthYear: 2015, birthMonth: 5 }],
  consent: 'verified',
});
console.log(
  JSON.stringify({
    organization_id: fam.orgId,
    child_id: fam.children[0]!.id,
    parent_email: fam.parents[0]!.email,
    parent_password: fam.parents[0]!.password,
  }),
);
await pool.end();
