-- OK-159: the family email guard asks whether an address belongs to a member of a family
-- organization. rd_login_lookup (allow-listed) also returns the organization's kind, so no new
-- definer function is needed.
DROP FUNCTION rd_login_lookup(text);
CREATE FUNCTION rd_login_lookup(p_email text)
RETURNS TABLE (user_id uuid, organization_id uuid, password_hash text, org_role text, status text, mfa_enabled boolean, org_kind text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT u.id, u.organization_id, u.password_hash, u.org_role, u.status, u.mfa_enabled, o.kind
  FROM public.users u JOIN public.organizations o ON o.id = u.organization_id WHERE lower(u.email) = lower(trim(p_email))
$$;
ALTER FUNCTION rd_login_lookup(text) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_login_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_login_lookup(text) TO rd_app, rd_platform, rd_system;
