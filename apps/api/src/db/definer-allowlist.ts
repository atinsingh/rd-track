/**
 * The only SECURITY DEFINER functions the database may hold (OK-101b AC1, RC-5). CI compares
 * this list with `pg_proc`; an extra function fails. Each is owned by `rd_system` and pins
 * `search_path` (RC-6). Reviewed when it changes.
 */
export const DEFINER_ALLOWLIST: readonly { name: string; owner: string; purpose: string }[] = [
  // The seven pre-authentication lookups (ADR-0014, architecture §5.1).
  { name: 'rd_auth_device', owner: 'ADR-0014', purpose: 'device credential → device, user, organization' },
  { name: 'rd_auth_session', owner: 'ADR-0014', purpose: 'session cookie → signed-in user' },
  { name: 'rd_login_lookup', owner: 'ADR-0014', purpose: 'email → what the password check needs' },
  { name: 'rd_email_exists', owner: 'ADR-0014', purpose: 'global email uniqueness, yes/no' },
  { name: 'rd_link_request', owner: 'ADR-0014', purpose: 'device link request poll (pre-auth)' },
  { name: 'rd_stripe_org', owner: 'ADR-0014', purpose: 'Stripe customer → organization' },
  { name: 'rd_uninstall_nonce', owner: 'ADR-0014', purpose: 'extension-uninstall nonce → device' },
  // Audit retention (NFR-9).
  { name: 'rd_audit_purge', owner: 'ADR-0014', purpose: 'delete audit rows older than one year' },
  // Public write path verifiers (OK-155, RC-1), added early for enrollment and emailed links.
  { name: 'rd_enrollment_code', owner: 'OK-155', purpose: 'enrollment code → its one organization' },
  { name: 'rd_auth_token', owner: 'OK-155', purpose: 'emailed single-use link → its one organization' },
  // OK-109a: the pre-auth link request table is behind FORCE RLS; these are its only writers.
  { name: 'rd_link_request_create', owner: 'OK-109a', purpose: 'the app opens a link request (no organization yet)' },
  { name: 'rd_link_request_set', owner: 'OK-109a', purpose: 'link request status change, bound to the approver organization' },
  // The named definer WRITE function for the one public write that needs no organization yet.
  { name: 'rd_signup_create_org', owner: 'OK-155', purpose: 'signup token → consumed, a new organization id' },
  // OK-144a: the one writer of the global erasure_ledger and child_tombstones, in the caller's own family scope.
  { name: 'rd_record_child_erasure', owner: 'OK-144a', purpose: "a removed child of the caller's family → ledger row and certificate id, a teen's tombstones" },
  // OK-139 (S2-14): the one writer of a device's sustained-read row in the global data_access_log, in the caller's family scope.
  // OK-110b as amended by CCc-3 (Batch 2b gate): at approval only the removed-teen tombstone is read;
  // at enrolment the computer ends in another family only on its own signed proof, else the move is held there.
  { name: 'rd_computer_tombstoned', owner: 'OK-110b', purpose: "an approved link request of the caller's family → whether a removed teen's tombstone for its computer is < 90 days" },
  { name: 'rd_computer_moved', owner: 'OK-110b', purpose: "a used link request of the caller's family → another family's device on that computer ended if it signed that it is leaving, else held there (counts only)" },
  // OK-142b as amended by CR2c-5 (Batch 2b gate): the only writers of a held downgrade's delivery and apply (rd_app can't write those columns).
  { name: 'rd_apply_pending_change', owner: 'OK-142b', purpose: "a due, unapplied change of the caller's family → applied in this transaction, the override for its own values only (worker only)" },
  { name: 'rd_deliver_pending_change', owner: 'OK-142b', purpose: "the open change of the caller's family's child whose notice the device showed → delivered, effective 7 days later" },
  { name: 'rd_log_device_read_rate', owner: 'OK-139', purpose: "a device of the caller's family read more than 10 a minute for 5 minutes → one data_access_log row per window" },
  // ADR-0019: Track's cross-organization uniqueness checks, which existsAnywhere did before ADR-0014.
  { name: 'rd_sso_domain_taken', owner: 'ADR-0019', purpose: 'a verified SSO domain belongs to another organization, yes/no' },
  { name: 'rd_client_contact_email_exists', owner: 'ADR-0019', purpose: 'a client portal email is in use anywhere, yes/no' },
  { name: 'rd_auth_api_token', owner: 'ADR-0019', purpose: 'API token (its hash) → the token, its user and organization' },
  { name: 'rd_auth_scim_token', owner: 'ADR-0019', purpose: 'directory token (its hash) → the token and its organization' },
  { name: 'rd_sso_domain_org', owner: 'ADR-0019', purpose: 'verified SSO domain → its organization' },
  { name: 'rd_sso_state_org', owner: 'ADR-0019', purpose: 'SSO sign-in in flight (its state hash) → its organization' },
  { name: 'rd_client_contact_org', owner: 'ADR-0019', purpose: 'client portal address or sign-in link → the contact\'s organization' },
  { name: 'rd_auth_client_session', owner: 'ADR-0019', purpose: 'client portal cookie (its hash) → the contact and its organization' },
];
