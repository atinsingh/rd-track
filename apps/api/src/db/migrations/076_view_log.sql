-- OK-132 (FR-47, NFR-9, NFR-3; architecture §4.3 `view_log`, §6.5): who looked.
--
-- One row per parent, child and surface per 10 minutes: the first view opens the window
-- (`first_at`), later views inside it write nothing (the API checks under an advisory lock).
-- Read by the parents (`GET /v1/family/children/:id/views`) and by the child's device
-- (`GET /v1/device/views`): being watched is never secret. Surfaces: the day (OK-129), the
-- activity (OK-136), the alerts (OK-133); `location` joins with R2. 90-day retention (OK-148).
--
-- The viewer's row going (a parent removed) keeps the log: `viewer_id` becomes NULL and the
-- list reads "A parent". A family table: organization_id, FORCE RLS, the composite FK (the
-- OK-103 lint). New and empty: no lock concern.
--
-- Rollback: DROP TABLE view_log;

CREATE TABLE view_log (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  viewer_id        uuid REFERENCES users (id) ON DELETE SET NULL,
  surface          text NOT NULL CHECK (surface IN ('day', 'activity', 'alerts', 'location')),
  first_at         timestamptz NOT NULL,
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX view_log_child ON view_log (organization_id, child_id, first_at DESC);
CREATE INDEX view_log_window ON view_log (child_id, viewer_id, surface, first_at DESC);
ALTER TABLE view_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE view_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON view_log USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));
