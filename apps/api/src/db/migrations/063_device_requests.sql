-- OK-122 (FR-34, FR-35, FR-36, FR-77; architecture §4.3 `time_requests`, §5.3, §6.4): a
-- child's requests from their device, "more time" and "unblock a site".
--
-- - One row per request; `kind` takes every kind of FR-34 (`unblock_app`, `rule_change` are
--   FR-35b, E2; `removal` is OK-163b), the API accepts `more_time` and `unblock_site` so far.
--   The answer columns (`answer_minutes`, `answer_note`, `answered_by`, `answered_at`) are
--   OK-123's to add with the answer route.
-- - `note` and `target` are stored as the child asked, for every tier (PRD §5.9 "The child's
--   own requests": as asked, the teen chose to send it); they are never logged or emailed.
-- - At most one open request per child (FR-34), `removal` exempt (one per device, OK-163b):
--   a partial unique index, the backstop of the API's check. `talking` counts as open.
-- - `local_date` is the child's local date at creation: the 10-a-day limit and the device's
--   "today" (OK-160) read it.
-- - A protected resource can never be a target (FR-77, S1-14): the API refuses it (422) and
--   the trigger below is the backstop, failing closed when it can't see the child.
-- - Family table: organization_id, FORCE RLS, composite FKs (the OK-103 lint). The device FK
--   sets `device_id` to NULL when the device row goes; the request stays with the child.
--
-- Rollback: DROP TABLE time_requests; DROP FUNCTION time_request_target_guard();

CREATE TABLE time_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  device_id        uuid,
  kind             text NOT NULL CHECK (kind IN ('more_time', 'unblock_site', 'unblock_app', 'rule_change', 'removal')),
  minutes          integer CHECK (minutes IN (15, 30, 60)),
  target           text,
  proposal         jsonb CHECK (proposal IS NULL OR jsonb_typeof(proposal) = 'object'),
  note             text CHECK (char_length(note) <= 140),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'talking', 'approved', 'not_now', 'expired')),
  local_date       date NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  CHECK (expires_at > created_at),
  CHECK (
    (kind = 'more_time' AND minutes IS NOT NULL AND target IS NULL)
    OR (kind = 'unblock_site' AND minutes IS NULL
        AND target ~ '^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$')
    OR (kind = 'unblock_app' AND minutes IS NULL AND target ~ '^[a-z0-9](?:[a-z0-9._+ -]{0,198}[a-z0-9._+-])?$')
    OR (kind IN ('rule_change', 'removal') AND minutes IS NULL AND target IS NULL)
  ),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE SET NULL (device_id)
);
CREATE UNIQUE INDEX time_requests_one_open ON time_requests (organization_id, child_id) WHERE status IN ('open', 'talking') AND kind <> 'removal';
CREATE INDEX time_requests_child_day ON time_requests (organization_id, child_id, local_date);
-- The expiry job (OK-123) reads open requests by expiry.
CREATE INDEX time_requests_open_expiry ON time_requests (expires_at) WHERE status IN ('open', 'talking');
ALTER TABLE time_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON time_requests USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id));

-- FR-77 backstop: a target that is (or is under) a protected domain or a protected app of the
-- child's jurisdiction chain is refused. Not SECURITY DEFINER: it sees what the writer sees,
-- and a child it can't see fails closed.
CREATE FUNCTION time_request_target_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  juris text;
  host text;
  app text;
BEGIN
  IF NEW.target IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT c.jurisdiction INTO juris FROM public.child_profiles c WHERE c.user_id = NEW.child_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'protected_resource';
  END IF;
  IF NEW.kind = 'unblock_site' THEN
    host := public.rd_host_of(NEW.target);
  ELSE
    app := public.rd_app_id_of(NEW.target);
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.protected_resources p
    WHERE p.jurisdiction IN (SELECT public.jurisdiction_chain(juris))
      AND ((host IS NOT NULL AND p.domain IS NOT NULL AND (host = p.domain OR host LIKE '%.' || p.domain))
        OR (app IS NOT NULL AND p.app_id IS NOT NULL AND app = lower(p.app_id)))
  ) THEN
    RAISE EXCEPTION 'protected_resource';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER time_request_target_guard BEFORE INSERT OR UPDATE OF target, kind, child_id ON time_requests
  FOR EACH ROW EXECUTE FUNCTION time_request_target_guard();
