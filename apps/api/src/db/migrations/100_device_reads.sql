-- OK-139 (FR-45, NFR-26; architecture §5.3, §8.4; S2-14): the child's device reads the parents'
-- surfaces about itself (activity, day, alerts, requests, who looked, transparency). Every read
-- shares one budget of 30 a minute per credential (`device_rate_buckets`, bucket
-- `request_reads`); a credential reading more than 10 times a minute for 5 consecutive minutes
-- is recorded once per 5-minute window in `data_access_log`.
--
-- 1. `device_read_minutes`: reads served per device and minute (a counter, ids only), kept a few
--    minutes by the read path itself and a day by retention (OK-148). A family table: FORCE RLS,
--    the tenant policy, the composite foreign key to `devices`; it is in DEVICE_ERASURE_TABLES.
-- 2. `data_access_log` (global, rd_platform/rd_system only, RC-11) gains the `device` actor, a
--    `reason` and the `window_start` of a sustained-read row; one row per device and window at
--    most (a partial unique index), and no two rows of one device less than 5 minutes apart (the
--    writer checks it under a lock).
-- 3. `rd_log_device_read_rate(device, window_start)`: the one writer of those rows, a SECURITY
--    DEFINER function owned by rd_system (allow-list, OK-101b). It runs in the caller's family
--    scope (it does not set rd.org_id), so it finds the device only in the caller's own family.
--
-- Locks: a new empty family table; `data_access_log` is global and small (operator reads only):
-- the CHECK swap and the new nullable columns are catalogue changes plus one short scan.
-- Rollback: DROP FUNCTION rd_log_device_read_rate(uuid, timestamptz); DROP TABLE
-- device_read_minutes; DROP INDEX data_access_log_device_window; ALTER TABLE data_access_log DROP
-- COLUMN window_start, DROP COLUMN reason; restore the actor_type CHECK of 035.

CREATE TABLE device_read_minutes (
  organization_id  uuid NOT NULL,
  device_id        uuid NOT NULL,
  minute           timestamptz NOT NULL,
  reads            integer NOT NULL CHECK (reads >= 0),
  PRIMARY KEY (device_id, minute),
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX device_read_minutes_org ON device_read_minutes (organization_id, minute);
ALTER TABLE device_read_minutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_read_minutes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON device_read_minutes USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));

ALTER TABLE data_access_log DROP CONSTRAINT data_access_log_actor_type_check;
ALTER TABLE data_access_log ADD CONSTRAINT data_access_log_actor_type_check CHECK (actor_type IN ('operator', 'export', 'job', 'device'));
ALTER TABLE data_access_log ADD COLUMN reason text CHECK (reason ~ '^[a-z_]{1,40}$');
ALTER TABLE data_access_log ADD COLUMN window_start timestamptz;
CREATE UNIQUE INDEX data_access_log_device_window ON data_access_log (actor_id, window_start) WHERE reason = 'device_read_rate';

CREATE FUNCTION rd_log_device_read_rate(p_device uuid, p_window_start timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_scope text := current_setting('rd.org_id', true);
  v_org uuid;
  v_child uuid;
BEGIN
  -- One family's scope only: never the system scope, never none.
  IF v_scope IS NULL OR v_scope !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'family_scope_required';
  END IF;
  SELECT d.organization_id, d.user_id INTO v_org, v_child FROM public.devices d
  WHERE d.id = p_device AND d.organization_id = v_scope::uuid;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'device_not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('device_read_rate:' || p_device::text));
  -- One row per 5-minute window: none while an earlier row's window overlaps this one.
  IF EXISTS (SELECT 1 FROM public.data_access_log l WHERE l.reason = 'device_read_rate' AND l.actor_id = p_device
             AND l.window_start > p_window_start - interval '5 minutes') THEN
    RETURN false;
  END IF;
  INSERT INTO public.data_access_log (actor_type, actor_id, organization_id, child_id, surface, row_count, at, reason, window_start)
  VALUES ('device', p_device, v_org, v_child, 'device_reads', 0, p_window_start + interval '5 minutes', 'device_read_rate', p_window_start);
  RETURN true;
END $$;
ALTER FUNCTION rd_log_device_read_rate(uuid, timestamptz) OWNER TO rd_system;
REVOKE ALL ON FUNCTION rd_log_device_read_rate(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rd_log_device_read_rate(uuid, timestamptz) TO rd_app;
