-- v1.2 code review fixes for OK-163a (04-code-review1-v1.2 CR1v-1; 04-code-review2-v1.2 CR2v-1,
-- CR2v-3; architecture §16.1, §6.6; ADR-0016).
--
-- Rollback: DROP TRIGGER child_profiles_protection_until ON child_profiles; DROP FUNCTION
-- child_profiles_protection_until(); ALTER TABLE child_profiles DROP COLUMN protection_until;
-- ALTER TABLE devices DROP COLUMN protection_state, protection_reason, protection_until.
--
-- `devices` and `child_profiles` are inherited, populated Track tables (README "Locks"): the
-- columns come with no default (a catalogue change, no rewrite) and their CHECKs `NOT VALID`;
-- 054 validates them. Nothing is backfilled: a NULL `child_profiles.protection_until` is read as
-- the date its birth month gives (below and in the signed rules), which is what the first issue
-- would have stored.

-- ── CR1v-1 (AC1, RC14-3): the heartbeat's effective protection {state, reason} ──
-- Filled by the heartbeat (OK-129). No default: NULL means "not reported yet", never "off".
ALTER TABLE devices ADD COLUMN protection_state text;
ALTER TABLE devices ADD COLUMN protection_reason text;
ALTER TABLE devices ADD CONSTRAINT devices_protection_state_check CHECK (protection_state IN ('on', 'off', 'unsupported')) NOT VALID;
ALTER TABLE devices ADD CONSTRAINT devices_protection_reason_check CHECK (protection_reason ~ '^[a-z_]{1,40}$') NOT VALID;

-- ── CR2v-1 (RK-20): protection_until is monotonic, it never moves later ──
-- Set when the child is created (the first issue) from the birth month: the first day of the
-- month of the 18th birthday. An edit of the birth date may move it earlier, never later — as
-- 047 does for the teen boundary — so a parent can't stretch protection onto an adult.
ALTER TABLE child_profiles ADD COLUMN protection_until date;
CREATE FUNCTION child_profiles_protection_until() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  computed date := make_date(NEW.birth_year + 18, NEW.birth_month, 1);
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.protection_until := least(NEW.protection_until, computed);
  ELSE
    NEW.protection_until := least(coalesce(OLD.protection_until, make_date(OLD.birth_year + 18, OLD.birth_month, 1)), computed);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER child_profiles_protection_until BEFORE INSERT OR UPDATE ON child_profiles
  FOR EACH ROW EXECUTE FUNCTION child_profiles_protection_until();

-- The device's own copy, stamped when it is ended (CR2v-3): its signed lifecycle-only `ended`
-- still carries the date after the child's profile is gone.
ALTER TABLE devices ADD COLUMN protection_until date;

-- ── CR1v-4 / CR2v-10: the co-parent's removal-protection notices have their own templates ──
-- `notifications` is a populated Track table: the CHECK is replaced NOT VALID (054 validates).
-- The family guard also accepts a variant key (`notify.family.<template>.on|off.title`), still a
-- catalogue key and never text (FR-39).
-- Rollback (this part): re-create the CHECK and the guard as in 040 and 045.
ALTER TABLE notifications DROP CONSTRAINT notifications_email_template_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_email_template_check
  CHECK (email_template IN ('new_request', 'needs_attention', 'account_security', 'consent_status', 'removal_protection_changed', 'removal_code_viewed')) NOT VALID;
CREATE OR REPLACE FUNCTION notifications_family_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  org_kind text;
BEGIN
  SELECT kind INTO org_kind FROM public.organizations WHERE id = NEW.organization_id;
  IF NOT FOUND OR (org_kind = 'family' AND (
       NEW.email_template IS NULL
       OR NEW.title !~ '^notify\.family\.[a-z_]+(\.(on|off))?\.title$'
       OR NEW.body !~ '^notify\.family\.[a-z_]+(\.(on|off))?\.body$'
       OR NEW.ref_type IS NULL OR NEW.ref_id IS NULL)) THEN
    RAISE EXCEPTION 'family_notification_text';
  END IF;
  RETURN NEW;
END $$;
