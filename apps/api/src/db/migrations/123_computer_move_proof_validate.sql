-- migrate: no-transaction
-- Batch 2b gate, lane 1, second step of 122 (README "Locks"): validate the CHECK 122 replaced NOT
-- VALID on the populated `notifications` table. VALIDATE takes only SHARE UPDATE EXCLUSIVE;
-- re-running it is a no-op.
-- Rollback: nothing (see 122).
ALTER TABLE notifications VALIDATE CONSTRAINT notifications_email_template_check;
