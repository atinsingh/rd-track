-- OK-104 (ADR-0013, ADR-0006): ISO jurisdictions, the one tier boundary, child CHECKs.

-- Rules per place, with a fallback chain (CA-QC → CA → ZZ, FR → EU → ZZ). A NULL field
-- inherits from the parent. Global: rd_app reads it; writes only through /platform with
-- two-person approval (E4).
CREATE TABLE jurisdiction_rules (
  code               text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'),
  parent_code        text REFERENCES jurisdiction_rules (code),
  teen_age           integer CHECK (teen_age BETWEEN 10 AND 17),
  vpc_methods        jsonb,
  youtube_titles     boolean,
  teen_ack_blocking  boolean,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (code <> 'ZZ' OR (parent_code IS NULL AND teen_age IS NOT NULL AND vpc_methods IS NOT NULL AND youtube_titles IS NOT NULL AND teen_ack_blocking IS NOT NULL))
);
INSERT INTO jurisdiction_rules (code, parent_code, teen_age, vpc_methods, youtube_titles, teen_ack_blocking) VALUES
  ('ZZ', NULL, 13, '["stripe_card", "signed_form"]', false, false),
  ('EU', 'ZZ', 13, NULL, NULL, NULL),
  ('CA', 'ZZ', 13, NULL, NULL, NULL),
  ('CA-QC', 'CA', 14, NULL, NULL, NULL),
  ('US', 'ZZ', 13, NULL, NULL, NULL),
  ('GB', 'ZZ', 13, NULL, NULL, NULL),
  ('FR', 'EU', 13, NULL, NULL, NULL),
  ('DE', 'EU', 13, NULL, NULL, NULL);
REVOKE ALL ON jurisdiction_rules FROM rd_app, rd_platform, rd_system;
GRANT SELECT ON jurisdiction_rules TO rd_app, rd_platform, rd_system;

-- The teen age for a code, walking its fallback chain; an unlisted code gets the ZZ default.
CREATE FUNCTION jurisdiction_teen_age(p_code text) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  WITH RECURSIVE chain(code, parent_code, teen_age, depth) AS (
    SELECT code, parent_code, teen_age, 0 FROM public.jurisdiction_rules WHERE code = p_code
    UNION ALL
    SELECT j.code, j.parent_code, j.teen_age, c.depth + 1 FROM public.jurisdiction_rules j JOIN chain c ON j.code = c.parent_code WHERE c.depth < 8
  )
  SELECT coalesce((SELECT teen_age FROM chain WHERE teen_age IS NOT NULL ORDER BY depth LIMIT 1),
                  (SELECT teen_age FROM public.jurisdiction_rules WHERE code = 'ZZ'))
$$;

-- child_profiles: the region enum becomes an ISO jurisdiction, and the tier boundary is stored.
ALTER TABLE child_profiles ADD COLUMN jurisdiction text;
ALTER TABLE child_profiles ADD COLUMN category_tier_from date;

-- The one tier implementation (ADR-0006 amendment): the first day of the month the child
-- reaches the teen age of their jurisdiction. Compared with the local date in the child's
-- timezone by visibility.tierAt, the database trigger and ChildDTO.teen. Kept in step here on
-- every insert and every edit of the birth month or the jurisdiction.
CREATE FUNCTION child_profiles_tier_from() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.category_tier_from := make_date(NEW.birth_year + public.jurisdiction_teen_age(NEW.jurisdiction), NEW.birth_month, 1);
  RETURN NEW;
END $$;
CREATE TRIGGER child_profiles_tier_from BEFORE INSERT OR UPDATE OF birth_year, birth_month, jurisdiction ON child_profiles
  FOR EACH ROW EXECUTE FUNCTION child_profiles_tier_from();

-- Data (as rd_system: RLS applies to the migration owner outside development).
SET LOCAL ROLE rd_system;
SELECT set_config('rd.org_id', '*', true);
-- Setting the jurisdiction fires the trigger, which stores each child's tier boundary.
UPDATE child_profiles SET jurisdiction = CASE region WHEN 'OTHER' THEN 'ZZ' ELSE region END;
-- ADR-0013: a child never signs in and is never Track-tracked.
UPDATE users SET tracking_enabled = false, password_hash = NULL WHERE org_role = 'child' AND (tracking_enabled OR password_hash IS NOT NULL);
RESET ROLE;


ALTER TABLE child_profiles ALTER COLUMN jurisdiction SET NOT NULL;
ALTER TABLE child_profiles ALTER COLUMN category_tier_from SET NOT NULL;
ALTER TABLE child_profiles ADD CONSTRAINT child_profiles_jurisdiction_format CHECK (jurisdiction ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$');
ALTER TABLE child_profiles ADD CONSTRAINT child_profiles_jurisdiction_fkey FOREIGN KEY (jurisdiction) REFERENCES jurisdiction_rules (code);
ALTER TABLE child_profiles DROP COLUMN region;

ALTER TABLE users ADD CONSTRAINT users_child_no_login_no_tracking
  CHECK (org_role <> 'child' OR (password_hash IS NULL AND tracking_enabled = false));

-- REC-5: where the family's data lives, read into the request context.
ALTER TABLE organizations ADD COLUMN data_region text NOT NULL DEFAULT 'ca' CHECK (data_region IN ('ca'));
