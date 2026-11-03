-- OK-145 (FR-17, NFR-25; architecture §4.3 `config_flags`, §5 `GET /v1/family` `platforms`): the
-- global configuration flags. Legal and release outcomes are configuration, not code: turning a
-- flag on changes what the apps say with no deploy. Global (no family rows): rd_app and
-- rd_system read it; only rd_platform writes it (through /platform, with a second operator's
-- approval, `changed_by` and `approved_by`; that console is E3).
-- New table only, empty before this file: no lock on a populated table.
-- Rollback: DROP TABLE config_flags (nothing references it).
CREATE TABLE IF NOT EXISTS config_flags (
  key          text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_.]{0,62}$'),
  -- ISO 3166 code as in jurisdiction_rules, or ZZ for everywhere.
  jurisdiction text NOT NULL DEFAULT 'ZZ' CHECK (jurisdiction ~ '^([A-Z]{2}(-[A-Z0-9]{1,3})?|ZZ|EU)$'),
  -- A client platform, or `any`.
  platform     text NOT NULL DEFAULT 'any' CHECK (platform IN ('any', 'computer', 'android', 'ios', 'chromebook', 'macos', 'windows', 'linux')),
  value        jsonb NOT NULL,
  changed_by   uuid,
  approved_by  uuid,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, jurisdiction, platform)
);
REVOKE ALL ON config_flags FROM rd_app, rd_platform, rd_system;
GRANT SELECT ON config_flags TO rd_app, rd_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON config_flags TO rd_platform;

-- R1 (FR-17, FR-18): computers connect; Android (R2) and iPhone (R3) are "Coming soon";
-- Chromebook is "Coming later". Values: "available" | "coming_soon" | "coming_later".
INSERT INTO config_flags (key, jurisdiction, platform, value) VALUES
  ('platform_availability', 'ZZ', 'computer', '"available"'),
  ('platform_availability', 'ZZ', 'android', '"coming_soon"'),
  ('platform_availability', 'ZZ', 'ios', '"coming_soon"'),
  ('platform_availability', 'ZZ', 'chromebook', '"coming_later"')
ON CONFLICT DO NOTHING;
