-- migrate: no-transaction
-- OK-156: validate 061's CHECKs on the inherited `devices` table (SHARE UPDATE EXCLUSIVE, no
-- write lock). Safe to re-run.
ALTER TABLE devices VALIDATE CONSTRAINT devices_account_type_check;
ALTER TABLE devices VALIDATE CONSTRAINT devices_extension_state_check;
ALTER TABLE devices VALIDATE CONSTRAINT devices_revision_floor_check;
