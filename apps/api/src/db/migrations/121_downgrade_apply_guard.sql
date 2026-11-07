-- Batch 2b gate, lane 1: CR2c-5 (FR-4, E14, NFR-9; 047, 090, 101). The teen boundary stays
-- monotonic by the database, not by the application's discipline.
--
-- 1. The one override of `child_profiles_tier_from()` (101) now also requires that the change
--    named in `rd.downgrade_apply` was applied **in this transaction**
--    (`applied_txid = txid_current()`) and that the profile's new values are that change's own
--    (each of birth year, birth month and jurisdiction is the change's, or unchanged). A change
--    applied earlier, or values it never held, move nothing.
-- 2. `rd_apply_pending_change(change, now) → boolean`: the only path that stamps `applied_at`.
--    In the caller's family scope (not the system scope, not none) it applies a change that is
--    open, delivered and due by `now` (`effective_at <= now`), once: `applied_at`,
--    `applied_txid`, the override for this change only, the profile's tier fields from the
--    change, the override cleared. Only the worker (`rd_system`) may execute it.
-- 3. `rd_deliver_pending_change(child, revision, now) → boolean`: the only path that stamps
--    `delivered_at` and `effective_at` (= delivered + 7 days, computed here). The open change of
--    the caller's family's child whose notice revision the device reached; never earlier than the
--    parent's request (`now >= requested_at`), so a change never applies sooner than 7 days after
--    a parent asked for it. Executed by the API (heartbeat with `downgrade_notice`, CCc-1, and the
--    acknowledgement) and the worker.
-- 4. Column privileges: `rd_app` and `rd_platform` may no longer write `delivered_at`,
--    `effective_at`, `applied_at` or `applied_txid` (INSERT or UPDATE). Replacing an open change
--    (a parent's new edit, OK-142a) clears its delivery by the trigger
--    `pending_profile_changes_restart` below, so the API never needs to write those columns.
--
-- Locks: `pending_profile_changes` is a family-only table (a nullable column, no rewrite); the
-- functions are created or replaced in place; grants take a brief lock.
-- Rollback: restore child_profiles_tier_from from 101; DROP FUNCTION rd_apply_pending_change,
-- rd_deliver_pending_change; DROP TRIGGER pending_profile_changes_restart and its function;
-- GRANT INSERT, UPDATE ON pending_profile_changes TO rd_app, rd_platform; ALTER TABLE
-- pending_profile_changes DROP COLUMN applied_txid.

ALTER TABLE pending_profile_changes ADD COLUMN applied_txid bigint;

CREATE OR REPLACE FUNCTION child_profiles_tier_from() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  tz text;
  applying text := nullif(current_setting('rd.downgrade_apply', true), '');
BEGIN
  NEW.category_tier_from := make_date(NEW.birth_year + public.jurisdiction_teen_age(NEW.jurisdiction), NEW.birth_month, 1);
  IF TG_OP = 'UPDATE' AND NEW.category_tier_from > OLD.category_tier_from THEN
    -- OK-142b, CR2c-5: the downgrade being applied in this transaction, for this child, to its values.
    IF applying IS NOT NULL AND applying ~ '^[0-9a-f-]{36}$' AND EXISTS (
      SELECT 1 FROM public.pending_profile_changes p
      WHERE p.id = applying::uuid AND p.child_id = NEW.user_id AND p.applied_at IS NOT NULL AND p.cancelled_at IS NULL
        AND p.effective_at IS NOT NULL AND p.effective_at <= p.applied_at
        AND p.applied_txid = txid_current()
        AND NEW.birth_year = coalesce((p.changes->>'birth_year')::int, OLD.birth_year)
        AND NEW.birth_month = coalesce((p.changes->>'birth_month')::int, OLD.birth_month)
        AND NEW.jurisdiction = coalesce(p.changes->>'jurisdiction', OLD.jurisdiction)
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

-- A parent's new edit replaces the open change (OK-142a): its delivery starts over.
CREATE FUNCTION pending_profile_changes_restart() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.applied_at IS NULL AND NEW.applied_at IS NULL
     AND (NEW.changes IS DISTINCT FROM OLD.changes OR NEW.requested_at IS DISTINCT FROM OLD.requested_at) THEN
    NEW.delivered_at := NULL;
    NEW.effective_at := NULL;
    NEW.acknowledged_at := NULL;
    NEW.notice_revision := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pending_profile_changes_restart BEFORE UPDATE ON pending_profile_changes
  FOR EACH ROW EXECUTE FUNCTION pending_profile_changes_restart();

CREATE FUNCTION rd_apply_pending_change(p_change uuid, p_now timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_scope text := current_setting('rd.org_id', true);
  c record;
BEGIN
  IF v_scope IS NULL OR v_scope !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'family_scope_required';
  END IF;
  SELECT p.id, p.child_id, p.changes INTO c FROM public.pending_profile_changes p
  WHERE p.id = p_change AND p.organization_id = v_scope::uuid AND p.applied_at IS NULL AND p.cancelled_at IS NULL
    AND p.delivered_at IS NOT NULL AND p.effective_at IS NOT NULL AND p.effective_at <= p_now
  FOR UPDATE;
  IF c.id IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.pending_profile_changes SET applied_at = p_now, applied_txid = txid_current() WHERE id = c.id;
  PERFORM set_config('rd.downgrade_apply', c.id::text, true);
  UPDATE public.child_profiles SET birth_year = coalesce((c.changes->>'birth_year')::int, birth_year),
    birth_month = coalesce((c.changes->>'birth_month')::int, birth_month),
    jurisdiction = coalesce(c.changes->>'jurisdiction', jurisdiction)
  WHERE organization_id = v_scope::uuid AND user_id = c.child_id;
  PERFORM set_config('rd.downgrade_apply', '', true);
  RETURN true;
END $$;
ALTER FUNCTION rd_apply_pending_change(uuid, timestamptz) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_apply_pending_change(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_apply_pending_change(uuid, timestamptz) TO rd_system;

CREATE FUNCTION rd_deliver_pending_change(p_child uuid, p_revision integer, p_now timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_scope text := current_setting('rd.org_id', true);
  v_n integer;
BEGIN
  IF v_scope IS NULL OR v_scope !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'family_scope_required';
  END IF;
  UPDATE public.pending_profile_changes SET delivered_at = p_now, effective_at = p_now + interval '7 days'
  WHERE organization_id = v_scope::uuid AND child_id = p_child AND applied_at IS NULL AND cancelled_at IS NULL
    AND delivered_at IS NULL AND notice_revision IS NOT NULL AND notice_revision <= p_revision AND p_now >= requested_at;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END $$;
ALTER FUNCTION rd_deliver_pending_change(uuid, integer, timestamptz) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_deliver_pending_change(uuid, integer, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_deliver_pending_change(uuid, integer, timestamptz) TO rd_app, rd_system;

REVOKE INSERT, UPDATE ON pending_profile_changes FROM rd_app, rd_platform;
GRANT INSERT (id, organization_id, child_id, changes, requested_by, requested_at, reason) ON pending_profile_changes TO rd_app;
GRANT UPDATE (changes, requested_by, requested_at, acknowledged_at, notice_revision, cancelled_at, cancelled_by, reason) ON pending_profile_changes TO rd_app;
