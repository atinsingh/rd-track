-- migrate: no-transaction
-- OK-161: validate 067's CHECKs on `consent_records` (SHARE UPDATE EXCLUSIVE, no write lock).
-- Safe to re-run.
ALTER TABLE consent_records VALIDATE CONSTRAINT consent_records_notice_version_check;
ALTER TABLE consent_records VALIDATE CONSTRAINT consent_records_form_object_key_check;
