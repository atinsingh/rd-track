-- migrate: no-transaction
-- CR1b-1 (Batch 2 review; OK-110a AC1, RK-15): one active device per computer in a family.
-- The approval and the enrolment check it under an advisory lock on the fingerprint HMAC
-- (devices/service.ts lockComputer), and the enrolment revokes a reinstalled row before it
-- writes the new one. This partial unique index is the backstop. `devices` is an inherited
-- Track table, so the index is built CONCURRENTLY in a no-transaction file (README "Locks").
-- A partial index cannot back a UNIQUE constraint, so it stays an index.
-- Precondition: no organization has two active rows with one HMAC. None can exist before
-- families go live; on a copy of production, revoke the older row of any pair first.
-- A failed build leaves an INVALID index: drop it, fix the data, and run again.
-- Rollback: DROP INDEX CONCURRENTLY IF EXISTS devices_one_active_per_fingerprint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS devices_one_active_per_fingerprint ON devices (organization_id, install_fingerprint_hmac)
  WHERE credential_status = 'active' AND install_fingerprint_hmac IS NOT NULL;
