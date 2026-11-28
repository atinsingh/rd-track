-- Counsel F4: usage.v1 carries a per-device monotonic `seq`. The day's snapshot remembers the
-- seq (and the client's sent_at) it came from, so an older or repeated batch never overwrites
-- it. screen_time_days is a family table, empty in production; ADD COLUMN without a default
-- is a catalogue-only change.
ALTER TABLE screen_time_days ADD COLUMN seq bigint CHECK (seq > 0);
ALTER TABLE screen_time_days ADD COLUMN sent_at timestamptz;
