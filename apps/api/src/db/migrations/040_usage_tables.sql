-- OK-105a (ADR-0006, ADR-0007, architecture §4.3): the family usage tables the visibility
-- builders read. Day snapshots per child, device and local date. Every table carries
-- organization_id with FORCE RLS and the composite keys (OK-103 lint). The detail-only
-- tables (apps, sites, videos, blocked targets) get their database guard in OK-105b.

CREATE FUNCTION product_category_ok(c text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT c IN ('social', 'video', 'games', 'school', 'creativity', 'communication', 'browsing', 'other')
$$;

-- Both tiers: total minutes per day (protected time excluded on the device).
CREATE TABLE screen_time_days (
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  device_id        uuid NOT NULL,
  local_date       date NOT NULL,
  minutes          integer NOT NULL CHECK (minutes BETWEEN 0 AND 1440),
  bonus_applied    integer NOT NULL DEFAULT 0 CHECK (bonus_applied >= 0),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, device_id, local_date),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);

-- Both tiers: minutes per product category per day.
CREATE TABLE usage_category_days (
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  device_id        uuid NOT NULL,
  local_date       date NOT NULL,
  category         text NOT NULL CHECK (product_category_ok(category)),
  minutes          integer NOT NULL CHECK (minutes BETWEEN 0 AND 1440),
  PRIMARY KEY (child_id, device_id, local_date, category),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);

-- Detail tier only (guarded by trigger, OK-105b): minutes per app per day.
CREATE TABLE usage_app_days (
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  device_id        uuid NOT NULL,
  local_date       date NOT NULL,
  app_id           text NOT NULL CHECK (length(app_id) BETWEEN 1 AND 200),
  app_name         text NOT NULL CHECK (length(app_name) BETWEEN 1 AND 200),
  category         text NOT NULL CHECK (product_category_ok(category)),
  minutes          integer NOT NULL CHECK (minutes BETWEEN 0 AND 1440),
  PRIMARY KEY (child_id, device_id, local_date, app_id),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);

-- Detail tier only: registrable domains (never a URL, path or query: NFR-1).
CREATE TABLE activity_sites (
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  device_id        uuid NOT NULL,
  local_date       date NOT NULL,
  domain           text NOT NULL CHECK (domain ~ '^[a-z0-9.-]+$' AND length(domain) <= 253),
  category         text NOT NULL CHECK (product_category_ok(category)),
  minutes          integer CHECK (minutes BETWEEN 0 AND 1440),
  visits           integer NOT NULL DEFAULT 0 CHECK (visits >= 0),
  PRIMARY KEY (child_id, device_id, local_date, domain),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);

-- Detail tier only, and only where titles are on for the jurisdiction (LQ-2).
CREATE TABLE video_views (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  device_id        uuid NOT NULL,
  local_date       date NOT NULL,
  title            text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  category         text NOT NULL CHECK (product_category_ok(category)),
  minutes          integer NOT NULL CHECK (minutes BETWEEN 0 AND 1440),
  started_at       timestamptz NOT NULL,
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);

-- Both tiers: a teen's rows have target '*' (a count only, FR-44); summed across devices at read.
CREATE TABLE blocked_attempts (
  organization_id  uuid NOT NULL,
  child_id         uuid NOT NULL,
  device_id        uuid NOT NULL,
  local_date       date NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('site', 'app')),
  target           text NOT NULL CHECK (length(target) BETWEEN 1 AND 253),
  count            integer NOT NULL CHECK (count >= 0),
  PRIMARY KEY (child_id, device_id, local_date, kind, target),
  FOREIGN KEY (organization_id, child_id) REFERENCES child_profiles (organization_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['screen_time_days', 'usage_category_days', 'usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts'] LOOP
    EXECUTE format('CREATE INDEX %I ON %I (organization_id, child_id, local_date)', t || '_org_child_date', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (rd_org_visible(organization_id)) WITH CHECK (rd_org_visible(organization_id))', t);
  END LOOP;
END $$;
