-- OK-109a (FR-18, FR-78; architecture §5.2, §5.3, §6.2; ADR-0014): the device link API with the
-- parent's attestation and a 5-minute code.
--
-- 1. `device_link_requests` keeps what the approval needs: the fingerprint HMAC (server pepper;
--    the raw fingerprint is never stored or returned) and the requester's network prefix.
--    It is now behind FORCE RLS, like every table with organization_id. A pending request
--    belongs to no organization yet, so it is read and written only through the definer
--    functions below; an approved one is visible in its family's scope. `organization_id`
--    stays nullable (the lint's legacy entry shrinks to `org_not_null`).
-- 2. `device_attestations`: a keep-list table (OK-161, RC-7): organization_id NOT NULL and
--    FORCE RLS, no foreign key (erasing a child must not cascade into the legal record); the
--    same-organization rule is a trigger. Pseudonymous: ids, statement version, time.
--
-- Locks: device_link_requests is a pre-auth table whose rows live at most a day (tens of rows);
-- the new nullable columns have no default and their CHECKs see only NULLs.
-- Rollback: DROP TABLE device_attestations; DROP FUNCTION rd_link_request_create(...),
-- rd_link_request_set(...); recreate rd_link_request from 032; DISABLE RLS on device_link_requests.

ALTER TABLE device_link_requests
  ADD COLUMN install_fingerprint_hmac text CHECK (install_fingerprint_hmac ~ '^[0-9a-f]{64}$'),
  ADD COLUMN network_prefix text CHECK (length(network_prefix) <= 64),
  ADD COLUMN denied_at timestamptz;

ALTER TABLE device_link_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_link_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON device_link_requests USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));

-- The read (pre-auth poll and the parent's view): one request by id, locked for the caller's transaction.
DROP FUNCTION rd_link_request(uuid);
CREATE FUNCTION rd_link_request(p_id uuid)
RETURNS TABLE (id uuid, secret_hash text, user_code text, device_name text, os text, status text,
               organization_id uuid, user_id uuid, approved_by uuid, expires_at timestamptz,
               install_fingerprint_hmac text, network_prefix text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT r.id, r.secret_hash, r.user_code, r.device_name, r.os, r.status, r.organization_id, r.user_id, r.approved_by, r.expires_at,
         r.install_fingerprint_hmac, r.network_prefix
  FROM public.device_link_requests r WHERE r.id = p_id FOR UPDATE
$$;

-- The pre-auth write: the app opens a request (no organization yet). Old requests are dropped
-- a day after they expire.
CREATE FUNCTION rd_link_request_create(p_secret_hash text, p_user_code text, p_device_name text, p_os text,
                                       p_fingerprint_hmac text, p_network_prefix text, p_expires_at timestamptz, p_now timestamptz)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
DECLARE v_id uuid;
BEGIN
  DELETE FROM public.device_link_requests WHERE expires_at < p_now - interval '1 day';
  INSERT INTO public.device_link_requests (secret_hash, user_code, device_name, os, install_fingerprint_hmac, network_prefix, expires_at, created_at)
  VALUES (p_secret_hash, p_user_code, p_device_name, p_os, p_fingerprint_hmac, p_network_prefix, p_expires_at, p_now)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- A status change, from an expected status only. Approval binds the request to the approver's
-- organization and the person it is for, both of whom must belong to it; a request bound to
-- another organization is never changed. Returns whether the change happened.
CREATE FUNCTION rd_link_request_set(p_id uuid, p_from text, p_to text, p_org uuid, p_user uuid, p_by uuid, p_at timestamptz)
RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  WITH changed AS (
    UPDATE public.device_link_requests r SET
      status = p_to,
      organization_id = CASE WHEN p_to = 'approved' THEN p_org ELSE r.organization_id END,
      user_id = CASE WHEN p_to = 'approved' THEN p_user ELSE r.user_id END,
      approved_by = CASE WHEN p_to = 'approved' THEN p_by ELSE r.approved_by END,
      approved_at = CASE WHEN p_to = 'approved' THEN p_at ELSE r.approved_at END,
      used_at = CASE WHEN p_to = 'used' THEN p_at ELSE r.used_at END,
      denied_at = CASE WHEN p_to = 'denied' THEN p_at ELSE r.denied_at END
    WHERE r.id = p_id AND r.status = p_from
      AND (p_from, p_to) IN (('pending', 'approved'), ('pending', 'denied'), ('approved', 'used'))
      AND (r.organization_id IS NULL OR r.organization_id = p_org)
      AND (p_to <> 'approved' OR (
        EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.organization_id = p_org AND u.status = 'active')
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_by AND u.organization_id = p_org AND u.status = 'active')))
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM changed)
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'rd_link_request(uuid)',
    'rd_link_request_create(text, text, text, text, text, text, timestamptz, timestamptz)',
    'rd_link_request_set(uuid, text, text, uuid, uuid, uuid, timestamptz)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO rd_system', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rd_app, rd_platform, rd_system', f);
  END LOOP;
END $$;

-- The code a link hands out remembers its request, so enrolment can carry the fingerprint and
-- the attestation to the device (OK-110a, OK-111). Nullable, no default: metadata only.
ALTER TABLE enrollment_codes ADD COLUMN link_request_id uuid;

-- The parent's statement (FR-78): who said, for which child, about which request, when; the
-- device id is filled at enrolment (OK-111).
CREATE TABLE device_attestations (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id         uuid NOT NULL,
  device_link_request_id  uuid NOT NULL UNIQUE,
  device_id               uuid,
  child_id                uuid NOT NULL,
  parent_id               uuid NOT NULL,
  statement_version       text NOT NULL CHECK (statement_version ~ '^[a-z0-9-]{1,40}$'),
  attested_at             timestamptz NOT NULL
);
CREATE INDEX device_attestations_child ON device_attestations (organization_id, child_id, attested_at);
ALTER TABLE device_attestations ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_attestations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON device_attestations USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));

-- Keep-list: no FK, so the same-organization rule is a trigger, run as the invoker (the
-- family's own scope sees only its own users and devices).
CREATE FUNCTION device_attestation_same_org() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = NEW.parent_id AND organization_id = NEW.organization_id AND org_role IN ('org_admin', 'super_admin'))
     OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = NEW.child_id AND organization_id = NEW.organization_id AND org_role = 'child')
     OR (NEW.device_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.devices WHERE id = NEW.device_id AND organization_id = NEW.organization_id AND user_id = NEW.child_id)) THEN
    RAISE EXCEPTION 'cross_org_reference';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER device_attestations_same_org BEFORE INSERT OR UPDATE OF organization_id, parent_id, child_id, device_id ON device_attestations
  FOR EACH ROW EXECUTE FUNCTION device_attestation_same_org();

-- Never deleted by the API (retention deletes them at account closure + 3 y).
REVOKE DELETE ON device_attestations FROM rd_app, rd_platform;
