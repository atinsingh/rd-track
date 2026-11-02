-- CR1-1 / CR2-1 / counsel F3: one normal form for domains and app ids, in the database too.
--
-- The API normalises with @openkin/contracts `normalizeDomain` / `normalizeAppId` (lower case,
-- no trailing dot, IDN as A-labels, never a scheme, port, path, query or fragment). Here:
-- 1. `rd_host_of(text)`: the lenient SQL twin of `hostOf` (matching only). The guard trigger
--    compares the host of what is written, so `kidshelpphone.ca/chat`, `KidsHelpPhone.ca.`,
--    `kidshelpphone.ca:443` or `https://kidshelpphone.ca` all match the help line. (SQL has no
--    IDNA; a U-label can't get past the CHECKs below, so only A-labels are ever compared.)
-- 2. CHECKs: a stored domain or blocked site target is a canonical host, a stored app id or
--    app target is a canonical app id. BEFORE triggers run first, so a protected near-miss is
--    refused as `protected_resource`; any other non-canonical value as a CHECK violation.
-- 3. CR2-11: the guard fails closed when it cannot see the child (it used to skip the checks).
--
-- Locking: these tables are family-only and empty in production (no family has been
-- onboarded); see migrations/README.md "Locks" for the rule on populated tables.

CREATE FUNCTION rd_host_of(p text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT nullif(rtrim(regexp_replace(regexp_replace(split_part(split_part(split_part(split_part(
           regexp_replace(lower(btrim(p)), '^[a-z][a-z0-9+.-]*://', ''), '/', 1), '?', 1), '#', 1), '\', 1),
           '^.*@', ''), ':[0-9]*$', ''), '.'), '')
$$;

CREATE FUNCTION rd_app_id_of(p text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT nullif(lower(btrim(p)), '')
$$;

CREATE OR REPLACE FUNCTION family_assert_detail_allowed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  row_json jsonb := to_jsonb(NEW);
  tier_from date;
  tz text;
  juris text;
  host text;
  app text;
BEGIN
  IF TG_TABLE_NAME = 'blocked_attempts' AND row_json ->> 'target' = '*' THEN
    RETURN NEW;
  END IF;
  SELECT c.category_tier_from, coalesce(u.timezone, 'UTC'), c.jurisdiction INTO tier_from, tz, juris
  FROM public.child_profiles c JOIN public.users u ON u.id = c.user_id
  WHERE c.user_id = NEW.child_id;
  -- Fail closed (CR2-11): a child the writer can't see is treated as a teen.
  IF NOT FOUND OR tier_from IS NULL OR (now() AT TIME ZONE tz)::date >= tier_from THEN
    RAISE EXCEPTION 'teen_detail_forbidden';
  END IF;
  IF TG_TABLE_NAME = 'activity_sites' OR (TG_TABLE_NAME = 'blocked_attempts' AND row_json ->> 'kind' = 'site') THEN
    host := public.rd_host_of(coalesce(row_json ->> 'domain', row_json ->> 'target'));
  ELSIF TG_TABLE_NAME = 'usage_app_days' OR TG_TABLE_NAME = 'blocked_attempts' THEN
    app := public.rd_app_id_of(coalesce(row_json ->> 'app_id', row_json ->> 'target'));
  END IF;
  IF (host IS NOT NULL OR app IS NOT NULL) AND EXISTS (
    SELECT 1 FROM public.protected_resources p
    WHERE p.jurisdiction IN (SELECT public.jurisdiction_chain(juris))
      AND ((host IS NOT NULL AND p.domain IS NOT NULL AND (host = p.domain OR host LIKE '%.' || p.domain))
        OR (app IS NOT NULL AND p.app_id IS NOT NULL AND app = lower(p.app_id)))
  ) THEN
    RAISE EXCEPTION 'protected_resource';
  END IF;
  RETURN NEW;
END $$;

-- Canonical forms (the same regular expressions as packages/contracts/src/targets.ts).
ALTER TABLE activity_sites ADD CONSTRAINT activity_sites_domain_canonical
  CHECK (domain ~ '^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$');
ALTER TABLE usage_app_days ADD CONSTRAINT usage_app_days_app_id_canonical
  CHECK (app_id ~ '^[a-z0-9](?:[a-z0-9._+ -]{0,198}[a-z0-9._+-])?$');
ALTER TABLE blocked_attempts ADD CONSTRAINT blocked_attempts_target_canonical
  CHECK (target = '*'
    OR (kind = 'site' AND target ~ '^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$')
    OR (kind = 'app' AND target ~ '^[a-z0-9](?:[a-z0-9._+ -]{0,198}[a-z0-9._+-])?$'));
ALTER TABLE protected_resources DROP CONSTRAINT protected_resources_domain_check;
ALTER TABLE protected_resources ADD CONSTRAINT protected_resources_domain_canonical
  CHECK (domain ~ '^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$');
ALTER TABLE protected_resources ADD CONSTRAINT protected_resources_app_id_canonical
  CHECK (app_id ~ '^[a-z0-9](?:[a-z0-9._+ -]{0,198}[a-z0-9._+-])?$');

-- CR2-11: the notification guard fails closed when the organization row isn't visible.
CREATE OR REPLACE FUNCTION notifications_family_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  org_kind text;
BEGIN
  SELECT kind INTO org_kind FROM public.organizations WHERE id = NEW.organization_id;
  IF NOT FOUND OR (org_kind = 'family' AND (
       NEW.email_template IS NULL
       OR NEW.title !~ '^notify\.family\.[a-z_]+\.title$'
       OR NEW.body !~ '^notify\.family\.[a-z_]+\.body$'
       OR NEW.ref_type IS NULL OR NEW.ref_id IS NULL)) THEN
    RAISE EXCEPTION 'family_notification_text';
  END IF;
  RETURN NEW;
END $$;
