# ADR-0015: Security monitoring and incident response — AWS-native detection, an affected-families query, bulk rotation, and a regime notification matrix

- **Status:** accepted (v1.1)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead, privacy officer (NFR-18a), counsel
- **Source:** Review 2 R2-3 (Critical), R2-2, R2-13, R2-14, R2-16, R2-20

## Context
NFR-26 (a beta gate) requires a confidentiality-incident register, a response runbook and notification of a serious incident to regulators and parents (target ≤ 72 h). The v1 design had none of the means: no CloudTrail or GuardDuty in `infra/terraform`, no record of operator or bulk reads to scope which families were exposed, no bulk device re-credential path, one signing key with rotation deferred to GA, alarms only to SNS email, and Postgres slow-query logs exporting bind parameters (child data) to CloudWatch for 90 days.

## Decision drivers
- Detect and scope a breach of child data within hours, from in-region sources.
- Contain without re-linking every device.
- Notify per Law 25 (CAI and parents of under-14s; register for every incident), PIPEDA (OPC, individuals; records 24 months) and, for US families, COPPA's security-programme duty and state breach laws.
- No new processor receiving child data (NFR-4, NFR-5).

## Options considered
1. **AWS-native baseline (CloudTrail, GuardDuty, Security Hub, Config, WAF, Backup) plus application-level access logging.** Pros: in region; no new processor of child data; Terraform-managed. Cons: AWS-specific; tuning effort.
2. **Third-party SIEM.** Pros: richer correlation. Cons: a new processor of logs that contain ids and IPs; cost; out of region for most vendors.
3. **Defer to E3 documents.** Cons: NFR-26 is a beta gate and needs mechanisms, not only documents.

## Decision
Option 1.
- **Terraform `security-baseline` module:** an organisation CloudTrail (management events, S3 data events on the consent and export buckets) delivered to a separate log-archive account with S3 object lock (1 y) and log-file validation; GuardDuty with RDS Protection, S3 Protection and ECS Runtime Monitoring; Security Hub with AWS Config (FSBP); AWS WAF on the ALB; an AWS Backup vault in a separate account with vault lock (≤ 35 d). GuardDuty severity ≥ 7 pages through EventBridge.
- **Application:** `data_access_log` (operator reads under grants, exports, bulk/job reads); security metrics (`db_trigger_violations_total`, `credential_anomaly_total`, `system_scope_entries_total`, `config_flag_changes_total`, auth-failure spikes) with Sev-1 paging to a named rotation; an `incident_register` table in the platform DB.
- **Affected-families query:** joins `audit_logs`, `view_log`, `data_access_log`, device credential use, CloudTrail and `jobs` for an incident window and principal to list affected `organization_id`/`child_id` and data classes (ids only).
- **Containment levers:** revoke parent sessions; suspend devices (signed `paused` state); **bulk device credential rotation** proven by the device key; signing-key rotation by promoting the pinned `next` key; scripted secrets rotation; WAF blocks; read-only mode.
- **Logs:** Postgres with `log_parameter_max_length = 0`, `log_parameter_max_length_on_error = 0`, `log_error_verbosity = terse`; a stated retention per log store (architecture §8.5).
- **Runbook outline and notification matrix** in architecture §8.4; the full runbook and EN/FR notice templates are E3 documents; a tabletop and a technical drill run in staging before the beta, then yearly.

## Consequences
- Positive: NFR-26 has mechanisms; scope of exposure is answerable; containment needs no re-linking; logs no longer hold child data.
- Negative: ~US$80/month at beta, ~US$250 at 10k families; alert tuning; a second AWS account to operate.
- Follow-ups: counsel confirms the regime wording and timelines (LQ-1/LQ-9) and the register retention (≥ 5 y); privacy officer owns the register; on-call rotation named before the beta.

## Links
NFR-8, NFR-9, NFR-13, NFR-18a, NFR-18j, NFR-23, NFR-26; ADR-0008, ADR-0014; architecture §7.2, §8.4, §8.5, §9.
