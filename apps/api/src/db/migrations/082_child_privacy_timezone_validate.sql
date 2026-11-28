-- migrate: no-transaction
-- OK-140: validates the CHECK added NOT VALID in 078 (SHARE UPDATE EXCLUSIVE only; README "Locks").
-- Rollback: nothing to undo (078's rollback drops the constraint).
ALTER TABLE child_profiles VALIDATE CONSTRAINT child_profiles_timezone_pending_pair;
