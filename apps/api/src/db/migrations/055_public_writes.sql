-- OK-155 (ADR-0014 "Public writes", recheck RC-1): the write path for public routes.
--
-- A public route writes tenant rows only after an allow-listed SECURITY DEFINER function has
-- verified a secret and returned exactly one organization; it then writes in that scope, in
-- the same transaction. Signup, which creates the organization, uses the named definer WRITE
-- function below. The extension-uninstall signal (POST /v1/x/u/:nonce) writes the first
-- `family_alerts` kind (`extension_off`); OK-133 builds the rest of the alerts module on it.
--
-- Rollback: DROP FUNCTION rd_signup_create_org(text, timestamptz); DROP TABLE family_alerts;
-- (the signup route then falls back to its previous code, which this release replaces).

-- Signup: the emailed token (its hash), unused and unexpired → the request is consumed here and
-- a NEW organization id is returned with what creating it needs. Nothing else is readable.
CREATE FUNCTION rd_signup_create_org(p_token_hash text, p_now timestamptz)
RETURNS TABLE (organization_id uuid, request_id uuid, email text, display_name text, org_name text,
               password_hash text, terms_version text, kind text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public SET rd.org_id = '*' AS $$
  UPDATE public.signup_requests r SET completed_at = p_now
  WHERE r.token_hash = p_token_hash AND r.completed_at IS NULL AND r.expires_at > p_now
  RETURNING gen_random_uuid(), r.id, r.email, r.display_name, r.org_name, r.password_hash, r.terms_version, r.kind
$$;
ALTER FUNCTION rd_signup_create_org(text, timestamptz) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_signup_create_org(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_signup_create_org(text, timestamptz) TO rd_app;

-- Family alerts (architecture §4.3). Structured `data` only, rendered through
-- visibility.shapeAlert (OK-133); never names, URLs or free text. A new, empty family table.
CREATE TABLE family_alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  device_id        uuid,
  kind             text NOT NULL CHECK (kind ~ '^[a-z_]{1,40}$'),
  data             jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object'),
  tier_at_write    text NOT NULL CHECK (tier_at_write IN ('detail', 'category')),
  dedupe_key       text NOT NULL CHECK (length(dedupe_key) <= 200),
  created_at       timestamptz NOT NULL DEFAULT now(),
  closed_at        timestamptz,
  closed_reason    text CHECK (closed_reason ~ '^[a-z_]{1,40}$'),
  UNIQUE (organization_id, dedupe_key),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX family_alerts_child ON family_alerts (organization_id, child_id, created_at DESC);
ALTER TABLE family_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE family_alerts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON family_alerts USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));
