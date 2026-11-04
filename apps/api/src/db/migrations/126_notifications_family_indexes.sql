-- migrate: no-transaction
-- Batch 2b gate, code counsel CCc-8: the family paths on the shared `notifications` table read and
-- write it by family, and until now it had indexes on `user_id` only (001): every hour retention
-- deleted `WHERE organization_id = $1 AND created_at < $2` per family, every answer and expiry
-- resolved `WHERE organization_id = $1 AND ref_type = 'time_request' AND ref_id = ANY(…)`, a
-- reopened alert marks its item unread by `ref_id`, and erasure deletes the child's notices — each
-- a sequential scan of a table every alert, request and Track notice grows.
--
-- `notifications` is an inherited Track table (populated in production): both indexes are built
-- CONCURRENTLY in this no-transaction file (README "Locks"; as 057 and 069), safe to re-run.
-- A failed build leaves an INVALID index: drop it and run again. The plan test is
-- `test/notifications-plan.test.ts`.
--
-- Rollback: DROP INDEX CONCURRENTLY IF EXISTS notifications_org_created, then
--           DROP INDEX CONCURRENTLY IF EXISTS notifications_ref
CREATE INDEX CONCURRENTLY IF NOT EXISTS notifications_org_created ON notifications (organization_id, created_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS notifications_ref ON notifications (organization_id, ref_type, ref_id) WHERE ref_id IS NOT NULL;
