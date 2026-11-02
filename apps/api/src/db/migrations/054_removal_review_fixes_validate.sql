-- migrate: no-transaction
-- v1.2 review fixes, second step (README "Locks"): validate the CHECKs 053 added NOT VALID on the
-- populated `devices` and `notifications` tables. VALIDATE takes only SHARE UPDATE EXCLUSIVE; re-running it is a no-op.
-- Rollback: nothing (see 053).
ALTER TABLE devices VALIDATE CONSTRAINT devices_protection_state_check;
ALTER TABLE devices VALIDATE CONSTRAINT devices_protection_reason_check;
ALTER TABLE notifications VALIDATE CONSTRAINT notifications_email_template_check;
