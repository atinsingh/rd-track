-- OK-107 (FR-39, NFR-4, ADR-0009 amendment, architecture §5.6): family notifications store a
-- template key and a reference, never text, and are emailed only from the template.
ALTER TABLE notifications ADD COLUMN email_template text
  CHECK (email_template IN ('new_request', 'needs_attention', 'account_security', 'consent_status'));
ALTER TABLE notifications ADD COLUMN ref_type text CHECK (ref_type ~ '^[a-z_]{1,40}$');
ALTER TABLE notifications ADD COLUMN ref_id uuid;
-- A family row the worker refused to email (no template): counted and alarmed (OK-151).
ALTER TABLE notifications ADD COLUMN email_refused boolean NOT NULL DEFAULT false;

-- A CHECK cannot see the organization's kind, so this guard is a trigger: a family
-- organization's row must carry a template and generic catalogue keys as title and body.
CREATE FUNCTION notifications_family_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (SELECT kind FROM public.organizations WHERE id = NEW.organization_id) = 'family' AND (
       NEW.email_template IS NULL
       OR NEW.title !~ '^notify\.family\.[a-z_]+\.title$'
       OR NEW.body !~ '^notify\.family\.[a-z_]+\.body$'
       OR NEW.ref_type IS NULL OR NEW.ref_id IS NULL) THEN
    RAISE EXCEPTION 'family_notification_text';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notifications_family_guard BEFORE INSERT OR UPDATE OF title, body, email_template, ref_type, ref_id ON notifications
  FOR EACH ROW EXECUTE FUNCTION notifications_family_guard();
