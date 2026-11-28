-- OK-105b (ADR-0006, ADR-0012, RC-10): the database refuses what the API must never store.
--
-- BEFORE INSERT OR UPDATE on the detail tables (and blocked_attempts unless target = '*'):
-- - `teen_detail_forbidden` when the child is in the category tier: the child's local date
--   (their timezone) has reached `child_profiles.category_tier_from`, the same stored boundary
--   visibility.tierAt reads;
-- - `protected_resource` when the domain or app is on the protected list of the child's
--   jurisdiction chain (any age).
-- The message is exactly the code: no domain, app, child id or other value in MESSAGE, DETAIL
-- or HINT. The usage module catches either per row and counts db_trigger_violations_total.

CREATE FUNCTION jurisdiction_chain(p_code text) RETURNS SETOF text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  WITH RECURSIVE chain(code, parent_code, depth) AS (
    SELECT code, parent_code, 0 FROM public.jurisdiction_rules
    WHERE code = coalesce((SELECT code FROM public.jurisdiction_rules WHERE code = p_code), 'ZZ')
    UNION ALL
    SELECT j.code, j.parent_code, c.depth + 1 FROM public.jurisdiction_rules j JOIN chain c ON j.code = c.parent_code WHERE c.depth < 8
  )
  SELECT code FROM chain
$$;

CREATE FUNCTION family_assert_detail_allowed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  row_json jsonb := to_jsonb(NEW);
  tier_from date;
  tz text;
  juris text;
  probe text;
BEGIN
  IF TG_TABLE_NAME = 'blocked_attempts' AND row_json ->> 'target' = '*' THEN
    RETURN NEW;
  END IF;
  SELECT c.category_tier_from, coalesce(u.timezone, 'UTC'), c.jurisdiction INTO tier_from, tz, juris
  FROM public.child_profiles c JOIN public.users u ON u.id = c.user_id
  WHERE c.user_id = NEW.child_id;
  IF tier_from IS NOT NULL AND (now() AT TIME ZONE tz)::date >= tier_from THEN
    RAISE EXCEPTION 'teen_detail_forbidden';
  END IF;
  probe := lower(coalesce(row_json ->> 'domain', row_json ->> 'app_id', row_json ->> 'target'));
  IF probe IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.protected_resources p
    WHERE p.jurisdiction IN (SELECT public.jurisdiction_chain(juris))
      AND ((p.domain IS NOT NULL AND (probe = p.domain OR probe LIKE '%.' || p.domain)) OR (p.app_id IS NOT NULL AND probe = lower(p.app_id)))
  ) THEN
    RAISE EXCEPTION 'protected_resource';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts'] LOOP
    EXECUTE format('CREATE TRIGGER family_detail_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION family_assert_detail_allowed()', t);
  END LOOP;
END $$;
