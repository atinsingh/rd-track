-- OK-144a (FR-14, NFR-3, ADR-0008, ADR-0013; recheck RC-4, RC-7; architecture §4.3, §6.6):
-- the family erasure branch.
--
-- 1. `erasure_ledger` (global, ids only): one row per erased subject, with the certificate id
--    (issued and emailed by OK-319) and the family it belonged to; replayed after any restore so
--    a restored backup can be erased again. No rd_app or rd_platform privilege (lint GLOBAL_TABLES).
-- 2. `child_tombstones` (global, HMAC only): when a teen (category tier) is removed, one row per
--    computer fingerprint HMAC, read by OK-110b for 90 days so a removed teen's computer can't be
--    rebound as a fresh under-13 (FR-4); deleted after 90 days by retention (OK-148).
-- 3. `rd_record_child_erasure(child, teen, now)`: the one writer of both, a SECURITY DEFINER
--    function owned by rd_system (allow-list, OK-101b). It runs in the caller's family scope (it
--    does not set rd.org_id), so it finds the child only in the caller's own family: a family
--    can never write a ledger row or a tombstone for another family's child.
-- 4. `devices.lifecycle_acked_at`: set by `POST /v1/device/lifecycle-ack`; from then on the
--    credential gets no lifecycle delivery (401 `device_revoked` everywhere). `rd_auth_device`
--    returns it.
--
-- Locks (README "Locks"): two new empty tables; `devices` is an inherited Track table: a nullable
-- column without a default is a catalogue change only (brief ACCESS EXCLUSIVE, no rewrite or scan).
-- Rollback: recreate rd_auth_device from 059; DROP FUNCTION rd_record_child_erasure(uuid, boolean,
-- timestamptz); DROP TABLE child_tombstones, erasure_ledger; ALTER TABLE devices DROP COLUMN
-- lifecycle_acked_at.

CREATE TABLE erasure_ledger (
  subject_type     text NOT NULL CHECK (subject_type IN ('child', 'family', 'parent')),
  subject_id       uuid NOT NULL,
  organization_id  uuid NOT NULL,
  certificate_id   text NOT NULL UNIQUE CHECK (certificate_id ~ '^cert_[0-9a-f-]{36}$'),
  erased_at        timestamptz NOT NULL,
  PRIMARY KEY (subject_type, subject_id)
);
REVOKE ALL ON erasure_ledger FROM PUBLIC, rd_app, rd_platform, rd_system;
GRANT SELECT, INSERT, DELETE ON erasure_ledger TO rd_system;

CREATE TABLE child_tombstones (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  install_fingerprint_hmac text NOT NULL CHECK (install_fingerprint_hmac ~ '^[0-9a-f]{64}$'),
  tier                     text NOT NULL CHECK (tier IN ('category')),
  deleted_at               timestamptz NOT NULL
);
CREATE INDEX child_tombstones_fingerprint ON child_tombstones (install_fingerprint_hmac, deleted_at DESC);
REVOKE ALL ON child_tombstones FROM PUBLIC, rd_app, rd_platform, rd_system;
GRANT SELECT, INSERT, DELETE ON child_tombstones TO rd_system;

CREATE FUNCTION rd_record_child_erasure(p_child uuid, p_teen boolean, p_now timestamptz) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_scope text := current_setting('rd.org_id', true);
  v_org uuid;
  v_cert text;
BEGIN
  -- One family's scope only: never the system scope, never none.
  IF v_scope IS NULL OR v_scope !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'family_scope_required';
  END IF;
  SELECT u.organization_id INTO v_org FROM public.users u
  WHERE u.id = p_child AND u.org_role = 'child' AND u.organization_id = v_scope::uuid;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'child_not_found';
  END IF;
  v_cert := 'cert_' || gen_random_uuid()::text;
  INSERT INTO public.erasure_ledger (subject_type, subject_id, organization_id, certificate_id, erased_at)
  VALUES ('child', p_child, v_org, v_cert, p_now);
  IF p_teen THEN
    INSERT INTO public.child_tombstones (install_fingerprint_hmac, tier, deleted_at)
    SELECT DISTINCT d.install_fingerprint_hmac, 'category', p_now FROM public.devices d
    WHERE d.organization_id = v_org AND d.user_id = p_child AND d.install_fingerprint_hmac IS NOT NULL;
  END IF;
  RETURN v_cert;
END $$;
ALTER FUNCTION rd_record_child_erasure(uuid, boolean, timestamptz) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_record_child_erasure(uuid, boolean, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_record_child_erasure(uuid, boolean, timestamptz) TO rd_app;

ALTER TABLE devices ADD COLUMN lifecycle_acked_at timestamptz;

DROP FUNCTION rd_auth_device(text);
CREATE FUNCTION rd_auth_device(p_credential_hash text)
RETURNS TABLE (device_id uuid, user_id uuid, organization_id uuid, credential_status text, user_status text, org_kind text, locale text,
               lifecycle_state text, lifecycle_at timestamptz, device_public_key text, lifecycle_acked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT d.id, d.user_id, d.organization_id, d.credential_status, u.status, o.kind, coalesce(u.locale, o.locale), d.lifecycle_state, d.lifecycle_at,
         d.device_public_key, d.lifecycle_acked_at
  FROM public.devices d JOIN public.users u ON u.id = d.user_id JOIN public.organizations o ON o.id = d.organization_id
  WHERE d.credential_hash = p_credential_hash
$$;
ALTER FUNCTION rd_auth_device(text) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_auth_device(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_auth_device(text) TO rd_app, rd_platform, rd_system;
