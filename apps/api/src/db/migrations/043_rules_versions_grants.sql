-- OK-112 (FR-21, FR-25, ADR-0008, architecture §4.3): a per-document version for optimistic
-- concurrency (an edit to one child never makes another child's editor stale), and rule
-- grants — approved requests that the resolver unions into the rules without touching the
-- parent's documents.
ALTER TABLE family_rules ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1);

CREATE TABLE rule_grants (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('domain', 'app')),
  target           text NOT NULL CHECK (length(target) BETWEEN 1 AND 253),
  request_id       uuid,
  granted_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  revoked_at       timestamptz,
  CHECK (kind <> 'domain' OR target ~ '^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX rule_grants_org_child ON rule_grants (organization_id, child_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX rule_grants_one_active ON rule_grants (child_id, kind, target) WHERE revoked_at IS NULL;
ALTER TABLE rule_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE rule_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON rule_grants USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));
