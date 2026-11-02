-- migrate: no-transaction
-- OK-123: validate 064's constraints on `time_requests` (SHARE UPDATE EXCLUSIVE, no write
-- lock). Safe to re-run.
ALTER TABLE time_requests VALIDATE CONSTRAINT time_requests_answer_minutes_check;
ALTER TABLE time_requests VALIDATE CONSTRAINT time_requests_answer_note_check;
ALTER TABLE time_requests VALIDATE CONSTRAINT time_requests_answered_check;
ALTER TABLE time_requests VALIDATE CONSTRAINT time_requests_answer_minutes_kind_check;
ALTER TABLE time_requests VALIDATE CONSTRAINT time_requests_answered_by_fkey;
