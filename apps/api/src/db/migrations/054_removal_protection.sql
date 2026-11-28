-- OK-163a (PRD FR-7, FR-7b, FR-87; ADR-0016; architecture §6.6, §16.1; recheck RC14-1, RC14-2,
-- RC14-5, RC14-7, RC14-9): removal protection, the server core.
--
-- Rollback: DROP TABLE device_removal_events, device_removal_approvals; ALTER TABLE devices DROP
-- COLUMN removal_secret_enc, removal_secret_version, removal_protection, last_removal_counter,
-- lifecycle_state, lifecycle_reason, lifecycle_at, and put back devices_credential_status_check
-- (active, revoked) once no row is 'suspended'; ALTER TABLE user_sessions DROP COLUMN
-- authenticated_at; re-create rd_auth_session and rd_auth_device as in 034.
--
-- `devices` and `user_sessions` are inherited, populated Track tables (README "Locks"): columns are
-- added with no default or a constant one (a catalogue change, no rewrite), and their CHECKs
-- `NOT VALID` (a brief lock, no scan; new rows are checked at once). 052 validates them.

-- ── The device's protection state ──
-- removal_secret_enc: the 32-byte removal secret, AES-256-GCM with APP_ENCRYPTION_KEY (the
-- sealed `v1.iv.tag.ct` form every secret at rest uses, lib/crypto encryptSecret), as bytes.
-- Never exported (lifecycle/service.ts), never returned except once at enrolment, never logged.
ALTER TABLE devices ADD COLUMN removal_secret_enc bytea;
ALTER TABLE devices ADD COLUMN removal_secret_version integer;
-- RC14-9: the column default is 'off'; a new family device takes REMOVAL_PROTECTION_DEFAULT.
ALTER TABLE devices ADD COLUMN removal_protection text NOT NULL DEFAULT 'off';
-- The highest parent-code step counter used for a removal (a code works once).
ALTER TABLE devices ADD COLUMN last_removal_counter bigint;
ALTER TABLE devices ADD CONSTRAINT devices_removal_protection_check CHECK (removal_protection IN ('on', 'off')) NOT VALID;
ALTER TABLE devices ADD CONSTRAINT devices_removal_secret_version_check CHECK (removal_secret_version >= 1) NOT VALID;

-- ── The signed lifecycle (§6.6) ──
-- What the next signed family-rules.v1 says: `ended` (approved removal, FR-20 path), `released`
-- (a misuse suspension only, issued before the credential is suspended), `paused` (incident
-- containment; never `released`). A device whose credential is no longer active still fetches
-- its signed lifecycle for 7 days after lifecycle_at (family-rules only); everything else 401.
ALTER TABLE devices ADD COLUMN lifecycle_state text NOT NULL DEFAULT 'active';
ALTER TABLE devices ADD COLUMN lifecycle_reason text;
ALTER TABLE devices ADD COLUMN lifecycle_at timestamptz;
ALTER TABLE devices ADD CONSTRAINT devices_lifecycle_state_check CHECK (lifecycle_state IN ('active', 'ending', 'ended', 'paused', 'released')) NOT VALID;
ALTER TABLE devices ADD CONSTRAINT devices_lifecycle_reason_check CHECK (lifecycle_reason ~ '^[a-z_]{1,40}$') NOT VALID;
-- arch §6.6: a misuse suspension and incident containment set credential_status = 'suspended'.
ALTER TABLE devices DROP CONSTRAINT devices_credential_status_check;
ALTER TABLE devices ADD CONSTRAINT devices_credential_status_check CHECK (credential_status IN ('active', 'revoked', 'suspended')) NOT VALID;

-- ── Step-up (RC14-2): when the session last proved who the parent is ──
-- Set at sign-in and at MFA; NULL (sessions from before this migration) is never fresh.
ALTER TABLE user_sessions ADD COLUMN authenticated_at timestamptz;

-- ── Parent approvals (FR-87) ──
-- via 'app': the parent's approval; the signed rules of this device carry removal_allowed_until
-- = expires_at while it is open. via 'code' (RC14-7): a parent was shown the code of step
-- `counter`; `removal-started {via: 'code', counter}` accepts it once. A code row never reaches
-- the signed rules. started_at: set by removal-started. Not on the keep-list.
CREATE TABLE device_removal_approvals (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  device_id        uuid NOT NULL,
  approved_by      uuid REFERENCES users (id) ON DELETE SET NULL,
  approved_at      timestamptz NOT NULL,
  expires_at       timestamptz NOT NULL,
  via              text NOT NULL CHECK (via IN ('app', 'code')),
  counter          bigint CHECK (counter >= 0),
  request_id       uuid,
  started_at       timestamptz,
  CHECK (expires_at > approved_at),
  CHECK ((via = 'code') = (counter IS NOT NULL)),
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX device_removal_approvals_open ON device_removal_approvals (organization_id, device_id, expires_at) WHERE started_at IS NULL;
CREATE UNIQUE INDEX device_removal_approvals_code ON device_removal_approvals (device_id, counter) WHERE via = 'code';
ALTER TABLE device_removal_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_removal_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON device_removal_approvals USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));

-- ── Removal attempts (FR-38 case (d); the alert itself is OK-163b) ──
-- The kind and the time only (the PIA: no app, no setting).
CREATE TABLE device_removal_events (
  id               bigserial PRIMARY KEY,
  organization_id  uuid NOT NULL,
  device_id        uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('uninstall', 'stop_service', 'extension', 'permission', 'vpn', 'device_admin', 'admin_uninstall')),
  at               timestamptz NOT NULL,
  received_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX device_removal_events_device_at ON device_removal_events (organization_id, device_id, at DESC);
ALTER TABLE device_removal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_removal_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON device_removal_events USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));

-- ── The pre-authentication lookups return what step-up and the lifecycle need (same names) ──
DROP FUNCTION rd_auth_session(text, timestamptz);
CREATE FUNCTION rd_auth_session(p_token_hash text, p_now timestamptz)
RETURNS TABLE (session_id uuid, mfa_verified boolean, user_id uuid, organization_id uuid, org_role text, display_name text, org_kind text, locale text, authenticated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT s.id, s.mfa_verified, u.id, u.organization_id, u.org_role, u.display_name, o.kind, coalesce(u.locale, o.locale), s.authenticated_at
  FROM public.user_sessions s JOIN public.users u ON u.id = s.user_id JOIN public.organizations o ON o.id = u.organization_id
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > p_now AND u.status = 'active'
$$;

DROP FUNCTION rd_auth_device(text);
CREATE FUNCTION rd_auth_device(p_credential_hash text)
RETURNS TABLE (device_id uuid, user_id uuid, organization_id uuid, credential_status text, user_status text, org_kind text, locale text, lifecycle_state text, lifecycle_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  SELECT d.id, d.user_id, d.organization_id, d.credential_status, u.status, o.kind, coalesce(u.locale, o.locale), d.lifecycle_state, d.lifecycle_at
  FROM public.devices d JOIN public.users u ON u.id = d.user_id JOIN public.organizations o ON o.id = d.organization_id
  WHERE d.credential_hash = p_credential_hash
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rd_auth_session(text, timestamptz)', 'rd_auth_device(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO rd_system', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rd_app, rd_platform, rd_system', f);
  END LOOP;
END $$;
