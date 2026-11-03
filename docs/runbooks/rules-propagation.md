# Runbook: rule propagation and devices behind

Alarms (OK-151, `infra/terraform/modules/monitoring/app-metrics.tf`):

| Alarm | Metric | Severity |
|---|---|---|
| `rules-propagation-p95` | `rules_propagation_seconds` p95 > 60 s for 15 min (NFR-11) | Sev-2 |
| `answer-to-device-p95` | `answer_to_device_seconds` p95 > 60 s for 15 min | Sev-2 |
| `devices-behind-24h` | `devices_behind_24h{platform, agent_version}` > 0 | Sev-2 |

## What it means

A parent saved rules (or answered an ask) and the child's devices did not apply the new revision
in time. `devices_behind_24h` counts devices that heartbeat but still report an older
`applied_policy_revision` more than 24 h after the family's last save.

## Check

1. Is the sync long-poll serving? `sync_connections`, `sync_wakeups_total`; ALB 5xx on `/v1/device/sync`.
2. Is `family-rules` signing? `signer_clock_skew_total` (see `clock-skew.md`).
3. Are refusals up? `device_auth_refused_total{code}` (see `device-auth.md`).
4. One platform or agent version only (the alarm's dimensions)? Then it is the agent: check the
   release notes of that version; roll back the release channel if needed.

## Never

Look at a family's rules or a child's data to diagnose. The metrics carry counts only; a support
grant (`withGrantScope`) is needed to open one family, and it is logged.
