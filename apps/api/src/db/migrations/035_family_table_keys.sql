-- OK-103 (ADR-0013/0014): composite keys for family tables, and the data-access log.
--
-- Targets of the composite foreign keys every family table carries, so a row can never pair
-- one family's organization_id with another family's child or device.
ALTER TABLE child_profiles ADD CONSTRAINT child_profiles_org_user UNIQUE (organization_id, user_id);
ALTER TABLE devices ADD CONSTRAINT devices_org_id UNIQUE (organization_id, id);

-- Family rules: a child's document belongs to the child's own family.
ALTER TABLE family_rules ADD CONSTRAINT family_rules_child_same_org
  FOREIGN KEY (organization_id, child_user_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE;

-- Applied-revision receipts: the device belongs to the receipt's family.
ALTER TABLE policy_receipts ADD CONSTRAINT policy_receipts_device_same_org
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE;

-- Who read a family's data outside the family's own sessions (NFR-26, RC-11): platform reads
-- under a support grant, exports, bulk reads. Global (no RLS): rd_app has no grant at all;
-- only rd_platform and rd_system read it. child_id has no foreign key, so erasing a child
-- never cascades into it. Kept 2 years (retention, OK-148).
CREATE TABLE data_access_log (
  id               bigserial PRIMARY KEY,
  actor_type       text NOT NULL CHECK (actor_type IN ('operator', 'export', 'job')),
  actor_id         uuid,
  organization_id  uuid NOT NULL,
  child_id         uuid,
  surface          text NOT NULL,
  grant_id         uuid,
  row_count        integer NOT NULL DEFAULT 0,
  at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX data_access_log_org_at ON data_access_log (organization_id, at DESC);
REVOKE ALL ON data_access_log FROM rd_app, rd_platform, rd_system;
GRANT SELECT, INSERT ON data_access_log TO rd_platform;
GRANT SELECT, INSERT, DELETE ON data_access_log TO rd_system;
