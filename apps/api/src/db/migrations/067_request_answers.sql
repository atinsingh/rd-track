-- OK-123 (FR-36, FR-33, NFR-9, ADR-0008; architecture §4.3 `time_requests`, `daily_bonuses`,
-- §5.2, §6.4): a parent answers a child's request.
--
-- 1. `time_requests` gains the answer: `answer_minutes` (the parent's +15/+30/+60, only for an
--    approved `more_time`), `answer_note` (to the child, ≤ 140, never emailed or logged),
--    `answered_by` (the parent; SET NULL if that account goes) and `answered_at`. An answered
--    request (`approved`, `not_now`) always has `answered_at`; nothing else does. The answer is
--    one conditional UPDATE `… WHERE status IN ('open','talking') RETURNING` (first answer wins).
-- 2. `daily_bonuses`: today's extra minutes per child and local date (FR-33, FR-36), the sum of
--    the day's approved minutes; the signed `family-rules.v1` carries today's as `bonus` and
--    Today adds it to the budget. `source` is `request` (an answer) or `parent` (FR-33's
--    "+15 min today", stretch). Family table: organization_id, FORCE RLS, the composite FK to
--    child_profiles (the OK-103 lint). Retention 30 d (architecture §4.4; the family retention
--    job is OK-148).
--
-- Locks: `time_requests` may hold rows in production; the new columns are nullable with no
-- default, and their CHECKs are added NOT VALID here and validated in 065 (no transaction).
-- `daily_bonuses` is new.
--
-- Rollback: DROP TABLE daily_bonuses; ALTER TABLE time_requests DROP COLUMN answer_minutes,
-- DROP COLUMN answer_note, DROP COLUMN answered_by, DROP COLUMN answered_at.

ALTER TABLE time_requests
  ADD COLUMN answer_minutes integer,
  ADD COLUMN answer_note text,
  ADD COLUMN answered_by uuid,
  ADD COLUMN answered_at timestamptz;
ALTER TABLE time_requests ADD CONSTRAINT time_requests_answer_minutes_check CHECK (answer_minutes IN (15, 30, 60)) NOT VALID;
ALTER TABLE time_requests ADD CONSTRAINT time_requests_answer_note_check CHECK (char_length(answer_note) <= 140) NOT VALID;
ALTER TABLE time_requests ADD CONSTRAINT time_requests_answered_check CHECK ((status IN ('approved', 'not_now')) = (answered_at IS NOT NULL)) NOT VALID;
ALTER TABLE time_requests ADD CONSTRAINT time_requests_answer_minutes_kind_check
  CHECK ((answer_minutes IS NOT NULL) = (status = 'approved' AND kind = 'more_time')) NOT VALID;
ALTER TABLE time_requests ADD CONSTRAINT time_requests_answered_by_fkey FOREIGN KEY (answered_by) REFERENCES users (id) ON DELETE SET NULL NOT VALID;

CREATE TABLE daily_bonuses (
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  local_date       date NOT NULL,
  minutes          integer NOT NULL CHECK (minutes BETWEEN 0 AND 1440),
  source           text NOT NULL CHECK (source IN ('request', 'parent')),
  granted_by       uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at       timestamptz NOT NULL,
  PRIMARY KEY (organization_id, child_id, local_date),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE
);
ALTER TABLE daily_bonuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_bonuses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON daily_bonuses USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));
