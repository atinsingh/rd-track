-- OK-110a (FR-18, FR-78, RK-15; ADR-0013): one computer belongs to one child, and a reinstall
-- keeps counting the same budget.
--
-- `devices.install_fingerprint_hmac` is copied at enrolment from the approved link request
-- (HMAC with the server pepper; never returned by any route). `devices.replaced_by` points an
-- old row at the device that re-enrolled the same computer for the same child, in the same
-- family; budgets fold the rows of one computer with max() per local date.
--
-- Locks (README "Locks"): `devices` is an inherited Track table. Nullable columns without a
-- default; the CHECK and the foreign key are added NOT VALID here (brief lock, no scan) and
-- validated in 058, which also builds the lookup index CONCURRENTLY.
-- Rollback: ALTER TABLE devices DROP COLUMN replaced_by, DROP COLUMN install_fingerprint_hmac;
-- DROP INDEX devices_fingerprint (058).

ALTER TABLE devices ADD COLUMN install_fingerprint_hmac text;
ALTER TABLE devices ADD COLUMN replaced_by uuid;
ALTER TABLE devices ADD CONSTRAINT devices_fingerprint_hmac_hex CHECK (install_fingerprint_hmac ~ '^[0-9a-f]{64}$') NOT VALID;
ALTER TABLE devices ADD CONSTRAINT devices_replaced_by_fk FOREIGN KEY (organization_id, replaced_by) REFERENCES devices (organization_id, id) ON DELETE SET NULL (replaced_by) NOT VALID;
