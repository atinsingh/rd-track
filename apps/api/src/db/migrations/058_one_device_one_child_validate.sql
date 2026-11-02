-- migrate: no-transaction
-- OK-110a: validate 057's constraints (SHARE UPDATE EXCLUSIVE, no write lock) and build the
-- fingerprint lookup without blocking writes. Safe to re-run.
ALTER TABLE devices VALIDATE CONSTRAINT devices_fingerprint_hmac_hex;
ALTER TABLE devices VALIDATE CONSTRAINT devices_replaced_by_fk;
CREATE INDEX CONCURRENTLY IF NOT EXISTS devices_fingerprint ON devices (organization_id, install_fingerprint_hmac) WHERE install_fingerprint_hmac IS NOT NULL;
