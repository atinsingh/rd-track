-- OK-160 (FR-36, NFR-11; OK-123 AC7): when the child's device first read a request's answer.
-- `answer_to_device_seconds` (answer → first device read; p95 ≤ 60 s, verified in OK-126 and
-- OK-153) is observed once per answer: the read that sets this column observes it.
--
-- Locks: a nullable column with no default and no CHECK on `time_requests`.
--
-- Rollback: ALTER TABLE time_requests DROP COLUMN answer_delivered_at.
ALTER TABLE time_requests ADD COLUMN answer_delivered_at timestamptz;
