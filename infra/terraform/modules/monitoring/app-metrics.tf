# OK-151 (NFR-23; architecture §9; code counsel Batch 2 CCb-11): an alarm for each E1 metric the
# API and the worker emit as CloudWatch embedded metric format (apps/api/src/lib/ops-metrics.ts).
# Each alarm names its severity and its runbook (docs/runbooks/). Sev-1 pages through the alarm
# topic once the paging route exists (E4 OK-412); Sev-2 and Sev-3 notify. No alarm carries child
# data: names, thresholds and runbook links only.
#
# One entry per line (the observability test reads them): `metric` and an optional dimension
# (`dim_name`/`dim_value`); a statistic over `period` seconds for `periods` periods. An entry
# with an `expression` combines `m` (the metric) with `total` (the same metric, `total_dim_*`
# dimension, or its total when empty).

locals {
  app_alarms = {
    rules_propagation_p95       = { metric = "rules_propagation_seconds", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "p95", period = 300, periods = 3, comparison = "GreaterThanThreshold", threshold = 60, missing = "notBreaching", expression = "", severity = "sev2", runbook = "rules-propagation.md", summary = "Rule propagation p95 above 60 s for 15 minutes (NFR-11)." }
    answer_to_device_p95        = { metric = "answer_to_device_seconds", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "p95", period = 300, periods = 3, comparison = "GreaterThanThreshold", threshold = 60, missing = "notBreaching", expression = "", severity = "sev2", runbook = "rules-propagation.md", summary = "An answer reaches the child's device more than 60 s later (p95, 15 minutes)." }
    devices_behind_24h          = { metric = "devices_behind_24h", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Maximum", period = 300, periods = 1, comparison = "GreaterThanThreshold", threshold = 0, missing = "notBreaching", expression = "", severity = "sev2", runbook = "rules-propagation.md", summary = "A heartbeating device has not applied its family's rules for more than 24 h." }
    request_to_notification_p95 = { metric = "request_to_notification_seconds", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "p95", period = 300, periods = 3, comparison = "GreaterThanThreshold", threshold = 10, missing = "notBreaching", expression = "", severity = "sev2", runbook = "requests.md", summary = "A child's ask reaches the parents more than 10 s later (p95, 15 minutes)." }
    request_to_answer_p95       = { metric = "request_to_answer_seconds", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "p95", period = 86400, periods = 1, comparison = "GreaterThanThreshold", threshold = 7200, missing = "notBreaching", expression = "", severity = "sev3", runbook = "requests.md", summary = "Children wait more than 2 h for an answer (p95 over a day; product signal, RC-9)." }
    device_requests_stale_share = { metric = "device_requests_total", dim_name = "result", dim_value = "stale", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 900, periods = 1, comparison = "GreaterThanThreshold", threshold = 5, missing = "notBreaching", expression = "IF(total >= 20, 100 * FILL(m, 0) / total, 0)", severity = "sev2", runbook = "requests.md", summary = "More than 5 % of asks refused as stale in 15 minutes (CCb-2, CCb-7: a date disagreement)." }
    requests_expired_unanswered = { metric = "requests_expired_unanswered_total", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 86400, periods = 1, comparison = "GreaterThanThreshold", threshold = 500, missing = "notBreaching", expression = "", severity = "sev3", runbook = "requests.md", summary = "Many asks expired unanswered today (product signal; watch the unanswered share)." }
    requests_expire_failures    = { metric = "requests_expire_failures_total", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 300, periods = 1, comparison = "GreaterThanThreshold", threshold = 0, missing = "notBreaching", expression = "", severity = "sev2", runbook = "jobs.md", summary = "The requests.expire job failed." }
    requests_expire_duration    = { metric = "requests_expire_duration_seconds", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Maximum", period = 300, periods = 3, comparison = "GreaterThanThreshold", threshold = 30, missing = "notBreaching", expression = "", severity = "sev2", runbook = "jobs.md", summary = "The requests.expire job takes more than 30 s." }
    jobs_failures_apply_pending = { metric = "jobs_family_failures_total", dim_name = "kind", dim_value = "profile.apply_pending", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 300, periods = 1, comparison = "GreaterThanThreshold", threshold = 0, missing = "notBreaching", expression = "", severity = "sev2", runbook = "jobs.md", summary = "profile.apply_pending could not apply a family's held change (CCc-10); the other families were done." }
    jobs_failures_timezone      = { metric = "jobs_family_failures_total", dim_name = "kind", dim_value = "family.timezone_change", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 300, periods = 1, comparison = "GreaterThanThreshold", threshold = 0, missing = "notBreaching", expression = "", severity = "sev2", runbook = "jobs.md", summary = "family.timezone_change could not apply a family's new time zone (CCc-10); the other families were done." }
    parent_push_enabled_share   = { metric = "parent_push_enabled_share", dim_name = "platform", dim_value = "web", total_dim_name = "", total_dim_value = "", stat = "Minimum", period = 86400, periods = 1, comparison = "LessThanThreshold", threshold = 0.3, missing = "notBreaching", expression = "", severity = "sev3", runbook = "push-reach.md", summary = "Fewer than 30 % of parents get push (RC-9, REC-8); dashboard signal until web push ships." }
    ingest_days_rejected        = { metric = "ingest_days_total", dim_name = "result", dim_value = "date_window", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 900, periods = 2, comparison = "GreaterThanThreshold", threshold = 10, missing = "notBreaching", expression = "IF(total >= 50, 100 * FILL(m, 0) / total, 0)", severity = "sev3", runbook = "ingestion.md", summary = "More than 10 % of usage days outside the accepted window (device clocks or queues)." }
    ingest_dropped_tier         = { metric = "ingest_dropped_total", dim_name = "reason", dim_value = "tier", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 3600, periods = 1, comparison = "GreaterThanThreshold", threshold = 1000, missing = "notBreaching", expression = "", severity = "sev3", runbook = "ingestion.md", summary = "Many teen detail items dropped by the tier filter (an agent sends detail it should not)." }
    db_trigger_violations       = { metric = "db_trigger_violations_total", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 60, periods = 1, comparison = "GreaterThanThreshold", threshold = 0, missing = "notBreaching", expression = "", severity = "sev1", runbook = "privacy-invariants.md", summary = "A database privacy guard refused a row: the API's own filter has a bug (NFR-2)." }
    privacy_check_violations    = { metric = "privacy_check_violations", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Maximum", period = 3600, periods = 1, comparison = "GreaterThanThreshold", threshold = 0, missing = "notBreaching", expression = "", severity = "sev1", runbook = "privacy-invariants.md", summary = "The weekly privacy check found detail, alert keys, notification text or protected rows that must never be stored (NFR-2, OK-152)." }
    privacy_check_age           = { metric = "privacy_check_age_seconds", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Maximum", period = 3600, periods = 1, comparison = "GreaterThanThreshold", threshold = 691200, missing = "breaching", expression = "", severity = "sev1", runbook = "privacy-invariants.md", summary = "The weekly privacy check has not completed for more than 8 days, or its age is not reported (CCc-10): NFR-2 is unchecked." }
    email_refused               = { metric = "email_refused_total", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 60, periods = 1, comparison = "GreaterThanThreshold", threshold = 0, missing = "notBreaching", expression = "", severity = "sev1", runbook = "privacy-invariants.md", summary = "A family email was refused by the guard (FR-39): something tried to email child data." }
    consent_gate_refusals       = { metric = "consent_gate_refusals_total", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 900, periods = 1, comparison = "GreaterThanThreshold", threshold = 200, missing = "notBreaching", expression = "", severity = "sev3", runbook = "consent.md", summary = "A spike of calls refused for consent (FR-79): a consent provider or a revocation wave." }
    retention_rows_deleted      = { metric = "retention_rows_deleted_total", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "SampleCount", period = 3600, periods = 26, comparison = "LessThanThreshold", threshold = 1, missing = "breaching", expression = "", severity = "sev2", runbook = "retention.md", summary = "The retention job reported nothing for 26 h (NFR-3)." }
    retention_last_success      = { metric = "retention_last_success_timestamp", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "SampleCount", period = 3600, periods = 26, comparison = "LessThanThreshold", threshold = 1, missing = "breaching", expression = "", severity = "sev2", runbook = "retention.md", summary = "No successful retention run in 26 h (NFR-3)." }
    device_auth_storm           = { metric = "device_auth_refused_total", dim_name = "code", dim_value = "unknown_token", total_dim_name = "code", total_dim_value = "bad_signature", stat = "Sum", period = 600, periods = 1, comparison = "GreaterThanThreshold", threshold = 500, missing = "notBreaching", expression = "FILL(m, 0) + FILL(total, 0)", severity = "sev1", runbook = "device-auth.md", summary = "A 401 storm: unknown credentials or bad signatures far above baseline for 10 minutes (CCb-11)." }
    clock_skew_p95              = { metric = "clock_skew_seconds", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "p95", period = 3600, periods = 1, comparison = "GreaterThanThreshold", threshold = 300, missing = "notBreaching", expression = "", severity = "sev3", runbook = "clock-skew.md", summary = "Device clocks off by more than 5 minutes (p95): signatures will need the D1 retry." }
    app_db_clock_skew           = { metric = "app_db_clock_skew_seconds", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Maximum", period = 300, periods = 1, comparison = "GreaterThanThreshold", threshold = 30, missing = "notBreaching", expression = "", severity = "sev2", runbook = "clock-skew.md", summary = "An API task's clock is more than 30 s from the database's." }
    signer_clock_skew           = { metric = "signer_clock_skew_total", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 60, periods = 1, comparison = "GreaterThanThreshold", threshold = 0, missing = "notBreaching", expression = "", severity = "sev1", runbook = "clock-skew.md", summary = "The signer refused to sign: an API clock more than 60 s off (CC-1)." }
    alerts_written              = { metric = "alerts_written_total", dim_name = "", dim_value = "", total_dim_name = "", total_dim_value = "", stat = "Sum", period = 3600, periods = 1, comparison = "GreaterThanThreshold", threshold = 5000, missing = "notBreaching", expression = "", severity = "sev3", runbook = "tamper-alerts.md", summary = "An unusual number of family alerts in an hour (false alerts, NFR-12)." }
    tamper_alert_latency_p95    = { metric = "tamper_alert_latency_seconds", dim_name = "case", dim_value = "b", total_dim_name = "", total_dim_value = "", stat = "p95", period = 3600, periods = 1, comparison = "GreaterThanThreshold", threshold = 300, missing = "notBreaching", expression = "", severity = "sev2", runbook = "tamper-alerts.md", summary = "Extension-removed alerts later than 5 minutes (p95 for 1 h; NFR-12)." }
  }
}

resource "aws_cloudwatch_metric_alarm" "app" {
  for_each = local.app_alarms

  alarm_name          = "${var.name}-${replace(each.key, "_", "-")}"
  alarm_description   = "[${upper(each.value.severity)}] ${each.value.summary} Runbook: ${var.runbook_base_url}/${each.value.runbook}"
  comparison_operator = each.value.comparison
  threshold           = each.value.threshold
  evaluation_periods  = each.value.periods
  datapoints_to_alarm = each.value.periods
  treat_missing_data  = each.value.missing
  alarm_actions       = local.actions
  ok_actions          = local.actions

  tags = {
    severity = each.value.severity
    runbook  = each.value.runbook
    metric   = each.value.metric
  }

  metric_query {
    id          = "m"
    return_data = each.value.expression == ""
    metric {
      namespace   = var.app_metrics_namespace
      metric_name = each.value.metric
      dimensions  = zipmap(each.value.dim_name == "" ? [] : [each.value.dim_name], each.value.dim_name == "" ? [] : [each.value.dim_value])
      period      = each.value.period
      stat        = each.value.stat
    }
  }

  dynamic "metric_query" {
    for_each = each.value.expression == "" ? [] : [1]
    content {
      id          = "total"
      return_data = false
      metric {
        namespace   = var.app_metrics_namespace
        metric_name = each.value.metric
        dimensions  = zipmap(each.value.total_dim_name == "" ? [] : [each.value.total_dim_name], each.value.total_dim_name == "" ? [] : [each.value.total_dim_value])
        period      = each.value.period
        stat        = "Sum"
      }
    }
  }

  dynamic "metric_query" {
    for_each = each.value.expression == "" ? [] : [1]
    content {
      id          = "e"
      label       = each.key
      return_data = true
      expression  = each.value.expression
    }
  }
}
