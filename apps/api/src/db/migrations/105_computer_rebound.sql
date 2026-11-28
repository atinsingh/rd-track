-- OK-110b (FR-18, FR-78, FR-4, RK-15, ADR-0013, ADR-0014; review S2-3): re-enrolment across
-- families and after a removal.
--
-- `rd_computer_rebound(link_request, now)`: called when a parent of family B approves a link
-- request for one of B's children, in B's family scope. It reads the computer's fingerprint HMAC
-- from that approved request **of the caller's own family** (so a family can only name a
-- computer that is in front of it), then, across families (the system scope inside the function
-- only):
--   1. ends every active device of another family with that fingerprint, as `endFamilyDevices`
--      does (`ended`, reason `reenrolled`, its own `protection_until`, credential revoked: the
--      signed lifecycle-only `ended` for 7 days, then 401 `device_revoked`), and queues for that
--      family the job `family.device_reenrolled` (its alert and revision bump run in its own
--      scope, with nothing of family B);
--   2. says whether a removed teen's tombstone for that fingerprint is younger than 90 days.
-- It returns only a count and a boolean: no id, name or organization of the other family.
-- A SECURITY DEFINER function owned by rd_system (allow-list, OK-101b) with a pinned search_path.
--
-- Locks: none (a function).
-- Rollback: DROP FUNCTION rd_computer_rebound(uuid, timestamptz).

CREATE FUNCTION rd_computer_rebound(p_link uuid, p_now timestamptz) RETURNS TABLE (ended integer, tombstoned boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_scope text := current_setting('rd.org_id', true);
  v_fp text;
  v_ended integer := 0;
  v_tomb boolean := false;
  d record;
BEGIN
  IF v_scope IS NULL OR v_scope !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'family_scope_required';
  END IF;
  SELECT l.install_fingerprint_hmac INTO v_fp FROM public.device_link_requests l
  WHERE l.id = p_link AND l.organization_id = v_scope::uuid AND l.status = 'approved';
  IF v_fp IS NULL THEN
    RETURN QUERY SELECT 0, false;
    RETURN;
  END IF;
  PERFORM set_config('rd.org_id', '*', true);
  FOR d IN
    UPDATE public.devices dv SET lifecycle_state = 'ended', lifecycle_reason = 'reenrolled', lifecycle_at = p_now,
      protection_until = coalesce((SELECT least(c.protection_until, make_date(c.birth_year + 18, c.birth_month, 1)) FROM public.child_profiles c WHERE c.user_id = dv.user_id), dv.protection_until),
      credential_status = 'revoked', revoked_at = p_now
    FROM public.organizations o
    WHERE o.id = dv.organization_id AND o.kind = 'family' AND dv.organization_id <> v_scope::uuid
      AND dv.install_fingerprint_hmac = v_fp AND dv.credential_status = 'active' AND dv.lifecycle_state NOT IN ('ended', 'released')
    RETURNING dv.id, dv.organization_id, dv.user_id
  LOOP
    INSERT INTO public.jobs (organization_id, kind, payload) VALUES (d.organization_id, 'family.device_reenrolled', jsonb_build_object('device_id', d.id, 'child_id', d.user_id));
    v_ended := v_ended + 1;
  END LOOP;
  v_tomb := EXISTS (SELECT 1 FROM public.child_tombstones t WHERE t.install_fingerprint_hmac = v_fp AND t.deleted_at > p_now - interval '90 days');
  PERFORM set_config('rd.org_id', v_scope, true);
  RETURN QUERY SELECT v_ended, v_tomb;
END $$;
ALTER FUNCTION rd_computer_rebound(uuid, timestamptz) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_computer_rebound(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_computer_rebound(uuid, timestamptz) TO rd_app;
