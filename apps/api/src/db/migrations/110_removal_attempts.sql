-- OK-163b (FR-7, FR-38 case (d), FR-87, FR-28, FR-34; ADR-0016; architecture §16.1; code counsel
-- v1.2 CC-6, CC-9; Batch 2 CCb-5): the attempt alert and the `removal` request.
--
-- 1. `device_removal_events` (051) becomes idempotent and tolerant (CC-6): an optional
--    `event_id` (a UUID the device makes once per event) unique per device, so a resend is a
--    `duplicate`, stored and counted once; a kind this server doesn't know is stored as `other`
--    (never refusing the batch). The alert itself is written by the API inline (the alerts
--    module, kind `removal_attempt`).
-- 2. At most one open `removal` request per device (FR-34, CCb-5). 063's one-open-per-child index
--    already leaves `removal` out; this is the per-device backstop the service checks first.
--
-- 3. Two family email templates (CCb-5, CC-9): `removal_request` (to the parents) and
--    `removal_approved` (to the co-parent). `notifications` is a populated Track table: the CHECK
--    is replaced NOT VALID (111 validates it).
--
-- 1 and 2 are on family-only tables (no Track rows): no lock concern (migrations/README.md "Locks").
--
-- Rollback: re-create notifications_email_template_check as in 053 (once no row holds a new
-- template); DROP INDEX time_requests_one_open_removal; DROP INDEX device_removal_events_event_id;
-- DELETE FROM device_removal_events WHERE kind = 'other'; ALTER TABLE device_removal_events
-- DROP COLUMN event_id, DROP CONSTRAINT device_removal_events_kind_check, ADD CONSTRAINT
-- device_removal_events_kind_check CHECK (kind IN ('uninstall', 'stop_service', 'extension',
-- 'permission', 'vpn', 'device_admin', 'admin_uninstall')).

ALTER TABLE device_removal_events ADD COLUMN event_id uuid;
CREATE UNIQUE INDEX device_removal_events_event_id ON device_removal_events (device_id, event_id) WHERE event_id IS NOT NULL;

ALTER TABLE device_removal_events DROP CONSTRAINT device_removal_events_kind_check;
ALTER TABLE device_removal_events ADD CONSTRAINT device_removal_events_kind_check
  CHECK (kind IN ('uninstall', 'stop_service', 'extension', 'permission', 'vpn', 'device_admin', 'admin_uninstall', 'other'));

-- The retention job (OK-148, 90 days like the alerts) deletes by the time received.
CREATE INDEX device_removal_events_received ON device_removal_events (organization_id, received_at);

CREATE UNIQUE INDEX time_requests_one_open_removal ON time_requests (organization_id, device_id)
  WHERE kind = 'removal' AND status IN ('open', 'talking');

ALTER TABLE notifications DROP CONSTRAINT notifications_email_template_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_email_template_check
  CHECK (email_template IN ('new_request', 'needs_attention', 'account_security', 'consent_status', 'removal_protection_changed', 'removal_code_viewed',
                            'removal_request', 'removal_approved')) NOT VALID;
