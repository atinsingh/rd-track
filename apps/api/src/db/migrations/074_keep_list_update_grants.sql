-- CR2b-8 (Batch 2 review; OK-161, FR-78): the keep-list's legal records are not rewritten by the
-- API. 056 and 067 revoked DELETE only, so the app role could still UPDATE a device attestation's
-- child, parent, statement or time. Now the app may only fill a device attestation's
-- `device_id` at enrolment (column grant); guardian attestations and children's
-- acknowledgements are insert-only. `family_consent_records` keeps UPDATE: its status moves by the
-- consent state machine (modules/consent, CR2-3), which is the app's job.
-- Locks: grants only (no table lock beyond the catalogue). Family-only tables.
-- Rollback: GRANT UPDATE ON device_attestations, guardian_attestations, child_acknowledgements TO rd_app.

REVOKE UPDATE ON device_attestations, guardian_attestations, child_acknowledgements FROM rd_app, rd_platform;
GRANT UPDATE (device_id) ON device_attestations TO rd_app;
