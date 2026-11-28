-- OK-108 (FR-79, NFR-17, ADR-0004, architecture §4.3): verifiable parental consent records and
-- the gate every [VPC] route checks. A keep-list table (RC-7, OK-161): it must outlive a
-- child's erasure and the account itself (account + 3 years), so it has organization_id and
-- FORCE RLS but no foreign key at all — a cascade would delete the legal record. The parent is
-- checked at insert by family_assert_same_org. Never card data: a Stripe reference at most.
CREATE TABLE family_consent_records (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id           uuid NOT NULL,
  parent_id                 uuid NOT NULL,
  method                    text NOT NULL CHECK (method IN ('stripe_card', 'signed_form', 'seeded')),
  status                    text NOT NULL CHECK (status IN ('pending', 'verified', 'rejected', 'revoked')),
  stripe_payment_intent_id  text CHECK (stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]{1,100}$'),
  form_object_key           text,
  reviewed_by               uuid,
  notice_version            text,
  receipt_sent_at           timestamptz,
  verified_at               timestamptz,
  revoked_reason            text CHECK (revoked_reason ~ '^[a-z_]{1,40}$'),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'verified' OR verified_at IS NOT NULL)
);
CREATE INDEX family_consent_records_org ON family_consent_records (organization_id, created_at DESC);
ALTER TABLE family_consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE family_consent_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON family_consent_records USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));

-- Keep-list tables carry no FK, so the same-organization rule is checked here, as the invoker
-- (in the family's own scope the API sees only its own users).
CREATE FUNCTION family_assert_same_org() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = NEW.parent_id AND organization_id = NEW.organization_id AND org_role IN ('org_admin', 'super_admin')) THEN
    RAISE EXCEPTION 'same_org_required';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER family_consent_records_same_org BEFORE INSERT OR UPDATE OF organization_id, parent_id ON family_consent_records
  FOR EACH ROW EXECUTE FUNCTION family_assert_same_org();

-- Records are never deleted by the API (retention, OK-148, deletes them after account + 3 y).
REVOKE DELETE ON family_consent_records FROM rd_app, rd_platform;
