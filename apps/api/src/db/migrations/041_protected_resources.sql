-- OK-106 (FR-77, LQ-8, ADR-0012): help lines and health sites, always open and never reported.
--
-- Global, per jurisdiction (a child gets the entries of every code in its fallback chain, so
-- CA-QC children get Canada's lines and Québec's own). rd_app reads it; nobody but /platform
-- with two-person approval (E4, OK-408) writes it. Matching is by registrable domain (and its
-- subdomains) or app id; a phone-only line is listed for the child's app (E2) and protects
-- nothing on the network.
--
-- Source of the seed: each organisation's own public website and the Government of Canada's
-- 988 and 811 pages, read 2026-10. Reviewer: the trust-and-safety advisor (named review and
-- sign-off recorded in reviewed_at before the beta, quarterly after; ADR-0012).
CREATE TABLE protected_resources (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jurisdiction  text NOT NULL REFERENCES jurisdiction_rules (code),
  domain        text CHECK (domain ~ '^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  app_id        text CHECK (length(app_id) BETWEEN 1 AND 200),
  phone         text CHECK (phone ~ '^[0-9 +-]{3,20}$'),
  name_en       text NOT NULL CHECK (length(name_en) BETWEEN 1 AND 120),
  name_fr       text NOT NULL CHECK (length(name_fr) BETWEEN 1 AND 120),
  kind          text NOT NULL CHECK (kind IN ('crisis', 'health', 'sexual_health', 'lgbtq_youth')),
  reviewed_at   date NOT NULL,
  CHECK (domain IS NOT NULL OR app_id IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX protected_resources_jurisdiction ON protected_resources (jurisdiction);
CREATE UNIQUE INDEX protected_resources_domain ON protected_resources (jurisdiction, domain) WHERE domain IS NOT NULL;

INSERT INTO protected_resources (jurisdiction, domain, app_id, phone, name_en, name_fr, kind, reviewed_at) VALUES
  ('CA', 'kidshelpphone.ca', NULL, '1-800-668-6868', 'Kids Help Phone', 'Jeunesse, J’écoute', 'crisis', '2026-10-15'),
  ('CA', 'jeunessejecoute.ca', NULL, NULL, 'Kids Help Phone', 'Jeunesse, J’écoute', 'crisis', '2026-10-15'),
  ('CA', '988.ca', NULL, '988', '988 Suicide Crisis Helpline', '988 Ligne d’aide en cas de crise de suicide', 'crisis', '2026-10-15'),
  ('CA', 'thetrevorproject.org', NULL, NULL, 'The Trevor Project', 'The Trevor Project', 'lgbtq_youth', '2026-10-15'),
  ('CA', 'interligne.co', NULL, '1-888-505-1010', 'Interligne', 'Interligne', 'lgbtq_youth', '2026-10-15'),
  ('CA', 'youthline.ca', NULL, NULL, 'LGBT YouthLine', 'LGBT YouthLine', 'lgbtq_youth', '2026-10-15'),
  ('CA', 'sexandu.ca', NULL, NULL, 'Sex & U', 'Sexualité et Vous', 'sexual_health', '2026-10-15'),
  ('CA', NULL, NULL, '811', '811 (health line)', '811 (ligne santé)', 'health', '2026-10-15'),
  ('CA-QC', NULL, NULL, '811', '811 Info-Santé', '811 Info-Santé', 'health', '2026-10-15'),
  ('CA-QC', 'telejeunes.com', NULL, NULL, 'Tel-jeunes', 'Tel-jeunes', 'crisis', '2026-10-15');

REVOKE ALL ON protected_resources FROM rd_app, rd_platform, rd_system;
GRANT SELECT ON protected_resources TO rd_app, rd_platform, rd_system;
