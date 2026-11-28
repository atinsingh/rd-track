-- OK-111 (FR-18, FR-29, NFR-7; ADR-0008; architecture §5.1, §5.3): enrolment with a device key.
--
-- A family device enrols with its own Ed25519 public key (raw 32 bytes, base64); every later
-- /v1/device/* call is signed with it (`x-ok-sig`). `rd_auth_device` returns the key so the
-- auth hook can verify. `os` admits android and ios (R2/R3 ready) on devices and link requests.
--
-- Locks (README "Locks"): `devices` is an inherited Track table: the key column is nullable
-- without a default; the replaced os CHECK is added NOT VALID here (brief lock, no scan) and
-- validated in 060. `device_link_requests` holds at most a day of rows (see 056).
-- Rollback: ALTER TABLE devices DROP COLUMN device_public_key; restore the os CHECKs to
-- ('windows', 'macos', 'linux') after removing android/ios rows; recreate rd_auth_device from 051.

ALTER TABLE devices ADD COLUMN device_public_key text;
ALTER TABLE devices ADD CONSTRAINT devices_public_key_b64 CHECK (device_public_key ~ '^[A-Za-z0-9+/]{43}=$') NOT VALID;
ALTER TABLE devices DROP CONSTRAINT devices_os_check;
ALTER TABLE devices ADD CONSTRAINT devices_os_check CHECK (os IN ('windows', 'macos', 'linux', 'android', 'ios')) NOT VALID;

ALTER TABLE device_link_requests DROP CONSTRAINT device_link_requests_os_check;
ALTER TABLE device_link_requests ADD CONSTRAINT device_link_requests_os_check CHECK (os IN ('windows', 'macos', 'linux', 'android', 'ios'));

-- A device credential (its hash) → the device, its user, organization and (since OK-111) the
-- public key its calls are signed with.
DROP FUNCTION rd_auth_device(text);
CREATE FUNCTION rd_auth_device(p_credential_hash text)
RETURNS TABLE (device_id uuid, user_id uuid, organization_id uuid, credential_status text, user_status text, org_kind text, locale text,
               lifecycle_state text, lifecycle_at timestamptz, device_public_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT d.id, d.user_id, d.organization_id, d.credential_status, u.status, o.kind, coalesce(u.locale, o.locale), d.lifecycle_state, d.lifecycle_at,
         d.device_public_key
  FROM public.devices d JOIN public.users u ON u.id = d.user_id JOIN public.organizations o ON o.id = d.organization_id
  WHERE d.credential_hash = p_credential_hash
$$;
ALTER FUNCTION rd_auth_device(text) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_auth_device(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_auth_device(text) TO rd_app, rd_platform, rd_system;
