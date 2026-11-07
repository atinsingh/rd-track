# 04 — Code Counsel (Phase 4, Epic 1 Batch 2b): alerts, the child's day, downgrade protection, re-enrolment, retention and the E1 exit

**Scope.** `1bbad35..87bfb9e` (80 commits, about 345 files), built in four waves of parallel lanes:
- alerts, the bell and the alerts list, who looked;
- add a child, erasure, consent states, Connect devices;
- web rules, routines, rule facts and transparency;
- the child's day and activity, with their device mirrors;
- downgrade protection (pending, signed notice, acknowledgement, the 7-day apply job);
- retention, re-enrolment across families, seed v2, the weekly privacy check;
- the removal-attempt alert and the `removal` request, logs and metrics, and the performance budget.

I read it against PRD v1.4.3 (FR-4, E14, FR-7, FR-37 – FR-39, FR-47, FR-78, FR-87), architecture v1.2.7, ADR-0016 and
ADR-0017, the Batch 2b stories, and the "(Batch 2b, wave A–D)" sections of `04-implementation-notes.md` with their
Deviations. The two code reviews of this batch run in parallel with this note and cover AC coverage, correctness and
security line by line. This note covers what they may not: what goes wrong for a real family or for on-call in the first
month of the beta.

**Method.** I read the code in the main checkout at `87bfb9e`. On the server: the alerts writer, the family bell and
`notify`, requests, the downgrade module and its triggers (090, 101), rebound (102), erasure, retention, the privacy
check, the job runner, heartbeat and limits, facts, and the migrations 072 – 112. On the agent: its `family_rules`,
`api`, `removal` and `setup` modules. On the web: `preview`, `alerts`, `notifications`, `RequestsScreen` and
`ChildSettings`. I followed each Deviation into the code it describes. I made no worktree and no database, and I did not
re-run the suites: each finding below comes from reading the code, with file and line references. I changed no code.

**Where the risk is.** The lanes built their own modules well: one writer for alerts, one path to "expired", a
single-statement token bucket, idempotent jobs. The risk is in the same place as last batch:
- **The server trusts a signal that doesn't mean what the safeguard needs.**
  - "A device applied revision *n*" is taken to mean "the teen was shown the change" (CCc-1).
  - "A parent withdrew the hold" is taken to mean "more private" (CCc-2).
  - "A link request carries this fingerprint" is taken to mean "this computer is in front of that parent" (CCc-3).
  - All three sit in safeguard (SG) code, and each can turn a teen's settings less private, or turn a device's
    protection off, without the people it protects being told.
- **The lanes' seams.**
  - Wording for one lane's new keys was left to another lane that had already finished (CCc-5).
  - One lane's route gained a parameter the other lane's screen doesn't send (CCc-6).
  - The transparency catalogue was copied rather than shared (CCc-9).

Labels:
- **Fix now** means before this batch closes. The three marked **Critical** should block any real family's use.
- **Next story** names the story that should absorb the item.
- **Consider** is optional.

---

## Fix now

### CCc-1. Critical: the 7-day downgrade clock starts on a device that shows the teen nothing
**Classification:** fix now (server gate). The display itself stays E2 (ChildHome) and R2.

**What happens, to whom.**
- Ana corrects Sam's birth year, and the change would make Sam an under-13. It is held, as it should be (OK-142a).
- The next signed rules carry `notice: {kind: 'downgrade'}`. Sam's laptop runs today's desktop agent, which applies the
  document and heartbeats `applied_policy_revision`.
  - `deliverDowngradeNotice` (`modules/family/downgrade.ts:65`, called from `devices/heartbeat.ts:150` on every
    heartbeat) then sets `delivered_at`, and `effective_at` = delivered + 7 days.
- Seven days later `profile.apply_pending` makes Sam detail tier. From then on Ana sees his apps, sites and titles.
- **Sam was never told.** The agent deserializes `RulesNotice` (`family_rules.rs:370`), but nothing renders it:
  - no code in `family_agent.rs`, the tray or the CLI reads `doc.notice`;
  - `POST /v1/device/acknowledgements` has a type in `api.rs:800` and no caller.
- The parent's screen meanwhile moves from "Waiting for Sam's device to show this change" to the countdown. That
  statement is false.
- **The same path applies to a tombstone hold** (CCc-2): a removed teen's computer re-bound as an under-13 becomes
  detail tier 7 days after an agent that shows nothing applied the revision.

**Why it matters.**
- FR-4 and E14 say the change "is shown to the teen on a device, which asks the teen to acknowledge it". Q-18's
  assumption defines "reached" as "a device reported the rules revision carrying it". The code implements the letter of
  Q-18 and loses the point of FR-4.
- This is CCb-1 again, in a new place: the device reports what the policy says, not what it can do.
- Every client that applies documents before it can render notices will start the clock silently:
  - today's agent;
  - an E2 build that ships the budget before ChildHome;
  - the first Android or iOS release in R2.

**Recommended change.**
- **The server counts delivery only from a client that says it can show the notice.**
  - Add `capabilities: ['notice.downgrade']` to `heartbeat.v1`, as an additive field. The alternative is
    `FAMILY_NOTICE_MIN_VERSIONS[os]`, unset meaning "none yet", on the pattern of CCb-1's
    `FAMILY_PROTECTION_MIN_VERSIONS`.
  - `deliverDowngradeNotice` runs only when the heartbeat carries the capability, or when the agent's version reaches
    the minimum.
  - With no such client in the field, nothing is delivered and nothing applies. That is the PRD's "If no device ever
    receives the notice, the change stays pending", and it is the safe side.
- **Better still, make delivery the device's own signed statement.**
  - The device posts `POST /v1/device/notices/:change_id/shown` when the notice is on screen. That call can reuse the
    acknowledgement route with `{shown: true}`.
  - The heartbeat revision stays a fallback only behind the capability.
  - Amend OK-142b AC2 and the Q-18 text to "the device reported it showed the notice".
- **Tests:**
  - API: a heartbeat at the notice revision without the capability leaves `delivered_at` null, and the apply job
    applies nothing after 8 days.
  - API: with the capability, delivery happens as today.
  - Contract: the capability's fixture is registered for Rust.

### CCc-2. Critical: the tombstone hold can be cancelled by the parent it guards against, and the child is told the opposite
**Classification:** fix now (OK-110b with OK-142a).

**What happens, to whom.**
- Sam, 15, is removed from the family, which writes a tombstone for his computer's fingerprint.
- Within 90 days a parent adds "Sam, born 2016", an under-13, and links the same laptop.
  - `reboundComputer` (`modules/devices/rebound.ts:41-60`) holds the new child in the category tier with a pending
    change of his own birth year. That part is right: it is review R2-9's abuser case.
- But the hold is an ordinary `pending_profile_changes` row, so it can be withdrawn:
  - Child settings shows OK-158's banner, "This change makes Sam's settings less private… **Cancel the change**".
  - `cancelPendingChange` (`modules/family/service.ts:368`) withdraws it, with no reason check.
  - `tierAt` (`visibility/index.ts:74`) then has no pending row, and the profile's boundary is in the future, so the
    child is detail tier **at once**. There is no 7 days and no notice of a downgrade.
  - The device then receives `notice: {kind: 'downgrade_cancelled'}`. In the agent's words that means "a parent
    withdrew a change that would have made your settings less private" (`family_rules.rs:371`). Sam's settings just
    became less private.
- The same inversion applies whenever a pending row was created for a reason other than a parent's edit.

**Recommended change.**
- Record why a hold exists: `pending_profile_changes.reason text NOT NULL DEFAULT 'edit' CHECK (reason IN ('edit',
  'tombstone'))`, set by `reboundComputer`.
- `DELETE …/pending-change` refuses a `tombstone` hold with 409 `hold_not_cancellable`, and the web hides the button.
- The banner for a tombstone hold says what is true: "Sam's settings stay private until Sam's device shows him this
  change (7 days after it does)." It must not read as a parent edit.
- A cancelled change sends `downgrade_cancelled` only for `reason = 'edit'`.
- Add `reason` to the weekly privacy check's `since` lateral, which already treats any open hold as category.
- **Tests:**
  - API: a tombstone hold → DELETE → 409, and the child is still category tier.
  - API: an edit hold → DELETE → 204 and `downgrade_cancelled`, as today.
  - Web: no Cancel button for a tombstone hold.

### CCc-3. Critical: a link request with a copied fingerprint ends another family's protected device
**Classification:** fix now (OK-110b; owner decision on FR-78 vs FR-7).

**What happens, to whom.**
- The link request is public (`POST /v1/devices/link-requests`), and `install_fingerprint` is whatever the client sends
  (`modules/devices/links.ts:135`). It is a hash of the OS machine id (`agent/crates/rd-agent/src/machine_id.rs`).
  - A standard account can read that id: `/etc/machine-id`, the Windows `MachineGuid`, the macOS `IOPlatformUUID`.
- When any parent of **another** family approves that request, `reboundComputer` → `rd_computer_rebound` (102) ends
  family A's device:
  - `lifecycle_state = 'ended'`, credential revoked;
  - this happens **at approval, before any enrolment** (OK-110b Deviation 1).
- A verified `ended` is release row (a) (`rd-agent-core/src/removal.rs:115`). The real laptop, still in family A, turns
  its protection off and stops enforcing on the next sync.
- So nobody in family A acted, and their protection lifted. Two people can do this:
  - **a teen** who can read the machine id and has any consented Openkin account (a friend's parent, or their own with
    a card);
  - **an ex-partner** in another household, who knows the laptop's id. FR-86 says two households are unsupported in
    R1; it does not say they won't happen.
- FR-7 (2): "Protection lifts only when the device verifies one of these, never on anything a child could forge." The
  signature is the server's, but the cause can be forged.
- Even without forgery, an approval whose enrolment never completes (the code expires, the laptop sleeps) leaves the
  computer ended in A and absent from B. It is protected and monitored by no one.

**Recommended change.** Treat a cross-family move as a removal of A's device, not as bookkeeping.
- **Don't end A's device on a fingerprint match alone.** End it only with one of:
  1. proof from A's own device: the agent, asked to re-link with `--force` (`setup.rs:430`), first sends a signed
     `POST /v1/device/leaving {link_request_id}` with its family-A device key;
  2. a family-A parent's approval (FR-87, with step-up);
  3. family A's own removal of the child.
  Without one of these, B's enrolment may still proceed: one-active-per-fingerprint is per family (069). A's device
  stays active and protected, and both families are told.
- **Do it at B's successful enrolment**, not at approval.
- Ask the owner to confirm the trade in FR-78: an unproven fingerprint can't move a device out of a family. Record it in
  ADR-0013 and ADR-0016.
- **Before R2:** a fingerprint is not identity on mobile (ANDROID_ID, identifierForVendor). Key the cross-family rule on
  Play Integrity / App Attest-backed device keys (CCc-14).
- **Tests:**
  - API: a link request carrying A's fingerprint, approved in B, with no `leaving` proof → A's device unchanged; an
    alert and an email in A (CCc-4).
  - API: with a valid `leaving` signature → ended, as today.
  - Rust: `--force` re-link while enrolled sends `leaving` first.

### CCc-4. Family A learns its child's laptop left only in-app, worded "was connected again"
**Classification:** fix now (small; with CCc-3).

**What happens.**
- `device_reenrolled` is not in `TAMPER_CASE` (`modules/alerts/index.ts:136`), so `bellForAlert` makes it in-app only.
  No email goes out.
- Both families get the same words:
  - the alerts list: "{device} was connected again" (`apps/web/src/lib/messages/en.ts:3652`);
  - the bell: "{name}'s device was connected again" (`:3581`).
- For family A that is not true: their device was taken out of their family and its protection lifted. A parent who
  opens the app weekly finds out a week later, from a sentence that sounds harmless.

**Recommended change.**
- Split the variants in `data`, within the `{device_name}` rule (no field of the other family):
  - `{device_name, side: 'left'}` for A;
  - `{device_name, side: 'joined'}` for B.
- Word A's side as "{device} is no longer connected to your family. It was connected in another Openkin account. If you
  didn't expect this, remove it from Connect devices." and treat it as tamper-class: email `needs_attention`, not in-app
  only.
- Add the case to the FR-38 table in the PRD as (e) or under (d).
- **Test:** A's alert is emailed; B's is in-app; neither carries an id or name of the other family (JSON key assertion,
  as OK-110b AC1).

### CCc-5. A removal attempt reads "Something about Maya needs your attention"
**Classification:** fix now (web lane; the seam OK-163b left).

**What happens.**
- OK-163b added `removal_attempt`, its admin variant, `count` and the `device_silent.after_*` variants. It left the web
  wording "to the web lane (OK-164)" (OK-163b Deviation 4). OK-164 was built **before** wave D, so nobody owns it.
- Today, for the most important alert R1 can raise:
  - `alertText` falls to `default` → `fam.alerts.other` (`apps/web/src/lib/alerts.ts:75`);
  - the bell's `shapedTitle` has no key → the server's generic "Openkin needs your attention"
    (`lib/notifications.ts:44-55`).
- The child's side is told "your parent can see that you tried" (FR-7). The parent sees a generic line with no device,
  no count and no "removed by an administrator".
- FR-38 (d) fixes the words: "Leo tried to turn off Openkin on his tablet", "Openkin was removed by an administrator of
  Maya's MacBook".
- The informational silence ("…stopped checking in after you allowed its removal") is generic too, so a parent who just
  approved a removal reads it as a tamper.

**Recommended change.**
- Add the keys and the cases:
  - `removal_attempt` (with "2 attempts" from `count`);
  - `removal_attempt.admin_uninstall`;
  - `device_silent.after_removal_approval` and `device_silent.after_removal_code`;
  - all in EN and FR, in `alerts.ts` and `notifications.ts`.
- **Make it impossible to forget again:**
  - add a contracts-level `ALERT_MESSAGE_KEYS: Record<AlertKind, readonly string[]>`, listing each kind with its
    variants;
  - add a web unit test that every key renders a non-generic title in both languages;
  - run the same exhaustiveness test for `notify.request.*`.
  The next new alert kind then fails CI in the lane that adds it.

### CCc-6. "Review, then Allow" never closes the removal request
**Classification:** fix now (web lane; one parameter).

**What happens.**
- A removal request's card links **Review** to `/family/protection` with no request id
  (`components/family/RequestsScreen.tsx:92`).
- The server closes the request atomically only when the approval or code call carries `request_id`
  (`modules/family/removal.ts:266, 311`, `closeRemovalRequest`). The sheet never sends it.
- So after Ana allows the removal:
  - the request stays open for 24 h, and Marc can still tap **Not now**, so the child gets "Not now" during an open
    removal window;
  - Ana's own `new_request` bell item stays unread;
  - at 24 h the child gets "Not answered" (`expireRequests` → `request_outcome: expired`) for a request that was
    answered.
- `answerRequest` also refuses `approve` for `removal` with "neither can be created yet. Fail closed"
  (`modules/requests/index.ts:260`). The comment is now false: OK-163b creates them.

**Recommended change.**
- Link to `/family/protection?device=<device_id>&request=<id>`. The Allow sheet and the code view pass `request_id`.
- Belt and braces on the server: an approval or a code view for a device with an open removal request from that device
  closes it, even without `request_id`. There is at most one, by the 110 unique index.
- Fix the comment, and keep the 422 for `approve` on `/requests` (Allow needs step-up).
- **E2E:** Review → Allow → the request reads "Allowed" for both parents, and the child's request list shows the
  approval.

### CCc-7. Tamper noise: a flapping extension notifies every time, and a fixed problem is still emailed
**Classification:** fix now (small; the first week of the beta will find it).

**What happens.**
- `once24h` reopens a closed alert younger than 24 h and calls `bellForAlert` again (`modules/alerts/index.ts:173-187`).
  Each reopen is a new notification row per parent and a new delayed email.
- FR-38 says repeats within 24 h are **suppressed** for (a)–(c). A browser that restarts to update, or a teen toggling
  the extension, produces a stream of "Openkin needs your attention" emails.
- The delayed email (`EMAIL_AFTER_MS`, 10 min, `:334`) checks only that the notification is unread
  (`engine/notify.ts:164`), not that the alert is still open. An extension that came back after 2 minutes still emails
  both parents 10 minutes later.

**Recommended change.**
- A reopen updates the alert and wakes the child's devices, but writes **no** new notification and no email. If the
  bell item was read, mark it unread again instead.
- `sendFamilyNotificationEmail` skips a `family_alert` row whose alert has `closed_at` set by send time.
- **Tests:**
  - off, on, off, on within 24 h → one notification per parent;
  - off, then on after 2 minutes → no email.

### CCc-8. Retention and every answer scan the shared `notifications` table
**Classification:** fix now (one migration). It hurts at about 1k families, not only at 10k.

**What happens.**
- `notifications` (001, shared with Track) has indexes on `user_id` only (`notifications_user`,
  `notifications_unread`, `notifications_event_user`). Batch 2b added three queries by `organization_id`:
  - `retention.run` deletes `WHERE organization_id = $1 AND created_at < $2` per family, **every hour, for every family**
    (`modules/retention/service.ts:115`, the loop at `:139`);
  - `resolveRequestNotices` runs `WHERE organization_id = $1 AND ref_type = 'time_request' AND ref_id = ANY(…)` on every
    answer and every expiry (`modules/requests/index.ts:443`);
  - `eraseChild` deletes by `ref_id` (`modules/family/erasure.ts:93`).
- Each is a sequential scan of a table that grows with every alert, request and Track notice. At 10k families the
  hourly retention is 10k scans an hour. OK-153's harness measures neither path.

**Recommended change.**
- New migration, outside a transaction:
  - `CREATE INDEX CONCURRENTLY notifications_org_created ON notifications (organization_id, created_at)`;
  - `CREATE INDEX CONCURRENTLY notifications_ref ON notifications (organization_id, ref_type, ref_id) WHERE ref_id IS
    NOT NULL`.
- Add a plan test (as CCb-12 suggested for CR2b-14) asserting an index scan for the three queries.
- While there: `retention.run` doesn't need to visit every family hourly. Select the families that have rows past a
  cutoff (one `EXISTS` per table in the system scope), or run the family part daily. The hourly cadence stays for Track.

---

## Next story

### CCc-9. One renderer for what the child reads (the transparency catalogue is copied, and already disagrees)
**Classification:** next story, before E2's ChildHome (OK-206) and the R2 clients. It amends OK-129.

**Reason.**
- The rule facts have two renderers:
  - the server's `renderFacts` (`modules/facts/index.ts:134`, keys `facts.*`), which `GET /v1/device/transparency`
    returns as lines;
  - the web's `factGroups` (`apps/web/src/lib/preview.ts:131`, keys `fam.kid.facts.*`, a hand copy).
- They already differ:
  - the server writes app ids ("com.mojang.minecraft: 1 h 30 a day", OK-129 Deviation 2); the web maps them through its
    own `KNOWN_APPS` ("Minecraft: 1 h 30 a day");
  - the server's lines are flat; the web groups them;
  - the web strips a label with `.replace(/^[^:]+:\s*/, '')` (`preview.ts:107-109`), which depends on how each language
    writes its colon.
- So "Preview what Maya sees" (FR-2) is not what Maya's device will see.
- App names have three sources: the usage rows' `app_name` (the day, OK-130), the web's `KNOWN_APPS`, and none on the
  server.
- E2 and R2 will add a third and fourth renderer (the tray, Android, iOS), each with its own copy.

**Suggestion.**
- Pick one, and test it.
  - **Preferred: the server renders, the clients display.** The transparency DTO carries the grouped lines, in the
    reader's language and register, with app display names from the server. Add a `display_name` to `category_map`, or
    a small `app_catalogue` table.
  - The web preview fetches `GET /v1/family/children/:id/transparency?reader=child` and only displays it. Delete
    `fam.kid.facts.*` from the web catalogue.
- If clients must render offline, put the pure renderer and its EN/FR catalogue in `packages/contracts` (TS), with the
  Rust and Kotlin/Swift ports tested against shared fixtures of `facts → lines`, as the contract fixtures are now.
- **Parity test:** for the seeded Maya and Sam, the preview's text equals the device mirror's lines (OK-139's parity
  test, extended).

### CCc-10. The new jobs: one bad family stops all, and three of them have no alarm
**Classification:** next story, OK-151's follow-up with the E4 ops story.

**Reason.**
- `requests.expire` got CCb-4's per-family `try/catch`, its failure counter and its duration. The other new jobs did not:
  - `profile.apply_pending` (`downgrade.ts:99`) and `family.timezone_change` (`family/timezone.ts:40`) call
    `forEachOrganization` with no `catch`. One family that throws — a trigger refusal, a lock timeout — fails the run
    for every family after it.
  - The queue then retries with backoff (`jobs/queue.ts:79`), parks the job as `failed` after 8 attempts, and
    `scheduleRecurring` queues the next one.
  - So a poison family stalls every family's downgrade and every timezone change. Nothing alarms: there is no
    `jobs_failed_total{kind}`, and `jobs.md` covers only the expiry.
- `privacy.weekly_check` is Sev-1, with `missing = notBreaching` on a gauge that is set once a week
  (`app-metrics.tf:27`). If the job throws, times out or never runs, the alarm stays green for good.
- `retention.run` counts failed families with no id and no error (`catch {}`), and `runRequestExpiry` does the same. On
  call sees a number but can't find the family or the cause.

**Suggestion.**
- Make the per-family catch a `forEachOrganization` option, `{isolate: true, metric}`, so every system job gets it. Use
  it in `apply_pending`, `timezone_change` and `retention`.
- Add `jobs_failed_total{kind}` and `jobs_last_success_timestamp{kind}`, with alarms:
  - any `failed` for `profile.apply_pending`, `family.timezone_change` or `family.device_reenrolled`;
  - `privacy.weekly_check` with no success in 8 days → Sev-1 (missing = breaching);
  - `retention.run` as today.
- Log the failing family's **internal organization id** and the error code. An org UUID is not child data (CCb-11 logs
  device ids already). A runbook needs it.
- Add `apply_pending`, `timezone_change` and the privacy check to `docs/runbooks/jobs.md`, each with what a stall means
  for a family. For example, "Sam stays a teen past the date the parent was shown" — the safe side, but say so.

### CCc-11. The removal request: no cool-down, an email per ask, and no answer from Requests
**Classification:** next story (OK-163b follow-up; the owner was asked to confirm the cap note).

**Reason.**
- CCb-5 was honoured:
  - the request is never switched off, never blocked by another kind and never refused by the cap;
  - it lasts 24 h, is limited to one open request per device, and has its own email.
- What was not decided is the loop. After **Not now** the teen can ask again at once, without limit, because the cap
  doesn't refuse it. Each ask notifies and emails **both** parents immediately (request emails are not coalesced, OK-134
  Deviation 2).
- In a family argument that is twenty emails an evening. The fix for noise must not silence the honest exit.

**Suggestion.**
- After a **Not now**, the next removal request from that device is accepted but **coalesced**: in-app at once, email
  only if still unread after 10 minutes, and at most one removal email per device per local day after the first.
- Never refuse it. FR-87's exit stays open, and the device still shows "Asked at 20:14".
- Show the count on the card ("Leo asked 3 times today").

### CCc-12. The beta's tamper alerts: (a) and (d) are wired but nothing fires them yet
**Classification:** next story; a beta gate for E2 (OK-207, OK-220, OK-221).

**Reason.**
- The writers exist (`alertsWriter.deviceSilent`, `removalAttempt`), but they have no producers:
  - the silence sweep is still OK-207;
  - the agent never posts `POST /v1/device/events` (the type is in `api.rs:841`, with no caller).
- Today a parent is told about exactly one tamper case: the extension being turned off.
- A child who kills the agent, uninstalls it, or blocks the API host is shown as "last seen 3 h ago" on Connect, with no
  alert and no email.
- That is documented, but nowhere is it a gate.

**Suggestion.**
- Add a beta-gate checklist row: FR-38 (a) the sweep, (d) the agent's removal events, and the FR-38 false-alert target
  (≤ 1 per device per week, lab), each proven on the slice-1 harness.
- Until then, the parents' copy should not imply monitoring it doesn't do. Connect's "last seen" line is fine; avoid
  "we tell you" in Protection's footer while (a) has no producer (OK-150b Deviation 2 recorded the footer).

### CCc-13. The 10k gap: accept the deviation, but measure what this batch added
**Classification:** next story (OK-153's staging run, E4).

**Reason.**
- Not running 10k families on a 2.8 GB disk is a fair deviation. The generator is linear, 1k → 3k did not move the read
  p95, and the story names staging k6 as the measurement of record.
- What the harness doesn't cover is where this batch adds load:
  - the jobs that visit **every** family (retention hourly, CCc-8; the privacy check weekly; apply_pending and the
    timezone change every 5 minutes);
  - the bell (`listNotifications` → `shapeFamilyBell`, three to four queries per read);
  - the answer path (CCc-8);
  - the device mirrors: each read is its own committed transaction plus a **logged** upsert into
    `device_read_minutes` (`devices/limits.ts:80-100`), and E2 and R2 clients will poll four mirrors.

**Suggestion.**
- The staging run at 10k includes the worker with all recurring jobs running, the bell at 1 read per parent-minute, and
  one mirror poll per device-minute. Record each job's duration and the WAL rate beside the p95s.
- Make `device_read_minutes` UNLOGGED with `fillfactor = 50`, like 112. Losing a window on a crash only loses one
  `data_access_log` row, which is a rate signal, not a record of access.

### CCc-14. Before R2: identity and capability, not fingerprints and versions
**Classification:** next story, the R2 Android/iOS planning (E5/E6 kickoff), with ADR-0013.

**Reason.** Three things in this batch assume a desktop:
- **Fingerprints** for "one device, one family" and tombstones (CCc-3). They don't exist or don't persist on mobile.
- **Capabilities inferred from versions** (CCb-1's minimum versions, and CCc-1's fix). Each new client multiplies the
  table.
- **Four mirrors** (alerts, who looked, transparency, day), each with its own rate-limited transaction. A mobile client
  woken by push will call all four.

**Suggestion.**
- Key device identity on attested keys: Play Integrity / App Attest, and on desktop the OK-220 service key.
- Declare capabilities in the heartbeat (`notice.downgrade`, `protection.guard`, `ask.removal`, `used_elsewhere`). Let
  the server decide from capabilities, not version tables.
- Add one `GET /v1/device/home` that returns the four mirrors' DTOs under one token and one ETag.

### CCc-15. What erasure and retention still leave
**Classification:** next story (OK-148 follow-up, with OK-404 / E3).

**Reason.**
- Ended `devices` rows keep `install_fingerprint_hmac` and stay indefinitely (OK-148 Deviation 2). That outlives the
  90-day tombstone the design chose for that same identifier, and outlives "deleted within 30 days" for the device.
- `audit_logs` `device.link_approved` holds `device_name` (often "Maya's laptop") for a year after erasure (OK-151
  finding).
- `erasure_ledger` is not purged yet.

**Suggestion.**
- Null the fingerprint and the name on `ended` + 7 days (a column update, not a cascade delete). That covers it until
  `devices` can be deleted.
- Write a device id, not the name, in new `device.link_approved` audits.
- Tie the ledger purge to the backup replay window, as the Deviation says.

### Earlier counsel: what this batch claims, and what holds

| Item | Claimed in | Holds? |
|---|---|---|
| CCb-4 one path to expired, outcomes, the other parent | OK-133, OK-134 | **Yes.** `expireRequests` is the only path, with the per-family catch and outcome alerts. The other parent's `new_request` is resolved. The teen's bell never names the site. The push collapse key waits for push. |
| CCb-5 the removal request's rules | OK-163b | **Mostly.** Kind-ordered checks, one per device (unique index), never refused by the cap, 24 h, its own email. Missing: the answer path from Requests (CCc-6) and the re-ask loop (CCc-11). The cap note still awaits the owner. |
| CCb-6 `used_elsewhere` | OK-139 | **Server only.** The heartbeat returns it and the agent parses it (`api.rs:775`), but `budget_for` doesn't use it, and `rd-agent status` still prints "min left" for this computer (`rd-agent/src/main.rs:548`). Carry it to OK-204 with the parity test CCb-6 asked for. |
| CCb-11 metrics and alarms | OK-151 | **Mostly.** Registry, EMF, Terraform and runbooks are in place. Gaps: the jobs (CCc-10). `device_requests_stale_share` is a count over 15 minutes (`Sum > 5`), not a share. The case (d) counters are emitted but not in `E1_METRICS` (OK-163b Deviation 5). |
| CCb-12 the write load | OK-153 | **Yes**, except the midnight jitter. UNLOGGED tables, the single-statement token and the 5-minute `last_seen_at` are in. The jitter is deferred to E2 with the AC amendment, which is acceptable if the amendment is actually filed against OK-115a. |
| CCb-15 10 pm on a phone | OK-134, OK-135 | **Partly.** Alert emails are coalesced (10 minutes, unread only). Undo, "+60 (until midnight: 10 min)", the cool-down and push are not built (OK-135 Deviation 1). Undo and the day's-end label are the two that matter most for the beta. |
| CCb-17 the answer after midnight | — | Not built (Consider). Still worth one sentence on the card. |

---

## Consider

### CCc-16. Cancel and apply at the same moment: say "already applied", not "not found"
`cancelPendingChange` and `runApplyPending` race correctly: the job takes `FOR UPDATE SKIP LOCKED`, and the cancel's
`WHERE applied_at IS NULL` doesn't match an applied row. But the losing parent gets 404 "Pending change". Return 409
`already_applied` with `applied_at`, and have the banner say "This change took effect at 14:05."

### CCc-17. Migrations: stop widening a CHECK enum by drop-and-add
- `notifications_email_template_check` has been dropped and re-added NOT VALID twice (053, 110), and each new template
  means another `ACCESS EXCLUSIVE` on a shared table plus a VALIDATE file. A small `family_email_templates` lookup with
  an FK, or a trigger-checked list in code, avoids it.
- Also, `time_requests_one_open_removal` (110) is built without `CONCURRENTLY` on a populated table. That is brief at
  beta size, but README "Locks" should say why.

### CCc-18. The heartbeat's per-beat work
An unchanged heartbeat no longer rewrites `devices`, which is good. It still runs:
- `policy_receipts` `INSERT … ON CONFLICT`;
- `observePropagation`;
- `deliverDowngradeNotice`;
- `deviceSeen`;
- `childForTier` and `usedElsewhereOf`;
- and holds `devices … FOR UPDATE`.

Gate the first three on "applied revision changed", and `deviceSeen` on "an open silence exists" (one read of
`family_alerts_open`).

### CCc-19. Who looked at "alerts" for every child
`listFamilyAlerts` records an `alerts` view for each child on the page (`modules/alerts/index.ts:420`). When Ana opens
Requests to answer Maya, Leo's app will say "Ana looked at your alerts". It is true, but it is noise for a 9-year-old.
Record the view only for the child filter or the alert opened, or word it "Ana opened the family's alerts".

### CCc-20. The day screen's timezone and the parent's
The child's day uses the child's zone, and the alerts list groups by the parent's zone. When the two differ (a child
travelling, CCb-7), "Earlier today" on Requests and "Maya's day" can name different dates for the same alert. Show the
child's zone on the day screen when it differs from the parent's ("Maya's day, Paris time").


## Resolution (Batch 2b gate fixes, 2026-11-07)

Fixed in two parallel lanes, each finding test-first (red commit, then green), merged at `bc52dcd` on `sdlc/parent-web`. Details per finding: `04-implementation-notes.md`, "# Batch 2b gate fixes, lane 1" and "lane 2". Suites on the merge: API 1080 passed (3 opt-in perf skipped, 2 todo), contracts 344, web 583, Rust `rd-agent-core` 331 + integration, clippy and fmt clean; browser suites in the Phase 5 record.

| ID | Resolution | Proof or owner |
|---|---|---|
| CCc-1 | **Fixed (lane 1).** `heartbeat.v1` minor 1 adds `capabilities` (`downgrade_notice`). A change is delivered only on a heartbeat at the notice revision from a device that declares it, or on the teen's acknowledgement. Today's desktop agent declares none, so a downgrade stays pending (the safe side). The tombstone hold follows the same rule. OK-142b AC2, OK-143 and the Q-18 wording are amended in the notes. | `51e1d81` red → `1da11a0` green. |
| CCc-2 | **Fixed (lane 1).** `pending_profile_changes.reason` (`parent_edit` | `tombstone`, migration 120, backfilled); cancelling a tombstone hold is 409 `hold_not_cancellable`; a superseded tombstone hold signs no `downgrade_cancelled`; truthful EN/FR wording for the device and the parents; the web banner has no Cancel for a tombstone hold. | `994eaa1` red → `7e290b3` green. |
| CCc-3 | **Fixed (lane 1)**: see CR2c-1 in `04-code-review2-batch2b.md`. | `ac4b79a` → `1d55ef8`, `f3a270f`. |
| CCc-4 | **Fixed (lane 2).** Family A's `device_reenrolled` alert is emailed (generic `needs_attention`, no child data) and reads "<device> is no longer connected to your family"; B's stays in-app. With CCc-3 it is raised only when A's device actually leaves. | `3afa772` red → `dcece9f` green. |
| CCc-5 | **Fixed (lane 2).** Real EN/FR wording for `removal_attempt` (count, last attempt, admin removal), the informational silence after an approval or code, and removal outcomes, in the alerts list, the bell and emails; a contracts list of every alert and notice key with tests that each has real text (no generic fallback). | `c6b9b9d` red → `7d091cb` green. |
| CCc-6 | **Fixed (lane 2).** Review links to the device's Allow sheet with the request; Allow or the code view sends `request_id`, and without it the device's open removal request still closes; the other parent's Not now is then 409 `already_answered` (e2e with axe). | `3c94704` red → `227da07` green. |
| CCc-7 | **Fixed (lane 2).** Reopening within 24 h writes no new notice or email (it marks the existing bell item unread); the delayed email is skipped if the alert closed before it was due. | `5ef9ae2` red → `420adaa` green. |
| CCc-8 | **Fixed (lane 2).** Migration 126 builds `notifications_org_created` and `notifications_ref` CONCURRENTLY; retention visits only families with something to delete; plan tests pin retention, the answer/expiry update, the reopen and erasure. | `4d7de5c` red → `d1ea003` green. |
| CCc-9 | **Next story: OK-165** (server renders the child's transparency text; clients display it). Before E2 and R2. Until then the web preview's copied catalogue is covered by the CCc-5 key tests only. | `03-stories.md` Batch 2b gate follow-ups. |
| CCc-10 | **Fixed in part (lane 2).** `profile.apply_pending` and `family.timezone_change` isolate each family (`jobs_family_failures_total{kind}`, Sev-2 alarms); the privacy check's age (`privacy_check_age_seconds`) alarms at Sev-1 above 8 days and when missing. Job-failure alarms for `family.device_reenrolled` and `family.device_move_held`: **OK-167** (E4 ops). | `708230c` red → `8999dc1` green; runbooks `jobs.md`, `privacy-invariants.md`. |
| CCc-11 | **Next story: OK-166** (removal request cool-down after Not now, coalesced email per device per day, answer from Requests). | `03-stories.md` follow-ups. |
| CCc-12 | **Beta gate.** Tamper cases (a) silence and (d) attempts have writers and tests but no producer yet: the silence sweep is OK-207 (E2) and the desktop attempt events are OK-220/OK-221. Recorded as a beta-exit criterion. | `03-stories.md` follow-ups; OK-207, OK-220, OK-221. |
| CCc-13 | **Accepted deviation.** 10k families was not run locally (disk); 1k and 3k are recorded. The staging run (`PERF_FAMILIES=10000`, k6 config in `infra/perf/`) must include the jobs, the bell and the device mirror reads: added to OK-153's staging checklist. | OK-153 notes; `03-stories.md` follow-ups. |
| CCc-14 | **Next: before R2.** An ADR for device identity on attested keys and declared capabilities (the CCc-1 capability flag is the first step). **OK-168.** | `03-stories.md` follow-ups. |
| CCc-15 | **Fixed (lane 1)** with CR2c-4: ended devices' fingerprint and key are scrubbed after 7 days, and a family's `device.link_approved` audit row no longer stores the device name (the OK-140 note). | `e0fd5be` → `5614a53`. |
| CCc-16 | **Consider, backlog.** "Already applied" instead of 404 when cancel and apply race. | Backlog. |
| CCc-17 | **Consider, adopted as a convention** for new migrations (lookup tables or NOT VALID + VALIDATE instead of drop-and-add CHECKs); existing ones stay. | Migration README note pending in OK-167. |
| CCc-18 | **Consider, backlog** (the heartbeat's per-beat work), measured in the 10k staging run. | OK-153 staging. |
| CCc-19 | **Consider, backlog** (who-looked rows for every child on the alerts list). | Backlog. |
| CCc-20 | **Consider, backlog** (the day screen in the parent's vs the child's timezone): the child's stays the rule. | Backlog. |
