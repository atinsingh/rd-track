# 04 — Code Counsel (Phase 4, Epic 1 Batch 2): link and enrol, requests, the Rust agent, slice 1 exit

**Scope.** `7e34339..6b84a19`: link and enrol with device keys and signatures, the PWA shell and offline Today,
`heartbeat.v1` and the Postgres limits, device requests, answers, bonuses, grants and expiry, the keep-list, the
Rust agent (sync, usage, ask, offline queue, the server clock), the Today, Rules, Connect and Requests screens, the
contract gate, the slice-1 exit job and the review fixes (D1–D4). Read against PRD FR-7, FR-22, FR-28, FR-34 – FR-39,
FR-56, FR-57 and NFR-7, NFR-11; architecture §5.3, §6.6, §8.2 and §16.1; the stories of Batch 2 and the plan in §8
(OK-133 – OK-139, OK-163b, OK-151, OK-153, E2 OK-202 – OK-207, OK-220, OK-221, OK-407); and the resolution tables of
`04-code-review1-batch2.md` and `04-code-review2-batch2.md`. Those reviews covered AC coverage, correctness and
security line by line, so this note does not repeat them.

**Method.** I read the diffs of the request module, the device auth, limits, heartbeat and sync modules, the service
worker and the Requests screen's logic, and the agent's `family_agent`, `family_requests`, `device_key`, `api`,
`removal` and `removal_guard` modules. One probe in a private database (`openkin_ccb2_probe`, dropped afterwards)
ran `EXPLAIN` on the folded screen-time subquery with 20k devices and 600k day rows. I did not re-run the suites:
the two reviews and the fix notes ran them green at `6b84a19`'s parents (API 740, contracts 214, web 375, Rust 400,
e2e 394, slice 1 exit green). I changed no code.

**Where the risk is.** The server side of the request loop is careful: first answer wins, the bonus on the child's
date, D2/D3, one open request per child under a row lock, and the expiry is tested across DST. The risk is in two
places:
- **The agent reports what the policy says, not what the device can do.** The clearest case is protection
  (CCb-1). The day the agent computes is another (CCb-2).
- **Batch 2b and E2 will build on assumptions the code makes quietly:**
  - one expiry path (CCb-4);
  - the removal request's place in `createDeviceRequest` (CCb-5);
  - each device counting only its own minutes (CCb-6);
  - the child's timezone as a fixed fact (CCb-7);
  - a device key the child can copy (CCb-8).

Labels: **Fix now** means before the batch closes and before E2 starts copying the agent loop into native clients.
**Next story** names the story that should absorb the item. **Consider** is optional.

---

## Fix now

### CCb-1. The desktop agent tells the server "protection on" when nothing protects
**Classification:** fix now.

**Reason.**
- `FamilyAgent::heartbeat_body` (`family_agent.rs:727-737`) maps the guard's `ProtectionState::On` to
  `protection: {state: 'on'}`. `RemovalGuard` computes that state from the **signed policy and the latch**, not from
  whether this computer can stop a removal. Until OK-220 nothing can:
  - there is no service, no daemon and no ACL;
  - the files are the child's own (CR2b-6).
- The default is `on` (OK-163a, owner decision), so every newly enrolled Windows or Mac device reports `on`.
  `effectiveProtection('on', 'on')` is `'on'` (`packages/contracts/src/removal-protection.ts:126`), so the parent
  reads "Protected. Only a parent can remove Openkin from Leo's account."
- That is the failure CC-2 was raised to prevent. CC-2 moved the parent line from the desired state to the
  reported one, and Batch 2's agent now reports the desired state as if it were real.
- `protection()` (`:328-338`) also returns `On` when the guard's state file can't be read. Failing closed is
  right for *enforcement*. For *reporting* it claims a protection the device may not hold.
- The agent never sends `unsupported`. The contract has the value and the web has the copy for it.

**Suggestion.**
- **Agent:**
  - Add a capability to the agent: a `PlatformGuard` trait whose default `NoGuard` answers "can't hold".
  - `heartbeat_body` sends `{state: 'unsupported', reason: 'no_guard'}` while the guard is `NoGuard`, whatever the
    policy says. It sends `on` only when a platform guard (OK-220, OK-511) confirms that it holds.
  - A guard-state error is reported as `{state: 'off', reason: 'guard_error'}` (and the error is logged). It never
    reads `on`.
- **Server (belt and braces):**
  - Add `FAMILY_PROTECTION_MIN_VERSION[os]`, unset meaning "none yet".
  - A heartbeat reporting `on` from an agent below that version, on `windows`, `macos` or `linux`, is stored as
    `unsupported` with reason `agent_version`.
  - With this, an old or forged agent can't light the parent's "Protected" line (CCb-8).
- **Tests:**
  - Rust: with `removal_protection: 'on'` signed and no platform guard, the heartbeat says `unsupported`.
  - API: an `on` from a desktop agent below the minimum is stored `unsupported`.
  - e2e: the slice-1 device's row on Protection reads "can't hold protection yet", not "Protected".

### CCb-2. Trusted time stops while the computer is off, so the "child's today" goes back a day after an offline boot
**Classification:** fix now (asks and usage); OK-206 adopts the same function for the budget.

**Reason.**
- Trusted time is the highest verified `issued_at` plus monotonic time since. After a reboot it resumes from the
  persisted high-water mark, "so time spent powered off does not count" (`removal.rs:266-305`). That is right for
  `not_after`, the latch and `protection_until`. It is wrong for **which day it is**.
- `child_local_date()` (`family_agent.rs:341-353`) uses trusted time. So consider a laptop shut down at 21:00 and
  opened at 08:00 the next day with no network (a car, a cottage, a plane). Until the first document arrives:
  - **asks are dropped:** `ask()` stamps a `more_time` with **yesterday's** `local_date` (D3). On reconnect the new
    document re-anchors the clock, and `RequestDesk::run_due` (`family_requests.rs:751`) drops the ask as "from
    yesterday". The child sees "That request was from yesterday, so it wasn't sent." after asking that morning. If
    the ask goes out before the first fetch, the server returns 422 `request_stale` with the same result.
  - **usage lands on the wrong day:** usage is bucketed on the same date (`family_usage.rs`, "on trusted time"). The
    morning's minutes go to yesterday, so the parent's Today and the Activity history are wrong.
  - **enforcement in E2 would be wrong:** `budget()` reads yesterday's budget and yesterday's used minutes. Under
    OK-202 a child who used their time yesterday is locked out at boot, and FR-56 says "offline ≥ 7 days".
- Sleep is fine (the monotonic clock counts suspend). Shutdowns and reboots are not, and they are common on family
  laptops.

**Suggestion.**
- Add one function, `day_now()`, for **day bucketing only** (asks, usage, budget day, the midnight refetch):
  - **trusted time**, when a document was verified **in this boot**, or when the wall clock and trusted time agree
    within 5 minutes;
  - otherwise **`max(trusted, wall)`, capped at trusted + 7 days** (the FR-56 window).
- Moving the clock *back* never changes the day (FR-56's test still holds). Moving it *forward* while offline can
  start a new day early. That is the residual OK-206 must accept or tighten, and the agent reports it:
  - `clock_skew_s` is already in the heartbeat;
  - a `day_from_wall` flag goes on usage days counted that way, for OK-206's reconciliation line.
- Keep trusted time for `not_after`, `protection_until`, the latch, code steps and the queue's 7-day ageing.
- **Tests:**
  - A scenario vector beside `removal-scenarios.v1.json`: anchor at 21:00 D, persist, reboot with monotonic 0 and
    wall 08:00 D+1, offline. The ask carries D+1, is sent on reconnect and isn't dropped, and the usage lands on D+1.
  - The same with the wall clock set back 3 h: the day is D and nothing resets.

### CCb-3. Remove the resend that reads zod's error text; declare the minor instead
**Classification:** fix now.

**Reason.**
- `create_device_request` (`api.rs:1449-1473`) resends a request without `client_request_id` and `local_date` when
  `refuses_only_keys` (`api.rs:1066-1081`) finds zod's English message `Unrecognized key(s) "…"` naming only those
  keys. That couples the agent to a library's message wording.
- It also turns off D2 and D3 for that request without saying so. No such server exists in any environment, because
  the server agent shipped D2/D3 in the same batch.
- The real cause is a contract slip. The agent sends minor-1 fields while declaring no `minor`, which defaults to 0.
  The protocol already has the negotiation for this: a higher `minor` is 400 `unsupported_minor {max_minor}`
  (`requests/index.ts:54`).
- E2's clients (OK-511, OK-807) will copy whatever the Rust agent does here.

**Suggestion.**
- **Agent:**
  - delete the sniff and `refuses_only_keys`;
  - set `minor: Some(1)` whenever `client_request_id` or `local_date` is present;
  - treat `unsupported_minor` as a hard error and log it (servers deploy before agents; see CCb-15 for the order
    check).
- **Contract gate:**
  - a fixture test that every valid body using a field introduced at minor N declares `minor >= N`;
  - a Rust test that the agent's own builders do too.

---

## Next story

### CCb-4. One path to "expired", and the request outcomes Batch 2b's alerts need
**Classification:** next story, OK-133 (with OK-134, OK-135 and OK-139).

**Reason.**
- Requests become `expired` on **two** paths:
  - the job `requests.expire`, which wakes the child's devices;
  - a silent `UPDATE` inside `createDeviceRequest` (`requests/index.ts:113-116`), which wakes nothing and records
    nothing.
- When OK-133 writes a `request_outcome` ("Not answered") from the job, every request expired on the second path
  will have no outcome, no bell item and no device wake.
- OK-123 also sends no notice to the other parent on an answer. At 10 pm both parents get the "new request" push.
  One answers, and the other's push and email still say "Maya is asking" until they open the app.

**Suggestion.**
- Route both through one `expireRequests(q, {orgId, childId?, now})`. It runs `UPDATE … RETURNING id, child_id,
  kind`, and for each row writes the outcome alert (dedupe key `request:<id>:outcome`) and calls
  `notifyChildInbox`. `createDeviceRequest` calls it for its child.
- Give the job a per-family `try/catch` with `requests_expire_failures_total`, so one bad family doesn't stop the
  rest.
- When an answer is written:
  - write `request_outcome` for the **other** parents: "Ana gave Maya +15 min";
  - mark their `new_request` notifications resolved (OK-134);
  - use the request id as the push collapse key, so the second parent's phone shows the outcome, not the ask.
- **Teen shaping for the bell (OK-134):**
  - a teen's own unblock request may name the site **only** on Requests (OK-135 AC2);
  - `shapeNotification` for a teen's request reads "Sam asked to unblock a site" and never carries the note;
  - add it to the OK-150a DOM sweep.
- The outcome alert's `data` holds the request reference, the decision and the minutes. It never holds the note or
  the target.

### CCb-5. The `removal` request needs its own rules in `createDeviceRequest` (OK-163b)
**Classification:** next story, OK-163b.

**Reason.** `createDeviceRequest` already exempts `kind <> 'removal'` from one-open-per-child (in the query and in
the partial index `time_requests_one_open`). But four things are in the wrong place for OK-163b AC2:
- **Asking switched off:** the FR-28 check (`allow_requests`, `:104-106`) runs before any kind check, so a `removal`
  request is refused when asking is off. AC2 says it must be accepted.
- **Second removal request:** nothing refuses a second open `removal` request from the same device. AC2 says it
  must.
- **Daily cap:** the cap of 10 a day (`:125-130`) refuses with 429. AC2 says a removal request "counts toward the 10
  a day". The ACs don't say whether it may be *refused* by the cap. Being able to ask a parent to remove Openkin is
  the honest exit FR-87 promises, and a cap that silences it reads as a trap.
- **Expiry:** `requestExpiresAt` expires every request at the child's midnight. "I need Openkin off my laptop for
  the school exam software" asked at 23:30 expires in 30 minutes.

**Suggestion.**
- Order the checks by kind: `removal` skips `allow_requests` and the one-open rule.
- Add `CREATE UNIQUE INDEX … ON time_requests (organization_id, device_id) WHERE kind = 'removal' AND status IN
  ('open','talking')`.
- Count a removal request in the daily number but **never refuse it for the cap**. The owner should confirm this
  as an AC note.
- Give `removal` a 24 h expiry, or none until answered, recorded in the contract.
- D3 doesn't apply: a removal request isn't tied to a day.
- Use a separate `emailTemplate` (`removal_request`) so the parent sees it isn't a time ask.
- Its "Not now" writes the CCb-4 outcome, and the device's CantRemove screen shows it.

### CCb-6. Each device counts only its own minutes; the parent sees the family's total
**Classification:** next story, OK-139 (contract) before OK-204 (enforcement).

**Reason.**
- `budget_for` (`family_requests.rs:470-500`) subtracts **this computer's** minutes (`time_left_minutes`: "what
  is left … after this computer's minutes").
- Today subtracts the sum over all of the child's devices (OK-120 AC2, FR-22 "shared across all of the child's
  devices").
- With two devices the child's tray says "40 min left" while the parent's Today says "10 min left". That breaks
  "I see what they see" (OK-139) today. In E2 it doubles the budget.
- FR-22 says each device enforces "the remaining budget as of its last sync", but no contract carries the other
  devices' minutes to the device.

**Suggestion.**
- Decide the contract in OK-139, not in OK-204: `used_elsewhere {local_date, minutes, as_of}`, computed by the same
  folded builder as Today.
- Where it comes from: the heartbeat response, or `GET /v1/device/today`. It may be unsigned, because it can only
  lower time and it arrives over TLS from the API.
- The agent uses `max(local + elsewhere, last_known_total)`.
- Until then, the tray and the CLI label the number "left on this computer".
- Add a parity test: Maya's tray number equals Today's `time_left` with two devices.

### CCb-7. The child's timezone is a fixed fact: travel and timezone edits
**Classification:** next story, OK-158 (the edit) and OK-140 (the API), with OK-206.

**Reason.**
- Everything is keyed on `users.timezone`: the bonus date, the request's `local_date`, the 10-a-day count,
  `requestExpiresAt`, usage days and the agent's midnight.
- A child who travels keeps the home day. A Toronto child in Paris has their day reset at 06:00 local, and their
  requests expire then. That is defensible, but nothing says so to the child.
- When a parent edits the timezone mid-trip (OK-158 AC2), the edit takes effect at once on the server and at the
  next fetch on the device:
  - a bonus already granted for "today" in the old zone can fall on yesterday or tomorrow in the new one, so it is
    lost or appears twice;
  - usage can merge two definitions of one date into a 30-hour day;
  - during the gap, D3 can refuse a fresh ask as stale because the two sides disagree on the date.

**Suggestion.**
- A timezone change takes effect at the **next local midnight of the old zone**: `timezone_from {tz,
  effective_at}` in the signed document. Bonuses, usage and requests keep their stored `local_date`.
- On edit, the settings screen says "Maya's day will follow Paris time from tomorrow."
- The child's surfaces show the reset time in the device's zone when it differs: "Your day resets at 6:00 (midnight
  at home)".
- Add tests at the boundary (the edit at 23:30 and at 00:30 in the old zone) for the bonus, D3 and the daily
  count.

### CCb-8. The device key on a standard account: what a child can do with it today, and how OK-220 must take it back
**Classification:** next story, OK-207 (detection) and OK-220 with OK-407 (rotation).

**Reason.**
- What the child can do today with a copied key and credential (CR2b-6):
  - **Not:** get more time. Time comes only from the signed document.
  - **Not:** read another child's data.
  - **Can:** send heartbeats from a script while the real agent is stopped. These can claim an applied revision,
    an extension `on`, "online", and (without CCb-1's server cap) protection `on`. That defeats the silence alert
    (OK-207) and the effective protection line.
  - **Can:** send `usage.v1` snapshots with a higher `seq` and fewer minutes, so the parent sees less than was
    used.
  - **Can:** ask and read requests, within the limits.
- So the exposure is the **integrity of what the parent sees**, not the rules. That matters most for a product
  whose promise is an honest picture.
- OK-220 plans to keep the key in the service store. If it **moves** the existing file there, the key the child
  already copied stays valid for good.

**Suggestion.**
- **Detect clones (OK-207):**
  - the heartbeat carries `boot_id` (random per process start) and a per-boot counter;
  - two `boot_id`s interleaving on one credential within 10 minutes write a `device_cloned` alert, and
    `clock_changed` is already an OK-133 kind;
  - the same check covers a restored backup (CC-7).
- **Rotate at OK-220, don't migrate:** the service generates a **new** key in its own store and calls
  `rotate-key` (OK-407), signed by the old key once. The server then refuses the old key.
- **Record `key_store: 'user' | 'service'` at enrolment and rotation.** The server can then refuse any trust claim
  from a `user` key:
  - protection `on`;
  - later, the FR-38 tamper states.
- The beta gate states the residual in the parent's words: "On this computer, Openkin can't yet stop changes made
  by someone signed in as Leo."

### CCb-9. The server clock offset is safe, but keep it a signing detail
**Classification:** next story, OK-206 (with OK-407).

**Reason.** The questions asked, answered:
- **Can a man-in-the-middle set it?**
  - Not across TLS. `ureq` 2 with the `tls` feature uses rustls and the bundled webpki roots, so a root installed
    in the child's user store doesn't intercept.
  - A child who points the config at their own HTTPS server owns the agent anyway on a standard account (CR2b-6).
  - The worst an attacker can do with the offset is make the device's own signatures fail, which they could do by
    dropping packets.
- **Is it bounded?** No. Any parseable `Date` sets it (`device_key.rs:175-200`). The harm is limited to a self-DoS,
  which one retry repairs.
- **Does it touch trusted time or `RemovalGuard`?** No, and the doc comments say why. That separation is the most
  important property here.
- **Three things to keep it that way:**
  - **It is exposed:** `ServerClock::offset_s()`, `DeviceSigner::offset_s()` and `ApiClient::server_clock()` are
    `pub`. An E2 developer who needs "server time" for the lock screen will reach for `wall + offset`. Offline
    that is just the wall clock, and online it is unverified.
  - **A cached `Date` sets a stale offset:** a `Date` from a cache (a CDN in front of the API in E4, or a proxy's
    304) is stale. Each stale offset costs one 401 and a retry. If it alternates, the device makes twice the calls.
  - **Ops can't see it:** there is no signal for how often recoveries happen.

**Suggestion.**
- Make the offset `pub(crate)` and readable only by `DeviceSigner::header`, so the signer is the only user. Add a
  compile-fail doc test, or a `clippy.toml` `disallowed-methods` entry, for use outside `api.rs` and
  `device_key.rs`.
- Ignore a `Date` on responses that carry `Age`, and on 304s. Ignore offsets beyond ±10 years.
- Count `signature_retries` and `offset_changes` in the agent and send them in the heartbeat (`minor` bump) for
  CCb-12.
- Keep the D1 retry at "once per request". The CCb-3 minor rule and D2's idempotency make the one retry safe for
  asks.

### CCb-10. The parent's offline Today and a shared family iPad
**Classification:** next story, OK-149 follow-up (the label) and the auth epic (shared devices).

**Reason.** The worker is careful about *what* it keeps. Two gaps are about *who* and *when*:
- **When:** `offline.asOf` prints only the time (`offlineAsOf = formatTime`). A Today saved at 22:12 and opened
  offline at 07:00 reads "Showing Today as of 10:12 pm" with yesterday's "Maya has 0 min left" and yesterday's
  open requests, under the title *Today*.
- **Who:**
  - The cache isn't tied to an account. It is cleared on sign-in, sign-out and any 401, and capped at 24 h, which
    is good.
  - But on a family iPad where a parent stays signed in, the child just opens the PWA. Online or offline, the
    under-13 sibling's request notes and targets are on Today.
  - That isn't a worker bug. Parent apps on shared devices are a known pattern, and the product has no answer for
    it yet.

**Suggestion.**
- When `savedAt` isn't today in the family's zone, the notice reads "You're offline. Showing Monday at 10:12 pm".
  The cards say "Yesterday" instead of "today", and request cards say "may have expired".
- Offer "This is a shared device" at sign-in: no offline cache, a session that ends when the PWA is closed or after
  30 minutes idle, and an optional app PIN or passkey for re-entry.
- Don't make the PWA's offline cache work across accounts. Keep the clear on sign-in.

### CCb-11. Before the beta: the metrics, alerts and logs ops needs from this batch
**Classification:** next story, OK-151 (emit and alarm), with the E4 ops story (dashboards and paging).

**Reason.**
- Today the only signals are three in-memory histograms per process (CR2b-16), `device_rate_limited_total` and
  `signer_clock_skew_total`. Nothing counts refused device signatures. A 401 storm therefore can't be seen:
  - after a bad deploy, or a database restore (CCb-13), every agent retries forever;
  - this is correct behaviour, because a bare 401 never releases anything;
  - but ops won't know until parents write in.

**Suggestion.** Counters (no ids in labels) and their alarms:

| Signal | Metric | Alarm |
|---|---|---|
| Rule propagation | `rules_propagation_seconds` (histogram, CR2b-16 buckets) | p95 > 60 s for 15 min (NFR-11) |
| Answer to device | `answer_to_device_seconds` | p95 > 60 s for 15 min |
| Request to notification | `request_to_notification_seconds` | p95 > 10 s |
| Answer latency (product) | `request_to_answer_seconds{channel}` (RC-9), `requests_expired_unanswered_total` | dashboard only; watch the unanswered share |
| Ask failures | `device_requests_total{result}` (`created`, `replayed`, `stale`, `open`, `limit`, `disabled`, `protected`) | `stale` > 5 % of asks (CCb-2, CCb-7) |
| Auth | `device_auth_refused_total{code}` (`time_skew`, `bad_signature`, `key_required`, `revoked`, `unknown_token`) | `unknown_token` or `bad_signature` > 5× baseline for 10 min (a 401 storm) |
| Skew | `clock_skew_s` distribution from heartbeats; the agent's `signature_retries` (CCb-9) | retries > 1 per device-hour fleet-wide |
| Devices behind | devices heartbeating with `applied_revision` < the family's revision for > 24 h | any, per platform and agent version |
| App vs DB clock | the app clock (signatures, `Date`) against the DB clock (signing) per task | > 30 s (the ±300 s window then shrinks for that task) |
| Jobs | `requests_expire_failures_total`, the job's duration and the families it covered | any failure; duration > 30 s |

Logs: one structured line per refused device call with `request_id`, `code` and the device id (an internal id,
not a child's), never the body. Log the D1 retry at `info` on the agent with the two offsets.

### CCb-12. 10k families: the writes, not the Today read, are the load
**Classification:** next story, OK-153.

**Reason.** OK-153 measures reads (the Today p95). At 10k families (20k devices, OK-153's model) the steady writes
are the larger cost:
- **The sync lease** (`acquireDeviceLease`): an `INSERT … ON CONFLICT UPDATE` and a `DELETE` per 25-second hold.
  That is about 800 of each per second.
- **The heartbeat bucket** (`takeDeviceToken`): an insert-if-absent, a `SELECT … FOR UPDATE` and an `UPDATE`, about
  330 times a second. That comes on top of the `devices` update, the `policy_receipts` insert and the
  `policy_revision_saves` update.
- **The asks, reads and usage:** `spendDeviceToken` adds a whole committed transaction to each.
- Together that is roughly 2,000 – 2,500 commits a second of housekeeping. It means WAL volume and autovacuum churn
  on three small, hot tables.
- **The midnight herd:** every agent refetches at the child's local midnight with no jitter (`family_agent.rs:584`;
  OK-115a AC5). If 40 % of the families share a timezone, about 8,000 signed-document fetches arrive in the same
  second, each in a signing transaction.
- **CR2b-14** (the unfiltered folded subqueries) is not a problem. The probe's plan pushes `child_id` and the date
  range into the subquery: an index scan on `screen_time_days_pkey` and a nested loop to `devices`, cost 17, over
  600k rows.

**Suggestion.**
- Make `device_rate_buckets` and `device_leases` `UNLOGGED`, with `fillfactor = 50`. They are disposable after a
  crash, so this means no WAL and HOT updates.
- Take a token in **one** statement: `INSERT … ON CONFLICT (device_id, bucket) DO UPDATE SET tokens =
  least(cap, b.tokens + elapsed*rate) - 1 … WHERE <that> >= 1 RETURNING tokens`, with no row returned meaning 429.
- Write `devices.last_seen_at` at most every 5 minutes unless the state changed. The silence threshold is 10
  minutes (FR-17).
- Spread the midnight refetch over 0 – 10 minutes (seeded per device). Amend OK-115a AC5 to "within 10 minutes after
  midnight". The cached document already carries the week, and a bonus for the new day is 0 until a parent grants
  one.
- Add a write-load scenario to OK-153's k6 run (20k simulated agents: heartbeat, long-poll and usage), and a plan
  test that pins CR2b-14's pushdown. Close CR2b-14 with that.

### CCb-13. A database restore would make every device refuse new rules
**Classification:** next story, OK-407 (the service-owned revision floor), with the E4 restore runbook.

**Reason.**
- Each device keeps a revision **floor** and refuses any document below it (the rollback defence, OK-115a).
- A point-in-time restore takes `organizations.policy_revision` back by however many saves and answers happened
  after the restore point. Every device that fetched in that window then refuses the restored server's documents
  as a rollback, until the family has saved that many times again:
  - a parent's new rule never arrives;
  - a "+15" never arrives;
  - the parents' screens look normal.
- Devices enrolled after the restore point get 401 for good, with no path but re-linking.

**Suggestion.**
- Add a server **revision epoch**: the signed revision becomes `epoch × 2^32 + counter`, or a separate signed
  `epoch` the floor compares first.
- The restore runbook bumps the epoch before the API takes traffic.
- Add a restore drill to the beta gate. It should prove that a device with floor *n* applies a document after a
  restore to *n − 5*, and that a device enrolled after the restore point is told "Openkin needs to be connected
  again", not left silent.

### CCb-14. CI: the slice-1 exit job and the e2e suite's growth
**Classification:** next story, OK-147 (e2e data) and OK-126b (the exit job).

**Reason.**
- **Slice 1 exit:** one worker, no retries and about 85 s is the right shape for a required check, with three
  weaknesses:
  - **No `timeout-minutes`** on any job. A hung agent or global setup holds a required check for GitHub's
    default of 6 h.
  - **Midnight:** the seeded child is in Toronto and the job runs at any hour. A run that crosses Toronto midnight
    asks on one day and is answered on the next. The 15-minute bonus then lands on the new day, the budget
    comparison is between two days, and a 30-minute expiry can fire. Rare, but it is exactly the flake that teaches
    a team to re-run red checks.
  - **A second debug build:** the job builds the agent again although the `agent` job already built it.
- **E2E growth:** 394 tests in 5.2 minutes on two workers and three projects. Each new screen adds its specs three
  times. At the E1 exit rate (about 60 tests a sprint), the suite reaches about 12 minutes by sprint 12, and the
  requests specs still share the seeded Maya under an advisory lock (CR1b-15).

**Suggestion.**
- Set `timeout-minutes: 15` on `slice1-exit` and `web-e2e`, and 30 on the others.
- In the slice-1 global setup, choose the child's timezone so that local midnight is at least 1 hour away from the
  start of the run, and assert it.
- Build `rd-agent` once and pass it as an artifact (`needs: agent`).
- Add the CCb-3 order check: the agent at HEAD against the server at the previous release tag, nightly.
- For the e2e suite:
  - shard by project (three jobs);
  - on pull requests, run the iPhone 14 and Pixel 7 projects only on specs tagged `@mobile` (layout, the sheet,
    the keyboard), and run everything nightly and on `main`;
  - give each Playwright worker its own database, cloned from a template, so `workers` can rise to 4 and the
    advisory lock goes away. OK-147 builds per-test families anyway.

### CCb-15. 10 pm on a phone: the parent's answer, and how they get there
**Classification:** next story, OK-134 (push), with OK-135 (the screen).

**Reason.**
- The card is clear: the ask, "2 min ago · 25 min left today", +15/+30/+60 with the asked one filled, and Not now.
  Five things hurt at night:
  - **No undo.** One tap answers. A thumb on +60 instead of +15 at 22:00 can't be taken back.
  - **No sense of the day's end.** At 23:50, "+60" lasts 10 minutes (the bonus is for today). The parent doesn't
    know that, and nor does the child, who reads "+60".
  - **Repeated asks.** "Not now" lets the child ask again at once, up to 10 times. Each ask notifies and emails both
    parents.
  - **The email link opens Safari.** On iOS an installed PWA keeps its own cookies. The email's link opens Safari,
    which isn't signed in, so the parent signs in at 10 pm on a phone to answer "+15".
  - **The second parent's alert stays stale** after the first parent answers (CCb-4).

**Suggestion.**
- **Undo:** a 5-second "Undo" toast. The server holds the answer as `pending` for those 5 seconds before it bumps
  the revision, or allows a revert by the same parent until the device has read it (`answer_delivered_at IS NULL`).
- **The day's end:** when less than the chosen minutes remain in the child's day, the button reads "+60 (until
  midnight: 10 min)". The child's answer line says the same.
- **Repeated asks:** a 10-minute cool-down after "Not now" (422 `ask_cooldown`, shown on the device as "Ask again
  at 10:20"). Coalesce the email: send it only if the bell item is still unread after 10 minutes.
- **Getting there:** make Web Push for the installed PWA the primary channel (iOS 16.4 and later; it opens the
  PWA). Keep email as the fallback, and say in Settings that on iPhone the home-screen app is the one to use.

### CCb-16. The child's ask in E2: it can't keep signing from the child's account
**Classification:** next story, OK-202 (the lock screen) with OK-220 (the service).

**Reason.**
- Today the child asks through `rd-agent ask` or the tray. Both open the credential and the device key from the
  child's data directory and sign the call themselves. The one-off CLI even guesses the date from
  `family-status.json` when it is at most 60 s old.
- Once OK-220 moves the key into the service store (CCb-8), the child's UI process can no longer sign. The lock
  screen at 0 (OK-202) is the most important ask surface, and it would have no path to the server.
- The child-facing outcomes are spread over `AskOutcome`, the request list and the status file, with copy in the
  agent. The tray, the lock screen, Android and iOS will each phrase "queued", "already open", "from yesterday",
  "asking is off" and "limit reached".

**Suggestion.**
- Make ask and read **service IPC commands** now, in the agent core's API:
  - the transport is a named pipe with an ACL for the logged-in child (Windows), XPC (macOS) or a Unix socket with
    peer credentials (Linux);
  - add a local rate limit;
  - the CLI and the tray become IPC clients.
- Put one `RequestView` state (queued, sent, open, answered, expired, refused with a reason) and its catalogue keys
  in `packages/contracts`. Every client renders the same words, and OK-139's parity test covers them.
- Add the note to the tray's ask (the CR1b deviation). For a teen the note is their voice, and it is the only part
  of the ask that says why.

---

## Consider

### CCb-17. Say what happens to an answer after the child's midnight
A request asked at 23:50 can be answered until 00:20. The bonus then goes to the **new** day, which the tests enshrine
on purpose, while D3 refuses a new ask dated yesterday. Both are defensible. The parent's card should say "It's a new
day for Maya: +15 goes on today's time", and the child's line should say the same.

### CCb-18. School and corporate proxies
The webpki roots (CCb-9) mean the agent fails closed behind a TLS-inspecting proxy, as on some school networks. That
is the right default. Have the status say "This network blocks Openkin's connection" (a TLS `UnknownIssuer`), not a
generic failure. Record that any move to OS roots reopens the CCb-9 analysis.

### CCb-19. Show the open request on the second device
Two devices asking at once is sound: the child row lock and the partial unique index allow one open request. The
device that loses gets 409 `request_open`, and an offline ask flushed later is dropped the same way. Have that device
show the open request from its `GET /v1/device/requests` ("Waiting for an answer to your ask from the laptop"), not
only "You already have a request open".

---

## What I checked and found sound (no action)

- **Answering:**
  - first answer wins in one conditional `UPDATE`, with real concurrency tests;
  - the bonus is on the child's date (CR1b-4 killed M2) and capped at 1440;
  - an approval bumps the revision, so time arrives only in the signed document.
- **D2 and D3:**
  - D2 is checked under the child's row lock, so a replay answers the original 201 whatever became of it;
  - a request without `local_date` keeps working.
- **DST:** `requestExpiresAt` is tested on Toronto's fall-back day. Budgets are minutes, so 23-hour and 25-hour days
  need nothing more.
- **Teen notes:**
  - stored as asked;
  - shown on Requests only;
  - kept out of Today, emails, the audit log and logs (mutants M4, W4 and W4b killed).
- **D1:**
  - the offset is learned from every response and persisted;
  - there is one retry, and only when the offset moved;
  - `device_revoked` is never retried;
  - it never moves trusted time.
- **The worker:**
  - it caches Today alone, after Today has shown;
  - a generation counter guards against races;
  - it is cleared on sign-in, sign-out and any 401, and capped at 24 h.
- **The keep-list:**
  - the app role can't `UPDATE` or `DELETE` it (071);
  - only `device_id` can be filled in.
- **Today's folded queries:** the predicates are pushed down (CCb-12).

---

## Verdict

**Pass with conditions.** Batch 2 closes slice 1 with a server request loop that is careful and well tested, and the
review fixes (D1–D4, one computer one child, the streaming body cap) are sound. Three items should be fixed before
the batch closes, because each is small now and each would be copied into every native client:
- **CCb-1:** the desktop agent reports protection `on` from policy. With the default `on`, parents read "Protected"
  on computers that nothing protects. Report `unsupported` until a platform guard holds it, and cap it on the
  server.
- **CCb-2:** trusted time stops while the computer is off, so after an offline boot asks are wrongly dropped as
  "from yesterday" and usage lands on yesterday. Use one bounded `day_now()` for day bucketing.
- **CCb-3:** remove the resend that parses zod's error text; send `minor: 1` with the minor-1 fields.

Before their stories start:
- Batch 2b needs CCb-4 (one expiry path that emits outcomes) and CCb-5 (the `removal` request's own checks).
- E2 needs:
  - CCb-6, the contract for other devices' minutes, decided in OK-139;
  - CCb-8, key rotation rather than migration at OK-220;
  - CCb-16, ask over service IPC.
- The beta needs CCb-11 (metrics and the 401-storm alarm) and CCb-13 (a revision epoch for restores).

---

## Resolution (2026-11-03)

The three "fix now" items are fixed test-first (red, then green; details in `04-implementation-notes.md`, "Batch 2 counsel fixes"). The next-story and consider items are recorded as short notes on their stories in `03-stories.md` v1.2.7.

| Item | Status | Where, and the proving tests |
|---|---|---|
| CCb-1 | **Fixed** | Agent: `PlatformGuard` / `NoGuard` (`removal_guard.rs`); `protection_report` sends `unsupported` (`platform_guard_missing`) with no platform guard, whatever the policy, and `off` (`guard_error`) on a guard error, never `on`; enforcement still fails closed (`protection()`); the status shows the reported value and `protection_policy`. Server: `FAMILY_PROTECTION_MIN_VERSIONS` (unset = none yet): an `on` from a desktop agent below it is stored `unsupported` (`agent_version`), and D4 compares the stored value. Web: "Not supported on this computer yet" and a "Not supported yet" status instead of the checked "On" (EN, FR). Tests: `ccb1_protection_on_signed_and_no_platform_guard_reports_unsupported`, `ccb1_a_platform_guard_that_holds_reports_the_policy`, `ccb1_a_guard_error_never_reports_on` (Rust); `apps/api/test/protection-min-version.test.ts` (6); `removal.test.ts` and `protection.test.tsx` CCb-1 cases (web); slice-1 exit step 4 and `e2e-agent.sh` now assert `unsupported` (policy `on`). |
| CCb-2 | **Fixed** | Agent: `day_time` / `FamilyAgent::day_now()`: trusted time once a document is verified since start, else `max(trusted, wall)` capped at trusted + 7 days; used only for the child's day (`child_local_date`: asks' `local_date` and D3, usage days, budget and bonus, the midnight re-fetch). Expiry, the lapse, `protection_until`, the latch, codes and the queue's ageing stay on trusted time. Tests: `ccb2_day_time_is_bounded`, `ccb2_an_offline_boot_the_next_morning_asks_and_counts_on_today`, `ccb2_a_wall_clock_set_ahead_or_back_after_an_offline_boot_is_bounded` (30 days ahead → trusted + 7 days; 3 h back → no change), `ccb2_online_the_wall_clock_set_a_day_ahead_starts_no_new_day`. Deviation from the brief's bare formula: the "verified since start → trusted" rule from this note's own suggestion is kept, so an online clock change can't start a new day (FR-56). Residual to OK-206. |
| CCb-3 | **Fixed** | Agent: the resend and `refuses_only_keys` are deleted; `DeviceRequestV1::declared()` sets `minor: 1` when `client_request_id` or `local_date` is present, `Validate` refuses a lower minor, and 400 `unsupported_minor` is a hard error (`AskOutcome::Failed("unsupported_minor")`, logged, never queued or resent). Contract: `DEVICE_REQUEST_V1_FIELD_MINORS`, `CONTRACT_FIELD_MINORS`, `requiredMinor()`, and a refinement on `deviceRequestV1` (strict per minor). Tests: `ccb3_a_refusal_naming_the_new_keys_is_the_answer_never_a_resend` (api.rs), `ccb3_a_minor_1_field_needs_minor_1`, `ccb3_unsupported_minor_is_a_hard_error_never_queued_never_resent`, `ccb3_every_ask_declares_the_minor_its_fields_need`, `ccb3_every_device_request_case_declares_the_minor_its_fields_need` (Rust fixtures); "CCb-3 every fixture case declares the minor its fields need" (3 tests, `contract-fixtures.test.ts`); two new invalid fixture cases at `minor`; API "CCb-3 a body declares the minor its fields need". D2 and D3 unchanged. |
| CCb-4 | Next story | OK-133 (with OK-134, OK-135, OK-139) |
| CCb-5 | Next story | OK-163b |
| CCb-6 | Next story | OK-139 (contract), then OK-204 |
| CCb-7 | Next story | OK-158, OK-140, OK-206 |
| CCb-8 | Next story | OK-207 (detection), OK-220 and OK-407 (rotation, `key_store`) |
| CCb-9 | Next story | OK-206 (with OK-407) |
| CCb-10 | Next story | OK-149 (the label); the shared-device mode to the auth epic |
| CCb-11 | Next story | OK-151 (with the E4 ops story) |
| CCb-12 | Next story | OK-153 |
| CCb-13 | Next story | OK-407 (with the E4 restore runbook) |
| CCb-14 | Next story | OK-147 (e2e data), OK-126b (the exit job, the CCb-3 order check) |
| CCb-15 | Next story | OK-134 (push), OK-135 (the screen) |
| CCb-16 | Next story | OK-202 (with OK-220) |
| CCb-17 | Consider | OK-135 |
| CCb-18 | Consider | OK-202 |
| CCb-19 | Consider | OK-139 |
