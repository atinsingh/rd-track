import type { Deps } from '../context';
import { remindExpiringTokens } from '../modules/api-tokens/service';
import { runTeenSwitch } from '../modules/family/revision';
import { runRequestExpiry } from '../modules/requests';
import { runTimezoneChanges } from '../modules/family/timezone';
import { runOpsGauges } from '../lib/ops-metrics';
import { withTx } from '../db/pool';
import { withScope, withSystemScope } from '../db/tenant-scope';
import { certificateEmail, familyEmail } from '../email/templates';
import { SERVER_DEFAULT_LOCALE, lang } from '../i18n';
import { runBillingLifecycle, snapshotSeats } from '../modules/billing/service';
import { runConsentReminders } from '../modules/consent/service';
import { publish } from '../modules/engine/events';
import { sendNotificationEmail } from '../modules/engine/notify';
import { runDeviceHealth, runTimesheetRules } from '../modules/engine/work';
import { generateExport } from '../modules/exports/service';
import { processIngestJob } from '../modules/ingestion/processor';
import { erasePerson } from '../modules/lifecycle/person';
import { certificateText, dueForDeletion, generateDataExport, purgeOrganization } from '../modules/lifecycle/service';
import { checkAllBudgets } from '../modules/money/budgets';
import { generatePayrollExport } from '../modules/money/payroll';
import { runRetention } from '../modules/retention/service';
import { runAccruals } from '../modules/scheduling/time-off';
import { deleteScreenshot, verifyScreenshot } from '../modules/screenshots/service';
import { deliver, markFailed } from '../modules/webhooks/service';
import { metrics } from '../lib/metrics';
import { runApplyPending } from '../modules/family/downgrade';
import { runPrivacyCheck } from '../modules/privacy/weekly-check';
import { deviceReenrolledJob, deviceMoveHeldJob } from '../modules/devices/rebound';
import { claim, complete, enqueue, fail, requeueStale, type Job } from './queue';
import { isSystemJob } from './system-jobs';

/** Tenant jobs run scoped to their organization; cross-tenant jobs (retention) run as system. */
export async function handleJob(deps: Deps, job: Job): Promise<void> {
  if (job.organization_id) return withScope(job.organization_id, () => runJob(deps, job));
  // An org-less job runs in the system scope only if it is a registered system job (OK-101b).
  if (!isSystemJob(job.kind)) {
    metrics.inc('unregistered_system_job_total', { kind: job.kind });
    console.error(JSON.stringify({ msg: 'unregistered system job refused', job_id: job.id, kind: job.kind }));
    throw new Error(`${job.kind} without an organization is not a registered system job`);
  }
  return withSystemScope(job.kind, () => runJob(deps, job));
}

async function runJob(deps: Deps, job: Job): Promise<void> {
  const p = job.payload as Record<string, string>;
  switch (job.kind) {
    case 'ingest.process':
      await processIngestJob(deps, job.payload as { device_id: string; event_ids: string[]; offset_ms: number });
      return;
    case 'screenshot.verify':
      await withTx(deps.pool, (tx) => verifyScreenshot(deps, tx, p.screenshot_id!));
      return;
    case 'screenshot.delete':
      await withTx(deps.pool, async (tx) => {
        await deleteScreenshot(deps, tx, p.screenshot_id!, 'employee_request');
        if (p.request_id) {
          const done = await tx.query<{ organization_id: string; requester_id: string }>(
            `UPDATE deletion_requests SET status = 'completed', completed_at = now() WHERE id = $1 AND status <> 'completed'
             RETURNING organization_id, requester_id`,
            [p.request_id],
          );
          const r = done.rows[0];
          if (r) await publish(tx, { organizationId: r.organization_id, type: 'deletion_request.completed', subjectUserId: r.requester_id, data: { request_id: p.request_id } });
        }
      });
      return;
    case 'export.generate':
      await withTx(deps.pool, (tx) => generateExport(deps, tx, p.export_id!));
      return;
    case 'payroll.generate':
      await withTx(deps.pool, (tx) => generatePayrollExport(deps, tx, p.payroll_export_id!));
      return;
    case 'budgets.check':
      await checkAllBudgets(deps);
      return;
    case 'retention.run':
      await runRetention(deps);
      return;
    case 'webhook.deliver':
      try {
        await deliver(deps, deps.pool, p.delivery_id!, deps.fetch);
      } catch (err) {
        // The queue retries with backoff; on the last attempt record the failure for admins.
        if (job.attempts >= job.max_attempts) await markFailed(deps.pool, p.delivery_id!);
        throw err;
      }
      return;
    case 'seats.snapshot':
      await snapshotSeats(deps.pool, deps.now());
      return;
    case 'time_off.accrue':
      await runAccruals(deps);
      return;
    case 'notification.email':
      await withTx(deps.pool, (tx) => sendNotificationEmail(deps, tx, p.notification_id!));
      return;
    case 'billing.lifecycle':
      await runBillingLifecycle(deps);
      return;
    case 'data_export.generate':
      await withTx(deps.pool, (tx) => generateDataExport(deps, tx, p.data_export_id!));
      return;
    case 'person.erase': {
      // The confirmation goes to the address captured before it was replaced, after commit.
      const mail = await withTx(deps.pool, (tx) => erasePerson(deps, tx, p.erasure_request_id!));
      if (mail) await deps.email.send(mail);
      return;
    }
    case 'organizations.purge':
      await purgeDue(deps);
      return;
    case 'audit.purge':
      // Audit rows older than a year, through the one definer function that may delete them.
      await deps.pool.query('SELECT rd_audit_purge()');
      return;
    case 'requests.expire':
      await runRequestExpiry(deps);
      return;
    case 'family.teen_switch':
      await runTeenSwitch(deps);
      return;
    case 'family.timezone_change':
      await runTimezoneChanges(deps);
      return;
    case 'ops.gauges':
      await runOpsGauges(deps);
      return;
    case 'profile.apply_pending':
      await runApplyPending(deps);
      return;
    case 'privacy.weekly_check':
      await runPrivacyCheck(deps);
      return;
    case 'family.device_reenrolled':
      // OK-110b: queued by rd_computer_rebound for the family the computer left (its own scope).
      if (!job.organization_id) throw new Error('family.device_reenrolled needs its family');
      await deviceReenrolledJob(deps, job.organization_id, p.device_id!);
      return;
    case 'family.device_move_held':
      // CCc-3: queued by rd_computer_moved for the family whose computer was connected elsewhere without its proof.
      if (!job.organization_id) throw new Error('family.device_move_held needs its family');
      await deviceMoveHeldJob(deps, job.organization_id, p.device_id!);
      return;
    case 'rules.run':
      await runTimesheetRules(deps);
      await runDeviceHealth(deps);
      await runConsentReminders(deps);
      await remindExpiringTokens(deps);
      return;
    default:
      throw new Error(`Unknown job kind ${job.kind}`);
  }
}

/**
 * Deletes organizations whose closing date has come (slice 5b), each in its own
 * transaction, then emails the certificate to the admins captured before deletion.
 */
export async function purgeDue(deps: Deps): Promise<number> {
  const due = await withSystemScope('organizations.purge', () => dueForDeletion(deps, deps.pool));
  for (const orgId of due) {
    const { certificate, recipients, family } = await withSystemScope('organizations.purge', () => withTx(deps.pool, (tx) => purgeOrganization(deps, tx, orgId)));
    for (const to of recipients) {
      // A family's certificate email names nobody and carries no certificate text: the family
      // template, linking to the certificate behind sign-in (OK-159 AC3). The accounts are gone,
      // so the guard could not tell; this branch decides from the kind captured before deletion.
      await deps.email.send(
        family
          ? familyEmail(to, { template: 'deletion_certificate', l: lang(SERVER_DEFAULT_LOCALE), webUrl: deps.config.openkinWebUrl, certificateId: `cert_${certificate.id}` })
          : certificateEmail(to, certificate, certificateText(certificate)),
      );
    }
  }
  return due.length;
}

/** Runs every ready job until the queue is empty. Returns how many ran (tests use this). */
export async function drainJobs(deps: Deps, workerId = 'drain'): Promise<number> {
  let n = 0;
  for (;;) {
    const job = await claim(deps.pool, workerId);
    if (!job) return n;
    try {
      await handleJob(deps, job);
      await complete(deps.pool, job.id);
    } catch (err) {
      await fail(deps.pool, job, (err as Error).message);
    }
    n++;
  }
}

/** Keeps exactly one future occurrence of each periodic job queued. */
export async function scheduleRecurring(deps: Deps): Promise<void> {
  const schedule: [Job['kind'], number][] = [
    ['retention.run', 3600_000],
    ['seats.snapshot', 3600_000],
    // Idempotent per period, so running it often only makes the monthly accrual timely.
    ['time_off.accrue', 6 * 3600_000],
    ['budgets.check', 600_000],
    ['billing.lifecycle', 3600_000],
    ['rules.run', 3600_000],
    ['organizations.purge', 3600_000],
    ['audit.purge', 24 * 3600_000],
    ['family.teen_switch', 3600_000],
    // OK-123 (FR-36): unanswered requests expire within a minute of their time.
    ['requests.expire', 60_000],
    // CCb-7 (OK-140): a child's new time zone applies within 5 minutes of the old zone's midnight.
    ['family.timezone_change', 5 * 60_000],
    // OK-151: the fleet gauges behind the E1 alarms (devices behind, push reach).
    ['ops.gauges', 5 * 60_000],
    // OK-142b: a held downgrade applies within 5 minutes of its effective time.
    ['profile.apply_pending', 5 * 60_000],
    // OK-152: the weekly privacy check (its gauge is alarmed at Sev-1).
    ['privacy.weekly_check', 7 * 24 * 3600_000],
  ];
  await withSystemScope('jobs.schedule', async () => {
    for (const [kind, everyMs] of schedule) {
      const r = await deps.pool.query(`SELECT 1 FROM jobs WHERE kind = $1 AND status IN ('queued', 'running') LIMIT 1`, [kind]);
      if (r.rowCount === 0) await enqueue(deps.pool, kind, {}, { runAt: new Date(deps.now().getTime() + everyMs) });
    }
  });
  await requeueStale(deps.pool);
}
