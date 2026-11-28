-- Batch 2b gate, lane 1: CCc-2 (FR-4, E14, R2-9; OK-142a, OK-110b). A hold records why it exists:
--   `parent_edit` — a parent's edit that would make a teen's settings less private (OK-142a): the
--                   parent may withdraw it (`DELETE …/pending-change`);
--   `tombstone`   — a removed teen's computer bound again within 90 days (OK-110b): it guards
--                   against the parent, so `DELETE …/pending-change` refuses it (409
--                   `hold_not_cancellable`) and a superseded one signs no `downgrade_cancelled`.
-- The holds written before this file are backfilled from their audit row
-- (`profile.downgrade_requested` with `reason: 'tombstone'`, OK-110b).
--
-- Locks: `pending_profile_changes` is a family-only table, young and small (a constant default:
-- no rewrite; the CHECK scans it once).
-- Rollback: ALTER TABLE pending_profile_changes DROP COLUMN reason.

ALTER TABLE pending_profile_changes ADD COLUMN reason text NOT NULL DEFAULT 'parent_edit' CHECK (reason IN ('parent_edit', 'tombstone'));

-- Data (as rd_system: RLS applies to the migration owner outside development).
SET LOCAL ROLE rd_system;
SELECT set_config('rd.org_id', '*', true);
UPDATE pending_profile_changes p SET reason = 'tombstone'
WHERE EXISTS (
  SELECT 1 FROM audit_logs a
  WHERE a.organization_id = p.organization_id AND a.action = 'profile.downgrade_requested'
    AND a.metadata->>'change_id' = p.id::text AND a.metadata->>'reason' = 'tombstone'
);
RESET ROLE;
