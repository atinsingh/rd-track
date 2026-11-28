/**
 * What Postgres may write to its log (OK-151 AC2, NFR-23; architecture §9): statements as text
 * with `$n` placeholders only — never a bind parameter, on success or on error — and errors
 * without DETAIL, HINT, QUERY or CONTEXT (`terse`), since a DETAIL repeats the values of a
 * duplicate key or a failed check (a child's site, a note). The Terraform parameter group
 * (`infra/terraform/modules/database`) sets exactly these; the log-scrubbing test applies them to
 * its database and greps the server log for the seeded child data.
 */
export const POSTGRES_LOG_SETTINGS: Readonly<Record<string, string>> = {
  log_statement: 'none',
  log_parameter_max_length: '0',
  log_parameter_max_length_on_error: '0',
  log_error_verbosity: 'terse',
};
