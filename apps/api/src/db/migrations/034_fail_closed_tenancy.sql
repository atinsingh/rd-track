-- OK-101a (ADR-0014): fail-closed tenant scope.
--
-- Three roles, none SUPERUSER or BYPASSRLS and none owning a table: the API connects as
-- rd_app, platform work as rd_platform, and the worker as rd_system. Every request starts in
-- NO_SCOPE ('none'), which matches nothing. The system scope '*' now matches rows only for
-- rd_system: code running as rd_app or rd_platform that asks for '*' sees 0 rows.
--
-- The roles are normally created by infra/terraform/modules/ecs/db-role.mjs before migrations
-- run; this creates them (without LOGIN) where they are missing, e.g. a fresh dev database.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['rd_app', 'rd_platform', 'rd_system'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOSUPERUSER NOBYPASSRLS', r);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION rd_org_visible(org uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN current_setting('rd.org_id', true) = '*' THEN current_user = 'rd_system'
    WHEN current_setting('rd.org_id', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN org = current_setting('rd.org_id', true)::uuid
    ELSE false
  END
$$;

-- Grants live in the migrations (not in db-role.mjs), so a later migration can narrow them
-- (OK-103: rd_app reads global tables only).
GRANT USAGE ON SCHEMA public TO rd_app, rd_platform, rd_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rd_app, rd_platform, rd_system;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rd_app, rd_platform, rd_system;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rd_app, rd_platform, rd_system;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO rd_app, rd_platform, rd_system;
