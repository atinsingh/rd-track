-- OK-161 (RC-7; FR-3, FR-4, FR-14, FR-16c, FR-78, FR-79, NFR-3, NFR-17, LQ-7, ADR-0013;
-- architecture §3.3, §4.3): the keep-list is complete — consent records (042), device
-- attestations (056), and now guardian attestations and children's acknowledgements. They must
-- outlive a child's erasure (deleted at account closure + 3 years by retention, OK-148):
-- organization_id NOT NULL, FORCE RLS and the tenant policy like every family table, but no
-- foreign key to child_profiles or devices, so no cascade can reach them. Pseudonymous: ids,
-- versions, codes and times only; every text column is held to a fixed form by a CHECK (the
-- OK-103 lint checks this for the keep-list).
--
-- 1. `family_assert_same_org()` becomes the one trigger for the keep-list (architecture §4.3):
--    the referenced parent (`parent_id`, or `user_id` for a guardian attestation), child
--    (`child_id`) and device (`device_id`, which must be that child's) belong to the row's
--    organization, else `cross_org_reference` (it was `same_org_required` for consent records).
--    It runs as the invoker: in a family's scope the API sees only its own users and devices, so
--    another family's id fails closed; the system role sees all and the organization is compared.
-- 2. `guardian_attestations` (FR-3, FR-10, FR-11): a parent attests they are the guardian. The
--    table and its trigger now; the flows that write it are E3.
-- 3. `child_acknowledgements` (FR-4, FR-16c): a child acknowledged a notice (a downgrade, the
--    teen switch). The table and its trigger now; `POST /v1/device/acknowledgements` is OK-142b.
-- 4. `family_consent_records.notice_version` and `form_object_key` get CHECKs (NOT VALID here,
--    validated in 068): a keep-list row holds no free text.
--
-- Locks: two new tables; `family_consent_records` gets NOT VALID CHECKs (brief lock, no scan).
--
-- Rollback: DROP TABLE child_acknowledgements, guardian_attestations; ALTER TABLE
-- family_consent_records DROP CONSTRAINT family_consent_records_notice_version_check, DROP CONSTRAINT
-- family_consent_records_form_object_key_check; recreate family_assert_same_org() from 042.

CREATE OR REPLACE FUNCTION family_assert_same_org() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  r jsonb := to_jsonb(NEW);
  parent uuid := coalesce(r->>'parent_id', CASE WHEN TG_TABLE_NAME = 'guardian_attestations' THEN r->>'user_id' END)::uuid;
  child uuid := (r->>'child_id')::uuid;
  device uuid := (r->>'device_id')::uuid;
BEGIN
  IF parent IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.users WHERE id = parent AND organization_id = NEW.organization_id AND org_role IN ('org_admin', 'super_admin')) THEN
    RAISE EXCEPTION 'cross_org_reference';
  END IF;
  IF child IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.users WHERE id = child AND organization_id = NEW.organization_id AND org_role = 'child') THEN
    RAISE EXCEPTION 'cross_org_reference';
  END IF;
  IF device IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.devices WHERE id = device AND organization_id = NEW.organization_id AND (child IS NULL OR user_id = child)) THEN
    RAISE EXCEPTION 'cross_org_reference';
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE guardian_attestations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL,
  user_id            uuid NOT NULL,
  statement_version  text NOT NULL CHECK (statement_version ~ '^[a-z0-9-]{1,40}$'),
  context            text NOT NULL CHECK (context IN ('signup', 'add_child', 'invite', 'consent')),
  attested_at        timestamptz NOT NULL
);
CREATE INDEX guardian_attestations_org ON guardian_attestations (organization_id, attested_at);
ALTER TABLE guardian_attestations ENABLE ROW LEVEL SECURITY;
ALTER TABLE guardian_attestations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON guardian_attestations USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));
CREATE TRIGGER guardian_attestations_same_org BEFORE INSERT OR UPDATE OF organization_id, user_id ON guardian_attestations
  FOR EACH ROW EXECUTE FUNCTION family_assert_same_org();
REVOKE DELETE ON guardian_attestations FROM rd_app, rd_platform;

CREATE TABLE child_acknowledgements (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  device_id        uuid,
  kind             text NOT NULL CHECK (kind IN ('downgrade', 'teen_switch', 'notice')),
  version          text NOT NULL CHECK (version ~ '^[A-Za-z0-9._-]{1,40}$'),
  acknowledged_at  timestamptz NOT NULL
);
CREATE INDEX child_acknowledgements_child ON child_acknowledgements (organization_id, child_id, acknowledged_at);
ALTER TABLE child_acknowledgements ENABLE ROW LEVEL SECURITY;
ALTER TABLE child_acknowledgements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON child_acknowledgements USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));
CREATE TRIGGER child_acknowledgements_same_org BEFORE INSERT OR UPDATE OF organization_id, child_id, device_id ON child_acknowledgements
  FOR EACH ROW EXECUTE FUNCTION family_assert_same_org();
REVOKE DELETE ON child_acknowledgements FROM rd_app, rd_platform;

ALTER TABLE family_consent_records ADD CONSTRAINT family_consent_records_notice_version_check CHECK (notice_version ~ '^[A-Za-z0-9._-]{1,40}$') NOT VALID;
ALTER TABLE family_consent_records ADD CONSTRAINT family_consent_records_form_object_key_check CHECK (form_object_key ~ '^[A-Za-z0-9/._-]{1,512}$') NOT VALID;
