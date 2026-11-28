-- OK-133 (FR-37, FR-38, FR-5, ADR-0006, ADR-0011; architecture §4.3, §5.4 step 9): the alerts
-- module on the `family_alerts` table OK-155 created (055).
--
-- 1. A category-tier row never holds an app, a domain, a browser or minutes: the writer
--    validates `data` against its kind's schema for the tier (packages/contracts alerts.ts);
--    this CHECK is the backstop (the weekly privacy check, OK-152, counts the same keys). A
--    detail row stored before a teen switch keeps its `tier_at_write` and is shaped at read.
-- 2. The open alerts of a device by kind: "Back online" and "the extension is back" close them,
--    and the 24 h dedupe of FR-38 (a)–(c) looks there first.
-- 3. `rules_limit_history`: the limits a child had at each revision that changed them, so a
--    limit event (`usage.v1` `limit_events[]`, `{rule, rule_index, revision}`) is resolved to the
--    app of THAT revision and, for a teen, mapped through `category_map` to a category before
--    the alert is written (never an app on the wire, §5.4). Written by every rules save for the
--    children it reaches; a revision with no row reads the latest row before it. Rules are the
--    parents' settings, not activity. Retention (OK-148): rows older than 8 days, except each
--    child's latest, may go (a signed document is valid 8 days).
--
-- `family_alerts` and `rules_limit_history` are family-only tables (no Track rows): no lock
-- concern (migrations/README.md).
--
-- Rollback: DROP TABLE rules_limit_history; DROP INDEX family_alerts_open;
-- ALTER TABLE family_alerts DROP CONSTRAINT family_alerts_category_data;

ALTER TABLE family_alerts ADD CONSTRAINT family_alerts_category_data
  CHECK (tier_at_write = 'detail' OR NOT (data ?| array['app', 'domain', 'browser', 'minutes']));

CREATE INDEX family_alerts_open ON family_alerts (organization_id, device_id, kind) WHERE closed_at IS NULL;

CREATE TABLE rules_limit_history (
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  revision         bigint NOT NULL CHECK (revision >= 0),
  -- `[{app, minutes}]` as the resolved rules hold them, in rule order (`rule_index`).
  app_limits       jsonb NOT NULL CHECK (jsonb_typeof(app_limits) = 'array'),
  -- `{mon: minutes, …}`: the daily budget per weekday.
  daily_budget     jsonb NOT NULL CHECK (jsonb_typeof(daily_budget) = 'object'),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, child_id, revision),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE
);
ALTER TABLE rules_limit_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE rules_limit_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON rules_limit_history USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));
