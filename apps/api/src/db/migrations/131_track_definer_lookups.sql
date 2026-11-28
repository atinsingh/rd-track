-- ADR-0019 (one backend for Track and Openkin), on ADR-0014's fail-closed tenancy.
--
-- Track checked uniqueness across organizations by running a query in the system scope from
-- inside a request (existsAnywhere). Under ADR-0014 the request role cannot see '*', so these
-- checks would silently find nothing and let duplicates through. Each is now a definer
-- function answering yes or no, nothing else, like rd_email_exists (migration 035).

-- SSO (Track slice 6a): a verified domain belongs to one organization. p_except_org, when
-- given, leaves out the caller's own organization.
CREATE FUNCTION rd_sso_domain_taken(p_domain text, p_except_org uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sso_domains
    WHERE domain = p_domain AND verified_at IS NOT NULL
      AND (p_except_org IS NULL OR organization_id <> p_except_org)
  )
$$;

-- Client portal (Track): a contact's email signs in to one portal at a time.
CREATE FUNCTION rd_client_contact_email_exists(p_email text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT EXISTS (SELECT 1 FROM public.client_contacts WHERE lower(email) = lower(p_email) AND revoked_at IS NULL)
$$;

-- Track's own credentials, found by their hash before any organization is known, like
-- rd_auth_session (migration 035). Each returns only the credential's organization and identity;
-- the caller then works in that organization's scope (entitlement, last_used_at, audit).

-- An API token (Track F5).
CREATE FUNCTION rd_auth_api_token(p_token_hash text, p_now timestamptz)
RETURNS TABLE (id uuid, name text, kind text, scopes text[], organization_id uuid, user_id uuid, org_role text, display_name text, last_used_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT t.id, t.name, t.kind, t.scopes::text[], t.organization_id, t.user_id, u.org_role, u.display_name, t.last_used_at
  FROM public.api_tokens t JOIN public.users u ON u.id = t.user_id
  WHERE t.token_hash = p_token_hash AND t.revoked_at IS NULL AND t.expires_at > p_now AND u.status = 'active'
$$;

-- A directory (SCIM) token (Track slice 6b).
CREATE FUNCTION rd_auth_scim_token(p_token_hash text)
RETURNS TABLE (id uuid, organization_id uuid, last_used_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT id, organization_id, last_used_at FROM public.scim_tokens WHERE token_hash = p_token_hash AND revoked_at IS NULL
$$;

-- A client portal session cookie (Track F9).
CREATE FUNCTION rd_auth_client_session(p_token_hash text, p_now timestamptz)
RETURNS TABLE (contact_id uuid, client_id uuid, organization_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT c.id, c.client_id, c.organization_id, c.display_name
  FROM public.client_sessions s JOIN public.client_contacts c ON c.id = s.contact_id JOIN public.clients cl ON cl.id = c.client_id
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > p_now AND c.revoked_at IS NULL AND NOT cl.archived
$$;

-- SSO sign-in (Track slice 6a) starts before any organization is known.
-- A verified domain → its organization.
CREATE FUNCTION rd_sso_domain_org(p_domain text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT organization_id FROM public.sso_domains WHERE domain = lower(p_domain) AND verified_at IS NOT NULL
$$;

-- A sign-in in flight (its state hash) → its organization. The caller then consumes it in scope.
CREATE FUNCTION rd_sso_state_org(p_state_hash text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT organization_id FROM public.sso_login_states WHERE state_hash = p_state_hash
$$;

-- Client portal sign-in (Track F9): the contact's organization, by address or by link. A
-- contact's address is in use in one portal at a time (rd_client_contact_email_exists).
CREATE FUNCTION rd_client_contact_org(p_email text, p_link_hash text, p_now timestamptz)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT organization_id FROM public.client_contacts
  WHERE revoked_at IS NULL
    AND ((p_email IS NOT NULL AND lower(email) = lower(p_email))
      OR (p_link_hash IS NOT NULL AND link_token_hash = p_link_hash AND link_expires_at > p_now))
  LIMIT 1
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rd_sso_domain_taken(text, uuid)', 'rd_client_contact_email_exists(text)', 'rd_auth_api_token(text, timestamptz)', 'rd_auth_scim_token(text)', 'rd_auth_client_session(text, timestamptz)', 'rd_sso_domain_org(text)', 'rd_sso_state_org(text)', 'rd_client_contact_org(text, text, timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO rd_system', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rd_app, rd_platform, rd_system', f);
  END LOOP;
END $$;
