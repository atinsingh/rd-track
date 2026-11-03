-- OK-142a (FR-4, NFR-9, E14, ADR-0006; architecture §4.3 `pending_profile_changes`, §5.2):
-- downgrade protection. An edit of a teen's birth year, birth month or jurisdiction that would
-- make them detail tier is not applied: it is held here, and the profile (and its
-- `category_tier_from`) stays as it is. OK-142b delivers the notice to the teen's device, sets
-- `delivered_at` (then `effective_at` = delivered + 7 days) and applies the change by job; a
-- parent may cancel it first (`cancelled_at`).
--
-- - `changes` holds only the three fields that move the tier boundary (a CHECK): never a name.
-- - One open change per child (a partial unique index): a new downgrading edit replaces it.
-- - A family table: organization_id NOT NULL, FORCE RLS with the tenant policy, the composite
--   foreign key to `child_profiles` with cascade (the erasure branch also deletes it explicitly,
--   `CHILD_ERASURE_TABLES`). Retention (OK-148): 90 days after it was applied or cancelled.
--
-- Locks: a new, empty family table; nothing inherited is touched.
--
-- Rollback: DROP TABLE pending_profile_changes.

CREATE TABLE pending_profile_changes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  changes          jsonb NOT NULL CHECK (
    jsonb_typeof(changes) = 'object' AND changes <> '{}'::jsonb
    AND changes - 'birth_year' - 'birth_month' - 'jurisdiction' = '{}'::jsonb
  ),
  requested_by     uuid REFERENCES users (id) ON DELETE SET NULL,
  requested_at     timestamptz NOT NULL,
  delivered_at     timestamptz,
  acknowledged_at  timestamptz,
  effective_at     timestamptz,
  applied_at       timestamptz,
  cancelled_at     timestamptz,
  cancelled_by     uuid REFERENCES users (id) ON DELETE SET NULL,
  CHECK (applied_at IS NULL OR cancelled_at IS NULL),
  CHECK (effective_at IS NULL OR delivered_at IS NOT NULL),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX pending_profile_changes_open ON pending_profile_changes (child_id) WHERE applied_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX pending_profile_changes_child ON pending_profile_changes (organization_id, child_id, requested_at);
ALTER TABLE pending_profile_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_profile_changes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pending_profile_changes USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));
