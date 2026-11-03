-- OK-153 (NFR-10; code counsel Batch 2 CCb-12): at 10k families the steady housekeeping writes
-- (a token per heartbeat, ask, read and upload; a lease per held sync) are the load. The two
-- tables that hold them are disposable after a crash (a bucket refills, a lease expires), so
-- they need no WAL, and with half of each page left free their updates stay HOT.
--
-- Both are small family-only tables (061; no Track rows). SET UNLOGGED rewrites the table under
-- an ACCESS EXCLUSIVE lock, which for a table of one row per device and bucket is brief; a
-- crash or a failover to a replica empties them (every device then has full buckets and no
-- lease: the safe side). UNLOGGED tables are not on the read replicas.
--
-- Rollback: ALTER TABLE device_rate_buckets SET LOGGED, RESET (fillfactor);
--           ALTER TABLE device_leases SET LOGGED, RESET (fillfactor);

ALTER TABLE device_rate_buckets SET UNLOGGED, SET (fillfactor = 50);
ALTER TABLE device_leases SET UNLOGGED, SET (fillfactor = 50);
