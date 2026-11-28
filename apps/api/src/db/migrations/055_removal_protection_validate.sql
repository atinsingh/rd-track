-- migrate: no-transaction
-- OK-163a, second step (README "Locks"): validate the CHECKs 051 added NOT VALID on the populated
-- `devices` table. VALIDATE takes only SHARE UPDATE EXCLUSIVE; re-running it is a no-op.
-- Rollback: nothing (see 051).
ALTER TABLE devices VALIDATE CONSTRAINT devices_removal_protection_check;
ALTER TABLE devices VALIDATE CONSTRAINT devices_removal_secret_version_check;
ALTER TABLE devices VALIDATE CONSTRAINT devices_lifecycle_state_check;
ALTER TABLE devices VALIDATE CONSTRAINT devices_lifecycle_reason_check;
ALTER TABLE devices VALIDATE CONSTRAINT devices_credential_status_check;
