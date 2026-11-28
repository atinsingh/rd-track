-- Batch 2 review fixes, decisions D2 and D4.
--
-- D2 (CR1b-6): `device-request.v1` minor 1 carries an optional `client_request_id`, a UUID the
-- device makes once per ask. A repeat from the same device within 7 days answers the original
-- 201 and stores nothing. The asks of one child are serialised by the row lock on their
-- `child_profiles` row (requests/index.ts), so the lookup below needs no unique index, and a
-- repeat after 7 days is stored as a new ask.
--
-- D4 (CR1b-3): `devices.clock_skew_s`, the reported clock skew in seconds, clamped to ±365 days
-- by the API (`clock_offset_ms` is an integer of milliseconds and saturates at ±24.8 days).
--
-- Locks (README "Locks"): `time_requests` is a family-only table (empty before families go
-- live). `devices` is an inherited Track table: a nullable column without a default is a
-- catalogue change only (a brief ACCESS EXCLUSIVE lock, no rewrite, no scan).
-- Rollback: DROP INDEX time_requests_client_request, ALTER TABLE time_requests DROP COLUMN
-- client_request_id, ALTER TABLE devices DROP COLUMN clock_skew_s.

ALTER TABLE time_requests ADD COLUMN client_request_id uuid;
CREATE INDEX time_requests_client_request ON time_requests (organization_id, device_id, client_request_id, created_at) WHERE client_request_id IS NOT NULL;
ALTER TABLE devices ADD COLUMN clock_skew_s integer;
