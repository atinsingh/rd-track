# Runbook: parent push reach

Alarm (OK-151; RC-9, REC-8): `parent-push-enabled-share` — `parent_push_enabled_share{platform}`
below 30 % for a day. Severity: Sev-3 (product signal).

## What it means

The share of parents who can receive a push notification on each platform. Web push is not built
yet (E3/R2): the `ops.gauges` job reports 0 for `web` until it is, so this alarm is expected to
be in ALARM until then and is a dashboard item only.

## Check

Read it with `request_to_answer_seconds{channel}` and `requests_expired_unanswered_total`
(`requests.md`): a low reach shows as slow or missing answers.
