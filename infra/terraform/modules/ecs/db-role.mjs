// Ensures the three least-privilege database roles exist (ADR-0014, OK-101a). Run by the
// `migrate` task (as the schema owner) before and after migrations; idempotent. Passed to
// `node --input-type=module -e` from the task definition, so it may only import what the API
// image ships (`pg`).
//
//   DATABASE_URL          owner connection (MIGRATION_DATABASE_URL secret)
//   APP_DB_ROLE           the API's role, e.g. rd_app            APP_DB_PASSWORD
//   PLATFORM_DB_ROLE      platform work, e.g. rd_platform        PLATFORM_DB_PASSWORD (optional)
//   SYSTEM_DB_ROLE        the worker, e.g. rd_system             SYSTEM_DB_PASSWORD (optional)
//
// Every role is created without SUPERUSER / BYPASSRLS (the defaults) so row-level security
// applies; the checks at the end refuse to continue if that ever changes or a role owns a
// table. Table grants are made by the migrations (031 and later), not here, so a migration can
// narrow them (rd_app reads global tables only). The owner is made a member of the system role
// so migrations can make it the owner of the SECURITY DEFINER lookups (032).
import pg from 'pg';

const roles = [
  { name: process.env.APP_DB_ROLE, password: process.env.APP_DB_PASSWORD, required: true },
  { name: process.env.PLATFORM_DB_ROLE ?? 'rd_platform', password: process.env.PLATFORM_DB_PASSWORD },
  { name: process.env.SYSTEM_DB_ROLE ?? 'rd_system', password: process.env.SYSTEM_DB_PASSWORD, owner: true },
];
if (!roles[0].name || !roles[0].password) throw new Error('APP_DB_ROLE and APP_DB_PASSWORD are required');

const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
try {
  const db = (await c.query('SELECT current_database() AS d')).rows[0].d;
  for (const role of roles) {
    const r = c.escapeIdentifier(role.name);
    const exists = await c.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role.name]);
    if (exists.rowCount === 0) await c.query(`CREATE ROLE ${r} NOSUPERUSER NOBYPASSRLS`);
    if (role.password) {
      try {
        await c.query(`ALTER ROLE ${r} WITH LOGIN PASSWORD ${c.escapeLiteral(role.password)}`);
      } catch (err) {
        if (err.code === '42501') {
          throw new Error(
            `${role.name} exists but this user may not alter it (it was created by another role). ` +
              `As its creator run: GRANT ${role.name} TO <migration user> WITH ADMIN OPTION, or drop it.`,
            { cause: err },
          );
        }
        throw err;
      }
      await c.query(`GRANT CONNECT ON DATABASE ${c.escapeIdentifier(db)} TO ${r}`);
    }
    if (role.owner) await c.query(`GRANT ${r} TO CURRENT_USER`);

    const attrs = (await c.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1', [role.name])).rows[0];
    if (attrs.rolsuper || attrs.rolbypassrls) throw new Error(`${role.name} must not be SUPERUSER or BYPASSRLS (RLS would not apply)`);
    const owned = await c.query(
      `SELECT count(*)::int AS n FROM pg_class cl JOIN pg_roles ro ON ro.oid = cl.relowner WHERE ro.rolname = $1`,
      [role.name],
    );
    if (owned.rows[0].n > 0) throw new Error(`${role.name} owns ${owned.rows[0].n} relations; table owners bypass non-FORCEd RLS`);
  }
  console.log(JSON.stringify({ msg: 'db roles ready', roles: roles.map((r) => r.name) }));
} finally {
  await c.end();
}
