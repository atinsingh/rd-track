import { many, type Pool } from '../db/pool';
import { COMPUTED_REASON_FILES, SYSTEM_SCOPE_REASONS } from '../db/system-scope-registry';
import { withScope, withSystemScope } from '../db/tenant-scope';

export { SYSTEM_SCOPE_REASONS };

/**
 * The jobs the worker may run without an organization (OK-101b AC3): any other org-less job
 * fails. Each selects organization ids in the system scope and then works per family in
 * `withScope(org)` — `forEachOrganization` below.
 */
export const SYSTEM_JOBS: Readonly<Record<string, { owner: string }>> = Object.fromEntries(
  Object.entries(SYSTEM_SCOPE_REASONS)
    .filter(([, r]) => r.job)
    .map(([k, r]) => [k, { owner: r.owner }]),
);

export function isSystemJob(kind: string): boolean {
  return Object.hasOwn(SYSTEM_JOBS, kind);
}

/**
 * Selects organization ids in the system scope (`sql` returns `organization_id`), then runs `fn`
 * for each in that organization's own scope, one after another (OK-101b AC4).
 */
export async function forEachOrganization(
  pool: Pool,
  reason: string,
  sql: string,
  args: unknown[],
  fn: (orgId: string) => Promise<void>,
): Promise<number> {
  const ids = await withSystemScope(reason, () => many<{ organization_id: string }>(pool, sql, args));
  for (const { organization_id } of ids) await withScope(organization_id, () => fn(organization_id));
  return ids.length;
}

/**
 * The lint rule (OK-101b AC5): every `withSystemScope(…)` and `forEachOrganization(…, …)` in
 * `src/` names a registered reason as a string literal, from a file that reason allows.
 * Returns one message per problem, `file:line: …`.
 */
export function lintSystemScopeUse(file: string, source: string): string[] {
  const problems: string[] = [];
  const lines = source.split('\n');
  lines.forEach((raw, i) => {
    const at = `${file}:${i + 1}`;
    // Code only: comments may name the functions.
    if (/^\s*(\*|\/\*|\/\/)/.test(raw)) return;
    const line = raw.replace(/\s\/\/.*$/, '');
    for (const m of line.matchAll(/(?<!function\s)\bwithSystemScope\(\s*([^,)]*)/g)) check(at, m[1]!.trim());
    for (const m of line.matchAll(/(?<!function\s)\bforEachOrganization\(\s*[^,]+,\s*([^,)]*)/g)) check(at, m[1]!.trim());
  });
  function check(at: string, arg: string) {
    const lit = /^(['"])([^'"]+)\1$/.exec(arg);
    if (!lit) {
      if (!COMPUTED_REASON_FILES.includes(file)) problems.push(`${at}: the system-scope reason must be a string literal (got ${arg || 'nothing'})`);
      return;
    }
    const reason = SYSTEM_SCOPE_REASONS[lit[2]!];
    if (!reason) problems.push(`${at}: '${lit[2]}' is not a registered system-scope reason (db/system-scope-registry.ts)`);
    else if (!reason.files.includes(file)) problems.push(`${at}: '${lit[2]}' is not allowed in ${file} (db/system-scope-registry.ts)`);
  }
  return problems;
}
