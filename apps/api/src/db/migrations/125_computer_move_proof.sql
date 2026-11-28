-- Batch 2b gate, lane 1: CCc-3, CR2c-1, CR2c-6 (FR-7, FR-7b, FR-18, FR-78, FR-87; ADR-0013,
-- ADR-0016; owner-default decision recorded in 04-implementation-notes.md "Batch 2b gate fixes,
-- lane 1"). Another family's approval never ends a family's protected device. A computer's
-- device in family A ends when family B links it only on proof from that computer, or on
-- family A's own word:
--   (a) proof: A's device itself, signed with its device key, said it is leaving for this link
--       request (`POST /v1/device/leaving`, stored as `devices.leaving_link_request_id`, within
--       the hour), and B's enrolment from that request then completes;
--   (b) A's parent allows its removal (FR-87, step-up) while the move is held;
--   (c) A removes the child (OK-144a).
-- Without (a), B's enrolment still completes (one active device per fingerprint is per family,
-- 069), A's device stays active and protected, and the move is **held** in A
-- (`devices.move_held_at`; job `family.device_move_held`: a notice to A's parents, no child data
-- and nothing of B). B learns nothing of another family unless A's device left by proof.
--
-- 1. `devices.leaving_link_request_id`, `devices.leaving_at`, `devices.move_held_at` (nullable,
--    no default: a brief lock on the inherited table, no rewrite, no scan).
-- 2. `rd_computer_rebound` (102) is dropped: it ended A's device at B's **approval**, on a
--    fingerprint alone (CR2c-1 reproduced).
-- 3. `rd_computer_tombstoned(link, now) → boolean`: at B's approval, whether a removed teen's
--    tombstone for the approved request's fingerprint is younger than 90 days (OK-110b AC2; the
--    hold itself is B's own). Nothing else is read across families.
-- 4. `rd_computer_moved(link, now) → (ended, held)`: at B's enrolment, from a **used** link
--    request of the caller's own family: ends (as `endFamilyDevices` does, reason `reenrolled`)
--    each active device of another family with that fingerprint that said it is leaving for this
--    request in the last hour, queueing its family's `family.device_reenrolled`; holds every other
--    one (`move_held_at`, once), queueing its family's `family.device_move_held`. Returns counts
--    only. Both are SECURITY DEFINER functions owned by rd_system with a pinned search_path (the
--    allow-list), in the caller's family scope.
-- 5. The family email templates gain `device_move_held` (A's parents) and `child_removed` (the
--    co-parent, CR2c-2): `notifications_email_template_check` re-added NOT VALID, validated in 123.
--
-- Locks: `devices` (ADD COLUMN, nullable, no default) and `notifications` (DROP and ADD
-- CONSTRAINT NOT VALID): brief ACCESS EXCLUSIVE, no scan; the functions take none.
-- Rollback: recreate rd_computer_rebound from 102; DROP FUNCTION rd_computer_tombstoned,
-- rd_computer_moved; ALTER TABLE devices DROP COLUMN leaving_link_request_id, leaving_at,
-- move_held_at; restore notifications_email_template_check from 110.

ALTER TABLE devices ADD COLUMN leaving_link_request_id uuid, ADD COLUMN leaving_at timestamptz, ADD COLUMN move_held_at timestamptz;

DROP FUNCTION rd_computer_rebound(uuid, timestamptz);

CREATE FUNCTION rd_computer_tombstoned(p_link uuid, p_now timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_scope text := current_setting('rd.org_id', true);
  v_fp text;
BEGIN
  IF v_scope IS NULL OR v_scope !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'family_scope_required';
  END IF;
  SELECT l.install_fingerprint_hmac INTO v_fp FROM public.device_link_requests l
  WHERE l.id = p_link AND l.organization_id = v_scope::uuid AND l.status = 'approved';
  IF v_fp IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.child_tombstones t WHERE t.install_fingerprint_hmac = v_fp AND t.deleted_at > p_now - interval '90 days');
END $$;
ALTER FUNCTION rd_computer_tombstoned(uuid, timestamptz) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_computer_tombstoned(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_computer_tombstoned(uuid, timestamptz) TO rd_app;

CREATE FUNCTION rd_computer_moved(p_link uuid, p_now timestamptz) RETURNS TABLE (ended integer, held integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_scope text := current_setting('rd.org_id', true);
  v_fp text;
  v_ended integer := 0;
  v_held integer := 0;
  d record;
BEGIN
  IF v_scope IS NULL OR v_scope !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'family_scope_required';
  END IF;
  SELECT l.install_fingerprint_hmac INTO v_fp FROM public.device_link_requests l
  WHERE l.id = p_link AND l.organization_id = v_scope::uuid AND l.status = 'used';
  IF v_fp IS NULL THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;
  PERFORM set_config('rd.org_id', '*', true);
  -- (a) The computer's own device said it is leaving for this request: it ends there.
  FOR d IN
    UPDATE public.devices dv SET lifecycle_state = 'ended', lifecycle_reason = 'reenrolled', lifecycle_at = p_now,
      protection_until = coalesce((SELECT least(c.protection_until, make_date(c.birth_year + 18, c.birth_month, 1)) FROM public.child_profiles c WHERE c.user_id = dv.user_id), dv.protection_until),
      credential_status = 'revoked', revoked_at = p_now, move_held_at = NULL
    FROM public.organizations o
    WHERE o.id = dv.organization_id AND o.kind = 'family' AND dv.organization_id <> v_scope::uuid
      AND dv.install_fingerprint_hmac = v_fp AND dv.credential_status = 'active' AND dv.lifecycle_state NOT IN ('ended', 'released')
      AND dv.leaving_link_request_id = p_link AND dv.leaving_at > p_now - interval '1 hour'
    RETURNING dv.id, dv.organization_id, dv.user_id
  LOOP
    INSERT INTO public.jobs (organization_id, kind, payload) VALUES (d.organization_id, 'family.device_reenrolled', jsonb_build_object('device_id', d.id, 'child_id', d.user_id));
    v_ended := v_ended + 1;
  END LOOP;
  -- No proof: the device stays active and protected in its family, and the move is held there.
  FOR d IN
    UPDATE public.devices dv SET move_held_at = p_now
    FROM public.organizations o
    WHERE o.id = dv.organization_id AND o.kind = 'family' AND dv.organization_id <> v_scope::uuid
      AND dv.install_fingerprint_hmac = v_fp AND dv.credential_status = 'active' AND dv.lifecycle_state NOT IN ('ended', 'released')
      AND dv.move_held_at IS NULL
    RETURNING dv.id, dv.organization_id, dv.user_id
  LOOP
    INSERT INTO public.jobs (organization_id, kind, payload) VALUES (d.organization_id, 'family.device_move_held', jsonb_build_object('device_id', d.id, 'child_id', d.user_id));
    v_held := v_held + 1;
  END LOOP;
  PERFORM set_config('rd.org_id', v_scope, true);
  RETURN QUERY SELECT v_ended, v_held;
END $$;
ALTER FUNCTION rd_computer_moved(uuid, timestamptz) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_computer_moved(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_computer_moved(uuid, timestamptz) TO rd_app;

ALTER TABLE notifications DROP CONSTRAINT notifications_email_template_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_email_template_check
  CHECK (email_template IN ('new_request', 'needs_attention', 'account_security', 'consent_status', 'removal_protection_changed', 'removal_code_viewed',
                            'removal_request', 'removal_approved', 'device_move_held', 'child_removed')) NOT VALID;
