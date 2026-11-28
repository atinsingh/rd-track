-- ADR-0019 (one backend for Track and Openkin), OK-103: Track's monitoring-agreement records
-- (031_consent) get the same-organization device key every device table has (038). A record
-- can then never point at another organization's device, even through a bug in the API, and
-- the family-table lint holds for it without adding it to the frozen legacy list.
--
-- Family devices never write here: the monitoring-agreement gate runs only for business
-- devices (app.ts), and the routes are business-only (OK-102). The erasure registry records
-- that (family/erasure.ts, ERASURE_EXEMPT).

ALTER TABLE consent_records
  ADD CONSTRAINT consent_records_org_device FOREIGN KEY (organization_id, device_id) REFERENCES devices (organization_id, id);
