-- CR2-3 (ADR-0004 v1.2): the family's consent state is the latest decision. A record is
-- decisive once verified, rejected or revoked; the latest decisive record (by updated_at, the
-- time of its last transition) wins, so a revocation or rejection recorded after a
-- verification closes the gate whatever other records say. Records only move forward:
-- pending → verified | rejected, verified → revoked. method, parent_id, organization_id and
-- created_at never change; verified_at is set once, by the transition to verified. The
-- legal record can't be rewritten by a bug or an injection.
CREATE FUNCTION family_consent_records_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.method IS DISTINCT FROM OLD.method OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NOT (NEW.status = OLD.status
             OR (OLD.status = 'pending' AND NEW.status IN ('verified', 'rejected'))
             OR (OLD.status = 'verified' AND NEW.status = 'revoked'))
     OR (NEW.verified_at IS DISTINCT FROM OLD.verified_at AND NOT (OLD.status = 'pending' AND NEW.status = 'verified')) THEN
    RAISE EXCEPTION 'consent_transition_forbidden';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER family_consent_records_transition BEFORE UPDATE ON family_consent_records
  FOR EACH ROW EXECUTE FUNCTION family_consent_records_transition();
CREATE INDEX family_consent_records_decision ON family_consent_records (organization_id, updated_at DESC) WHERE status <> 'pending';
