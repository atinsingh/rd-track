-- OK-101b: audit retention (NFR-9, architecture §4.4) through one allow-listed definer function.
-- The append-only trigger now honours the purge flag only for rd_system (the worker, and this
-- function's owner): any other role setting `rd.allow_audit_purge` itself is still refused.
CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  -- Tenant offboarding (organizations.purge) and rd_audit_purge set this flag, as rd_system.
  -- session_user: a cascade from deleting an organization runs as the table owner.
  IF TG_OP = 'DELETE' AND current_setting('rd.allow_audit_purge', true) = 'on' AND 'rd_system' IN (current_user, session_user) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only';
END $$ LANGUAGE plpgsql;

-- Deletes audit rows older than one year, every family, and records how many in its own row.
CREATE FUNCTION rd_audit_purge()
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public SET rd.org_id = '*' SET rd.allow_audit_purge = 'on' AS $$
DECLARE n integer;
BEGIN
  DELETE FROM public.audit_logs WHERE created_at < now() - interval '1 year';
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.audit_logs (organization_id, actor_type, action, result, metadata)
  VALUES (NULL, 'system', 'audit.purged', 'success', jsonb_build_object('rows', n));
  RETURN n;
END $$;
ALTER FUNCTION rd_audit_purge() OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_audit_purge() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_audit_purge() TO rd_system;
