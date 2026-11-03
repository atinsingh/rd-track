-- OK-142b (FR-4, NFR-9, E14, ADR-0006, ADR-0008): the signed downgrade notice and the apply job.
--
-- 1. `pending_profile_changes.notice_revision`: the family revision that first carried the held
--    change to the teen's devices (`notice: {kind: 'downgrade', version}`). The first heartbeat
--    of one of the teen's devices whose `applied_policy_revision` reaches it sets `delivered_at`
--    and `effective_at` (+7 days); the acknowledgement names it as its `version`.
-- 2. The teen boundary stays monotonic (047, counsel F2) except for the one explicit override
--    047 announced: the apply job (`profile.apply_pending`) names, transaction-locally in
--    `rd.downgrade_apply`, the change it is applying; the boundary may then move later only for
--    that change's child, and only if that change is applied and was effective (delivered + 7
--    days). Nothing else moves it later.
--
-- Locks: `pending_profile_changes` is a family-only table (a nullable column, no scan);
-- `child_profiles_tier_from` is replaced in place (CREATE OR REPLACE, no table lock).
-- Rollback: restore child_profiles_tier_from from 047; ALTER TABLE pending_profile_changes DROP
-- COLUMN notice_revision.

ALTER TABLE pending_profile_changes ADD COLUMN notice_revision integer CHECK (notice_revision >= 1);

CREATE OR REPLACE FUNCTION child_profiles_tier_from() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  tz text;
  applying text := nullif(current_setting('rd.downgrade_apply', true), '');
BEGIN
  NEW.category_tier_from := make_date(NEW.birth_year + public.jurisdiction_teen_age(NEW.jurisdiction), NEW.birth_month, 1);
  IF TG_OP = 'UPDATE' AND NEW.category_tier_from > OLD.category_tier_from THEN
    -- OK-142b: the downgrade being applied, for this child, applied and effective.
    IF applying IS NOT NULL AND applying ~ '^[0-9a-f-]{36}$' AND EXISTS (
      SELECT 1 FROM public.pending_profile_changes p
      WHERE p.id = applying::uuid AND p.child_id = NEW.user_id AND p.applied_at IS NOT NULL AND p.cancelled_at IS NULL
        AND p.effective_at IS NOT NULL AND p.effective_at <= p.applied_at
    ) THEN
      RETURN NEW;
    END IF;
    SELECT coalesce(u.timezone, 'UTC') INTO tz FROM public.users u WHERE u.id = NEW.user_id;
    -- Fail closed: a child whose timezone can't be read counts as having reached it.
    IF tz IS NULL OR (now() AT TIME ZONE tz)::date >= OLD.category_tier_from THEN
      NEW.category_tier_from := OLD.category_tier_from;
    END IF;
  END IF;
  RETURN NEW;
END $$;
