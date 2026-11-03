-- OK-140 (FR-13, NFR-18 (e); code counsel Batch 2 CCb-7): a child's privacy defaults and a
-- pending time zone.
--
-- 1. Privacy by default (Law 25 s.9.1): `location_sharing` is off for every child; `youtube_titles`
--    is stored at creation from the jurisdiction's flag (off unless the flag is on), so a later
--    change of the flag never turns a child's setting on by itself.
-- 2. CCb-7: a time zone edit takes effect at the next local midnight of the old zone. The new zone
--    waits in `timezone_pending` until `timezone_effective_at`; the system job
--    `family.timezone_change` applies it and bumps the family's revision. Bonuses, usage and
--    requests keep the `local_date` they were stored with.
--
-- Locks (README "Locks"): `child_profiles` is an inherited table. Constant defaults and nullable
-- columns are catalogue changes only (no rewrite, no scan). The pairing CHECK is added NOT VALID
-- here and validated in 079 (no-transaction).
-- Rollback: ALTER TABLE child_profiles DROP CONSTRAINT child_profiles_timezone_pending_pair,
-- DROP COLUMN timezone_effective_at, DROP COLUMN timezone_pending, DROP COLUMN youtube_titles,
-- DROP COLUMN location_sharing.

ALTER TABLE child_profiles ADD COLUMN location_sharing boolean NOT NULL DEFAULT false;
ALTER TABLE child_profiles ADD COLUMN youtube_titles boolean NOT NULL DEFAULT false;
ALTER TABLE child_profiles ADD COLUMN timezone_pending text;
ALTER TABLE child_profiles ADD COLUMN timezone_effective_at timestamptz;
ALTER TABLE child_profiles ADD CONSTRAINT child_profiles_timezone_pending_pair
  CHECK ((timezone_pending IS NULL) = (timezone_effective_at IS NULL)) NOT VALID;
