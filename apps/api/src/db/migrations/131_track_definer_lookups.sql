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

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rd_sso_domain_taken(text, uuid)', 'rd_client_contact_email_exists(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO rd_system', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rd_app, rd_platform, rd_system', f);
  END LOOP;
END $$;
