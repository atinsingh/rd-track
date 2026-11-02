-- OK-156 (FR-29, FR-57, FR-82, RC14-3; architecture §4.2, §5.3): what a family device's
-- `heartbeat.v1` reports, and the per-credential limits shared by every API task (AC6,
-- carried from OK-113 AC6 / CR1-17).
--
-- 1. `devices` gains the reported state: the OS account type (FR-82; read by OK-129 and
--    OK-145), the extension state per browser (FR-57, arch §6.7; never a URL or a title),
--    when the device said it was going offline (FR-57; the silence sweep, E2), and its
--    revision floor (ADR-0008, `rules_replay`). Locks (README "Locks"): `devices` is an
--    inherited Track table: nullable columns without a default; the CHECKs are NOT VALID
--    here and validated in 062.
-- 2. `device_rate_buckets`: one token bucket per device credential and limit (heartbeat 2 per
--    minute, state-change heartbeats 10, usage 1). `device_leases`: the one concurrent sync
--    per credential. Both are family tables (FORCE RLS, composite FK to devices).
-- 3. `policy_revision_saves`: the last revision bump of each family and when it happened, so
--    the first heartbeat that applied it observes `rules_propagation_seconds` once (AC2).
--
-- Rollback: DROP TABLE policy_revision_saves, device_leases, device_rate_buckets;
-- ALTER TABLE devices DROP COLUMN account_type, DROP COLUMN extension_state,
-- DROP COLUMN going_offline_at, DROP COLUMN revision_floor.

ALTER TABLE devices ADD COLUMN account_type text;
ALTER TABLE devices ADD COLUMN extension_state jsonb;
ALTER TABLE devices ADD COLUMN going_offline_at timestamptz;
ALTER TABLE devices ADD COLUMN revision_floor integer;
ALTER TABLE devices ADD CONSTRAINT devices_account_type_check CHECK (account_type IN ('standard', 'admin')) NOT VALID;
-- Per browser `{state, alive}` only (the contract is strict): no room for a URL or a title.
ALTER TABLE devices ADD CONSTRAINT devices_extension_state_check CHECK (
  jsonb_typeof(extension_state) = 'object'
  AND extension_state - 'chrome' - 'edge' = '{}'::jsonb
) NOT VALID;
ALTER TABLE devices ADD CONSTRAINT devices_revision_floor_check CHECK (revision_floor >= 0) NOT VALID;

CREATE TABLE device_rate_buckets (
  organization_id  uuid NOT NULL,
  device_id        uuid NOT NULL,
  bucket           text NOT NULL CHECK (bucket ~ '^[a-z_]{1,40}$'),
  tokens           double precision NOT NULL,
  updated_at       timestamptz NOT NULL,
  PRIMARY KEY (device_id, bucket),
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);
ALTER TABLE device_rate_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_rate_buckets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON device_rate_buckets USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));

CREATE TABLE device_leases (
  organization_id  uuid NOT NULL,
  device_id        uuid NOT NULL,
  name             text NOT NULL CHECK (name ~ '^[a-z_]{1,40}$'),
  holder           uuid NOT NULL,
  held_until       timestamptz NOT NULL,
  PRIMARY KEY (device_id, name),
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);
ALTER TABLE device_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_leases FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON device_leases USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));

CREATE TABLE policy_revision_saves (
  organization_id  uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  revision         integer NOT NULL CHECK (revision >= 0),
  saved_at         timestamptz NOT NULL,
  observed_at      timestamptz
);
ALTER TABLE policy_revision_saves ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_revision_saves FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policy_revision_saves USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));
