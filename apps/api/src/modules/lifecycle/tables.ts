import type { Queryable } from '../../db/pool';
import { toCsv } from '../../lib/csv';
import { AppError } from '../../lib/errors';

const cell = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);

/**
 * Tables that hold a child's data. They are never dumped raw: a family export is built from the
 * visibility builders (`shapeExport`), so the tier rule and the protected list hold (OK-105b,
 * ADR-0006). Any table with a `child_id` or `child_user_id` column is refused too, so a table
 * added later is covered without editing this list.
 */
export const FAMILY_TABLES: readonly string[] = [
  'child_profiles',
  'family_rules',
  'screen_time_days',
  'usage_category_days',
  'usage_app_days',
  'activity_sites',
  'video_views',
  'blocked_attempts',
];

async function isFamilyTable(q: Queryable, table: string): Promise<boolean> {
  if (FAMILY_TABLES.includes(table)) return true;
  const r = await q.query(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name IN ('child_id', 'child_user_id') LIMIT 1`,
    [table],
  );
  return Boolean(r.rowCount);
}

/** Every matching row of a table as CSV with its real column names, minus `drop`. Table names are constants, never input. */
export async function tableCsv(q: Queryable, table: string, where: string, args: unknown[], drop: string[] = []): Promise<{ csv: string; rows: number }> {
  if (await isFamilyTable(q, table)) throw new AppError(500, 'family_table_export_refused', 'family_table_export_refused');
  const r = await q.query(`SELECT * FROM ${table} WHERE ${where} ORDER BY 1`, args);
  const cols = r.fields.map((f) => f.name).filter((c) => !drop.includes(c));
  return { csv: toCsv(cols, r.rows.map((row: Record<string, unknown>) => cols.map((c) => cell(row[c])))), rows: r.rowCount ?? 0 };
}
