-- OK-113 / OK-116a (FR-31, FR-43, FR-44, ADR-0011, architecture §4.3): the global category map.
-- An app id or a registrable domain maps to one of the eight product categories. Global (no
-- family rows): rd_app reads it, only the curator (rd_platform) writes it. Its version travels
-- in the signed rules (`category_map_version`) and fills a missing category at ingestion.
CREATE TABLE category_map (
  key_type  text NOT NULL CHECK (key_type IN ('app', 'domain')),
  platform  text NOT NULL CHECK (platform IN ('any', 'macos', 'windows', 'linux', 'android', 'ios')),
  key       text NOT NULL CHECK (length(key) BETWEEN 1 AND 253),
  category  text NOT NULL CHECK (product_category_ok(category)),
  source    text NOT NULL CHECK (source IN ('store', 'ut1', 'curated')),
  version   integer NOT NULL CHECK (version >= 1),
  PRIMARY KEY (key_type, platform, key)
);
REVOKE ALL ON category_map FROM rd_app, rd_platform, rd_system;
GRANT SELECT ON category_map TO rd_app, rd_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON category_map TO rd_platform;

-- A small curated starting set (version 1); the curator's list replaces it (ADR-0011).
INSERT INTO category_map (key_type, platform, key, category, source, version) VALUES
  ('app', 'any', 'com.mojang.minecraft', 'games', 'curated', 1),
  ('app', 'any', 'com.roblox.client', 'games', 'curated', 1),
  ('app', 'any', 'com.google.chrome', 'browsing', 'curated', 1),
  ('app', 'any', 'com.apple.safari', 'browsing', 'curated', 1),
  ('app', 'any', 'com.microsoft.edge', 'browsing', 'curated', 1),
  ('app', 'any', 'com.discord', 'communication', 'curated', 1),
  ('app', 'any', 'com.spotify.client', 'creativity', 'curated', 1),
  ('domain', 'any', 'youtube.com', 'video', 'curated', 1),
  ('domain', 'any', 'roblox.com', 'games', 'curated', 1),
  ('domain', 'any', 'khanacademy.org', 'school', 'curated', 1),
  ('domain', 'any', 'wikipedia.org', 'school', 'curated', 1),
  ('domain', 'any', 'tiktok.com', 'social', 'curated', 1),
  ('domain', 'any', 'instagram.com', 'social', 'curated', 1);
