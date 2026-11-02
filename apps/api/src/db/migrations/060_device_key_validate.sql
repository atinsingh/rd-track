-- migrate: no-transaction
-- OK-111: validate 059's NOT VALID constraints on devices (SHARE UPDATE EXCLUSIVE). Safe to re-run.
ALTER TABLE devices VALIDATE CONSTRAINT devices_public_key_b64;
ALTER TABLE devices VALIDATE CONSTRAINT devices_os_check;
