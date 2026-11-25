/**
 * Imports a new version of a signed site list (OK-1001, OK-208) from a UT1 `domains` file,
 * as rd_platform. Openkin's additions are added and anything that would block a protected
 * resource is dropped (`modules/lists`).
 *
 *   pnpm --filter @openkin/api lists:import -- social ./social_networks/domains --source "UT1 2026-11-25 (dsi.ut-capitole.fr)"
 *
 * `--source` says where the file came from (a UT1 download date, or a pinned mirror commit).
 * `--force` accepts a list that shrank by more than half.
 *
 * ponytail: an operator CLI without the two-person approval, audit and alert that architecture
 * T5 asks for on global-table writes; move it behind /platform when lists are curated there.
 */
import { readFileSync } from 'node:fs';
import { SIGNED_LISTS, type SignedListName } from '@openkin/contracts';
import { loadConfig } from '../config';
import { createPool, many, withTx } from '../db/pool';
import { importList, parseDomains } from '../modules/lists';

const args = process.argv.slice(2).filter((a) => a !== '--');
const force = args.includes('--force');
const s = args.indexOf('--source');
const source = s >= 0 ? args[s + 1] : undefined;
const [list, file] = args.filter((a, i) => !a.startsWith('--') && i !== s + 1);
if (!SIGNED_LISTS.includes(list as SignedListName) || !file || !source) {
  console.error(`usage: import-list <${SIGNED_LISTS.join('|')}> <domains file> --source "<where it came from>" [--force]`);
  process.exit(2);
}
const { domains, rejected } = parseDomains(readFileSync(file, 'utf8'));
if (domains.length === 0) {
  // An empty or failed download must never publish a list of Openkin's additions alone.
  console.error(`${file}: no domains; check the download`);
  process.exit(1);
}
const pool = createPool(loadConfig().platformDatabaseUrl);
try {
  const r = await withTx(pool, (q) => importList(q, list as SignedListName, domains, source, { force }));
  // Over-blocking check: imported sites the category map files under another category. The map
  // has no gambling category: for gambling, `games` stands in, so a game site listed is flagged.
  const mapped = list === 'social' ? 'social' : 'games';
  const other = await many<{ key: string; category: string }>(
    pool,
    `SELECT key, category FROM category_map WHERE key_type = 'domain' AND category <> $2 AND key = ANY($1) ORDER BY key`,
    [r.domains, mapped],
  );
  console.log(`${list} version ${r.version}: ${r.count} domains (${rejected} lines skipped)`);
  if (r.droppedProtected.length) console.log(`dropped, would block a protected resource: ${r.droppedProtected.join(', ')}`);
  if (other.length) console.log(`check, mapped to a category other than ${mapped}: ${other.map((o) => `${o.key} (${o.category})`).join(', ')}`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
