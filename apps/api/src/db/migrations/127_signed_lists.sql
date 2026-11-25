-- OK-1001, OK-208 (ADR-0005, ADR-0011; architecture §4.3 `signed_lists`): the site lists a
-- device holds (gambling, social media), from UT1 (Université Toulouse Capitole, CC BY-SA 4.0)
-- plus Openkin's own additions. Global: no family rows. rd_app reads it to sign a list for a
-- device and to put the current versions in the signed rules; only rd_platform imports a new
-- version (`src/cli/import-list.ts`). The last 3 versions of each list are kept.
CREATE TABLE signed_lists (
  list         text NOT NULL CHECK (list IN ('gambling', 'social')),
  version      integer NOT NULL CHECK (version >= 1),
  -- The sorted domains joined by '\n', gzipped. `sha256` is of the text before compression.
  entries      bytea NOT NULL,
  entry_count  integer NOT NULL CHECK (entry_count BETWEEN 1 AND 200000),
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- Where this version came from (a UT1 download or a pinned mirror commit), for attribution.
  source       text NOT NULL CHECK (length(source) BETWEEN 1 AND 500),
  imported_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (list, version)
);
REVOKE ALL ON signed_lists FROM rd_app, rd_platform, rd_system;
GRANT SELECT ON signed_lists TO rd_app, rd_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON signed_lists TO rd_platform;
