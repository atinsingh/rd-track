-- Counsel F2 / CR2-9: the teen boundary is monotonic per child. Once the child's local date
-- (their timezone) has reached `category_tier_from`, an edit of the birth year, birth month or
-- jurisdiction may move the boundary earlier but never later: a teen never goes back to the
-- detail tier through an edit. A downgrade is OK-142a's explicit pending change, which will
-- add its own override here; nothing else may. A boundary not yet reached moves freely.
CREATE OR REPLACE FUNCTION child_profiles_tier_from() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  tz text;
BEGIN
  NEW.category_tier_from := make_date(NEW.birth_year + public.jurisdiction_teen_age(NEW.jurisdiction), NEW.birth_month, 1);
  IF TG_OP = 'UPDATE' AND NEW.category_tier_from > OLD.category_tier_from THEN
    SELECT coalesce(u.timezone, 'UTC') INTO tz FROM public.users u WHERE u.id = NEW.user_id;
    -- Fail closed: a child whose timezone can't be read counts as having reached it.
    IF tz IS NULL OR (now() AT TIME ZONE tz)::date >= OLD.category_tier_from THEN
      NEW.category_tier_from := OLD.category_tier_from;
    END IF;
  END IF;
  RETURN NEW;
END $$;
