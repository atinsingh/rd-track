-- OK-102 (ADR-0014 route audiences): the auth lookups also return the organization's kind, so
-- the auth hook can refuse a family credential on a route outside the family audience before
-- any handler runs, and the reader's locale for the refusal message. Same allow-listed names.
DROP FUNCTION rd_auth_session(text, timestamptz);
CREATE FUNCTION rd_auth_session(p_token_hash text, p_now timestamptz)
RETURNS TABLE (session_id uuid, mfa_verified boolean, user_id uuid, organization_id uuid, org_role text, display_name text, org_kind text, locale text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT s.id, s.mfa_verified, u.id, u.organization_id, u.org_role, u.display_name, o.kind, coalesce(u.locale, o.locale)
  FROM public.user_sessions s JOIN public.users u ON u.id = s.user_id JOIN public.organizations o ON o.id = u.organization_id
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > p_now AND u.status = 'active'
$$;

DROP FUNCTION rd_auth_device(text);
CREATE FUNCTION rd_auth_device(p_credential_hash text)
RETURNS TABLE (device_id uuid, user_id uuid, organization_id uuid, credential_status text, user_status text, org_kind text, locale text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT d.id, d.user_id, d.organization_id, d.credential_status, u.status, o.kind, coalesce(u.locale, o.locale)
  FROM public.devices d JOIN public.users u ON u.id = d.user_id JOIN public.organizations o ON o.id = d.organization_id
  WHERE d.credential_hash = p_credential_hash
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rd_auth_session(text, timestamptz)', 'rd_auth_device(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO rd_system', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rd_app, rd_platform, rd_system', f);
  END LOOP;
END $$;
