-- migrate: no-transaction
-- OK-161: validate 067's CHECKs on `family_consent_records` (SHARE UPDATE EXCLUSIVE, no write lock).
-- Safe to re-run.
ALTER TABLE family_consent_records VALIDATE CONSTRAINT family_consent_records_notice_version_check;
ALTER TABLE family_consent_records VALIDATE CONSTRAINT family_consent_records_form_object_key_check;
