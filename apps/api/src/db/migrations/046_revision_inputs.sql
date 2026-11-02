-- CR1-4 / CR2-2 / counsel F1: every input of the signed family-rules payload bumps the
-- family's policy revision (the device orders documents by (revision, issued_at)).
--
-- 1. A child reaching the category tier changes the payload with no write: the hourly system
--    job `family.teen_switch` bumps the family once per boundary and records it here.
ALTER TABLE child_profiles ADD COLUMN tier_revision_from date;

-- 2. The protected list is global: an edit bumps every family and wakes their devices. Only
--    the system scope can see every family, so an edit anywhere else is refused rather than
--    silently bumping no one (protected-list edits run as rd_system in '*', or as a superuser
--    in development; see migrations/README.md).
CREATE FUNCTION protected_resources_bump_revisions() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  r record;
BEGIN
  IF NOT ((current_user = 'rd_system' AND current_setting('rd.org_id', true) = '*')
          OR (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user)) THEN
    RAISE EXCEPTION 'protected_list_edit_needs_system_scope';
  END IF;
  FOR r IN UPDATE public.organizations SET policy_revision = policy_revision + 1 WHERE kind = 'family' RETURNING id, policy_revision LOOP
    PERFORM pg_notify('rules_changed', r.id || ':' || r.policy_revision);
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER protected_resources_bump_revisions AFTER INSERT OR UPDATE OR DELETE ON protected_resources
  FOR EACH STATEMENT EXECUTE FUNCTION protected_resources_bump_revisions();
