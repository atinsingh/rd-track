-- OK-101a/OK-101b (ADR-0014, architecture §5.1): the pre-authentication lookups.
--
-- A public route never gets a tenant scope. What it must find before anyone is signed in
-- goes through these SECURITY DEFINER functions, each returning the fewest columns it can.
-- They are owned by rd_system (the only role for which '*' matches rows) and pin both
-- `search_path` and the scope '*' for their own body only (RC-6); the caller's scope is
-- untouched. CI asserts the set of definer functions equals the allow-list (OK-101b).

-- The extension-uninstall signal (FR-38) finds its device by a nonce hash; E2 writes it.
ALTER TABLE devices ADD COLUMN uninstall_nonce_hash text;
CREATE UNIQUE INDEX devices_uninstall_nonce ON devices (uninstall_nonce_hash) WHERE uninstall_nonce_hash IS NOT NULL;

-- A session cookie (its hash) → the signed-in user.
CREATE FUNCTION rd_auth_session(p_token_hash text, p_now timestamptz)
RETURNS TABLE (session_id uuid, mfa_verified boolean, user_id uuid, organization_id uuid, org_role text, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT s.id, s.mfa_verified, u.id, u.organization_id, u.org_role, u.display_name
  FROM public.user_sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > p_now AND u.status = 'active'
$$;

-- A device credential (its hash) → the device, its user and organization.
CREATE FUNCTION rd_auth_device(p_credential_hash text)
RETURNS TABLE (device_id uuid, user_id uuid, organization_id uuid, credential_status text, user_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT d.id, d.user_id, d.organization_id, d.credential_status, u.status
  FROM public.devices d JOIN public.users u ON u.id = d.user_id
  WHERE d.credential_hash = p_credential_hash
$$;

-- Sign-in by email → what the password check needs, nothing else.
CREATE FUNCTION rd_login_lookup(p_email text)
RETURNS TABLE (user_id uuid, organization_id uuid, password_hash text, org_role text, status text, mfa_enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT u.id, u.organization_id, u.password_hash, u.org_role, u.status, u.mfa_enabled
  FROM public.users u WHERE lower(u.email) = lower(p_email)
$$;

-- Global email uniqueness (replaces existsAnywhere): yes or no, nothing else.
CREATE FUNCTION rd_email_exists(p_email text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users WHERE lower(email) = lower(p_email))
$$;

-- The app's poll of a connection request (pre-auth). Locks the row for the caller's transaction.
CREATE FUNCTION rd_link_request(p_id uuid)
RETURNS TABLE (id uuid, secret_hash text, user_code text, device_name text, os text, status text,
               organization_id uuid, user_id uuid, approved_by uuid, expires_at timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT r.id, r.secret_hash, r.user_code, r.device_name, r.os, r.status, r.organization_id, r.user_id, r.approved_by, r.expires_at
  FROM public.device_link_requests r WHERE r.id = p_id FOR UPDATE
$$;

-- A Stripe customer → its organization (the webhook's signature is checked before this).
CREATE FUNCTION rd_stripe_org(p_customer text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT organization_id FROM public.subscriptions WHERE provider_customer_id = p_customer LIMIT 1
$$;

-- The extension-uninstall nonce (its hash) → the device and its organization.
CREATE FUNCTION rd_uninstall_nonce(p_nonce_hash text)
RETURNS TABLE (device_id uuid, organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT d.id, d.organization_id FROM public.devices d WHERE d.uninstall_nonce_hash = p_nonce_hash AND d.credential_status = 'active'
$$;

-- OK-155 public write path (early, needed by enrollment under fail-closed tenancy): verifies
-- an enrollment code (its hash) and returns exactly one organization, or nothing.
CREATE FUNCTION rd_enrollment_code(p_code_hash text, p_now timestamptz)
RETURNS TABLE (code_id uuid, organization_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT c.id, c.organization_id, c.user_id FROM public.enrollment_codes c
  WHERE c.code_hash = p_code_hash AND c.used_at IS NULL AND c.expires_at > p_now
$$;

-- OK-155 public write path (early): an emailed single-use link (invite, password reset, email
-- change), by its hash, still valid → its one organization and user, or nothing.
CREATE FUNCTION rd_auth_token(p_token_hash text, p_purpose text, p_now timestamptz)
RETURNS TABLE (organization_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT t.organization_id, t.user_id FROM public.auth_tokens t
  WHERE t.token_hash = p_token_hash AND t.purpose = p_purpose AND t.used_at IS NULL AND t.expires_at > p_now
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'rd_auth_session(text, timestamptz)', 'rd_auth_device(text)', 'rd_login_lookup(text)', 'rd_email_exists(text)',
    'rd_link_request(uuid)', 'rd_stripe_org(text)', 'rd_uninstall_nonce(text)', 'rd_enrollment_code(text, timestamptz)',
    'rd_auth_token(text, text, timestamptz)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO rd_system', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rd_app, rd_platform, rd_system', f);
  END LOOP;
END $$;
