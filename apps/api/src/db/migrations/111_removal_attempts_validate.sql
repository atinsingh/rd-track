-- migrate: no-transaction
-- OK-163b, second step (README "Locks"): validate the CHECK 110 replaced NOT VALID on the
-- populated `notifications` table. VALIDATE takes only SHARE UPDATE EXCLUSIVE; re-running it is a no-op.
-- Rollback: nothing (see 110).
ALTER TABLE notifications VALIDATE CONSTRAINT notifications_email_template_check;
