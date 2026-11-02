# 04 — Code Counsel (Phase 4, step 6): Batch 1

**Scope.** `git diff 2641ab6..HEAD` on `sdlc/parent-web` (OK-101a … OK-120 and the Batch 1 exit test), read against
`04-implementation-notes.md`, `03-stories.md` §10 and §10.5. This review covers edge cases the tests miss, design,
extensibility for Batch 2 and the native clients, and what will be expensive to change later.
Reviews 1 and 2 cover correctness and architecture alignment, so this review does not repeat them.

**Verdict.** Batch 1 is solid where it was asked to be: the four safety rules are each enforced twice, with a
database backstop, and well tested. The risks are at the **seams the tests don't cross**:
- the device contract (ordering, versioning, time, normalisation);
- inputs that change without a revision bump.

These seams are cheap to fix now, because no native client and no device file format has shipped. After that
they become very expensive.

Labels: **Fix now** means before Batch 2 builds on it (most items must land before OK-115b, OK-118, OK-157 or
OK-117 freeze a client). **Later** means a named story or milestone can absorb it.

---

## Fix now

### F1. A device can't refresh a document, and some content changes never reach it (the "same revision" problem, which is wider than the notes say)
**What happens.** `FamilyRulesStore::apply` (`agent/crates/rd-agent-core/src/family_rules.rs`) accepts an equal
revision only with byte-identical payloads. The server re-signs on every fetch (new `issued_at`).
1. The device can never extend `not_after` without a parent edit. A quiet family goes stale after 8 days.
2. **The cache is lost while the floor survives.** `current` is `None`, so `same` is false, so the
   re-fetched document at the floor revision gets `ReplayMismatch`. The device then has **no rules at all**
   until someone edits rules. The test "the floor survives a restart and a lost cache" checks the floor, not this
   recovery.
3. These inputs to the payload change **without** a `policy_revision` bump:
   - the tier: a child reaches `category_tier_from` with no write at all;
   - `updateChild` (birth year or month, region);
   - protected-list edits (global, per jurisdiction);
   - `category_map` version;
   - adults joining or leaving;
   - the child's timezone or locale;
   - `lifecycle`.

   Sync wakes only on `rules_changed` or `child_inbox`. Even when the device asks, (1) means it refuses the
   new bytes. A newly added crisis line or a teen switch can therefore sit unapplied on a device indefinitely.

**Recommendation.**
- Order documents by **`(revision, issued_at)`**, not by `revision` with an equal-bytes rule. Accept an equal
  revision when `issued_at` is strictly newer and the signature verifies. Replay of an older document stays
  refused.
- Persist the floor as the pair. `FileFloor` today writes a bare integer, so change the file format now,
  before any device writes one.
- Server: have the device re-fetch the family rules on a schedule: at least every 24 h, at the child's local
  midnight, and after any heartbeat that reports a `payload_digest` mismatch.
- Bump the revision (one helper, `bumpRevision(orgId, reason)`) on every family-scoped input:
  - child edit;
  - adult membership change;
  - lifecycle change;
  - grant or bonus (OK-123).
- Global inputs (protected list, category map) can't bump every family cheaply. Cover them with the scheduled
  re-fetch, and add `protected_list_version` to the payload so the heartbeat can report it.
- Add `child.category_tier_from` (date) next to `child.tier`, so an offline device switches at local
  midnight without waiting for a fetch.

**Why now.** The floor semantics and the floor file format ship inside the agent (OK-115b), and the payload
fields ship inside every native client (OK-157, OK-117). Changing them after release means migrating device
state and keeping two verifiers.

### F2. The tier boundary can move later, re-exposing a teen's detail through an existing route
**What happens.** The trigger `child_profiles_tier_from` (migration 036) recomputes `category_tier_from` on every
edit of `birth_year`, `birth_month` or `jurisdiction`. `PATCH` of a child (`updateChild`) can change all three
**today**. Two examples:
- Sam (born Nov 2013, `CA`, a teen since Nov 2026) moved to `CA-QC` (teen age 14): his boundary becomes Nov 2027.
- A parent "corrects" the birth year by +1.

Either way, the very next upload stores app, site and title detail for a teen, and the database guard agrees
because it reads the same column. The notes leave this to OK-142a. The hole exists now, and the API path is
reachable.

**Recommendation.**
- Make the trigger **monotonic once reached**: if `OLD.category_tier_from <= child's local today` and
  `NEW` > `OLD`, keep `OLD`. A downgrade then has to go through OK-142a's explicit pending-change path, which
  can override with a flag set only by that code.
- Add the test: edit the region of a child who is already a teen to `CA-QC`, so the child stays category tier
  and the guard still refuses.
- Bump the revision on child edits (F1).

**Why now.** This is the safety-critical "teen category-only" rule, the route is live, and the fix is one
trigger clause.

### F3. Domain and app identifiers are not normalised in one place; `blocked[].target` bypasses protected matching
**What happens.**
- `usageDayV1.blocked[].target` is `z.string().min(1).max(253)` with **no domain rule**.
- `https://kidshelpphone.ca/chat`, `kidshelpphone.ca:443` and `kidshelpphone.ca.` match neither
  `isProtectedDomain` (exact or `.suffix`) nor the trigger's `probe = p.domain OR LIKE '%.'||p.domain`.
- For a detail-tier child, the blocked attempt on a help line is therefore **stored**, and it is URL-shaped
  data that FR-6 says is never collected. (A teen's target is reduced to `*`, so teens are not exposed.)

Other mismatches:
- Apps: `isProtectedApp` is case-sensitive in the API, while the trigger lower-cases. The trigger catches the
  difference, but every such row counts as a "violation", which adds noise to the alerts.
- Sites: `REGISTRABLE_DOMAIN` accepts lower-case ASCII only. `KidsHelpPhone.ca`, a trailing dot or a U-label
  (`jeunessejécoute.ca`) fails the whole request with `validation_failed`; see F5.

**Recommendation.**
- One shared `normalizeDomain()` in `@openkin/contracts`, used by:
  - the contract (`z.preprocess`);
  - `protected` (list entries stored normalised);
  - the rules PUT;
  - the payload.

  It should trim, lower-case, strip one trailing dot, convert IDN with `domainToASCII` (A-labels / punycode)
  and refuse anything with a scheme, port, path, query, fragment or `@`.
- Validate `blocked[].target` **per kind**: a site target is a normalised registrable domain, and a URL-shaped
  one is `forbidden_field` like `sites[].domain`. An app target is an app id, with one `normalizeAppId()`
  (lower-case, trimmed, platform-qualified later: see L6).
- Give the trigger the same lower-cased A-label input.
- Tests to add:
  - an upper-case or trailing-dot protected domain is dropped;
  - a URL in `blocked.target` is refused;
  - a punycode IDN entry on the protected list matches its U-label input;
  - a confusable look-alike (`kidshe1pphone.ca`) is **not** treated as protected. That is correct, but write it
    down.

**Why now.** The normalisation rules are part of the wire contract that OK-118 exports as JSON Schema and that
every native client implements.

### F4. Out-of-order and concurrent uploads can overwrite newer data, or fail with 500
**What happens.** Ingestion is "delete this device's rows for the date, then insert" (snapshot replace). That is
idempotent for exact duplicates, but:
- **Out of order:** a retried 14:00 snapshot that arrives after the 16:00 one replaces the day with smaller
  values. Time-left is then wrong, and alerts (OK-133) can fire twice. `sent_at` is in the contract but unused.
- **Concurrent:** two in-flight uploads for the same device and date both DELETE, then the second INSERT hits
  the `screen_time_days` primary key. That INSERT is not under a savepoint, so the whole request is a 500. A
  primary-key clash in `writeRow` is not a trigger violation either, so it rethrows. The 1/min limiter that
  would make this rare is not built.

**Recommendation.**
- Add a required per-device monotonic **`seq`** (u64, persisted by the agent) to `usage.v1`. Store `seq` (and
  `sent_at`) on `screen_time_days`, and skip a day whose stored `seq` is ≥ the incoming one. Answer it as
  accepted and not stored (`stale_snapshot`), so the device drops it.
- Take `pg_advisory_xact_lock(hashtext(device_id))` at the start of `ingestUsage`.
- Tests: a reversed pair keeps the newer snapshot; two parallel posts give one 200 plus one 200 (or 409), never
  a 500.

**Why now.** Adding a **required** field to a strict contract later is a breaking change (a new major version).
No client exists yet, so today it is free.

### F5. Define poison input, error classes and batch limits in the contract, so a native client can't retry forever
**What happens.**
- One bad item fails the whole upload with 400:
  - a 201-character title;
  - an upper-case domain (F3);
  - a 1,441-minute total (a 25-hour fall-back day);
  - a protected domain written oddly.
- One video `started_at` more than 10 minutes in the future (a device clock ahead of the server) rejects the
  **whole day**, totals included.
- `bodyLimit` is 256 KiB API-wide, but the contract allows 9 days × (500 apps + 1,000 sites + 200 videos +
  500 blocked), which is well over 256 KiB. A legal batch therefore gets **413**.

A client that treats 4xx as retryable starves its queue, and one that treats it as fatal loses days.

**Recommendation (contract text plus small code changes).**
- **Retry classes in the contract:**
  - 5xx, 429 and 503: retry with backoff.
  - 403 `consent_required`: hold and retry after a heartbeat.
  - 400 `forbidden_field` or `validation_failed`, and 413: **drop that batch**, log locally (paths only), and
    count it in the heartbeat.
  - `rejected_days`: drop those days.
- **Item-level tolerance where privacy allows:**
  - A future `started_at` drops that video, not the day.
  - Titles: normalise to NFC, strip C0/C1 control and bidi override characters (U+202A–U+202E,
    U+2066–U+2069), and truncate to 200 **graphemes** on the server instead of refusing. The DB `length()`
    counts code points and zod counts UTF-16 units, so pick one unit and state it.
  - Clamp `total_minutes` and the category sums to 1,440 (the day's real length is 23, 24 or 25 h).
  - Keep `forbidden_field` (URL shapes, unknown keys) as a whole-request refusal. That is a privacy signal, not
    noise.
- **Size:** either a per-route `bodyLimit` for `/v1/device/usage` (about 1 MiB) or tighter maxima. Also say in
  the contract that a client sends at most N days per request and chunks by day.

**Why now.** Every native client hard-codes its retry policy (OK-157, OK-117, OK-125).

### F6. Settle contract versioning before OK-118 exports JSON Schema
**What happens.**
- The contract header says "within a major version changes are additive only, and clients ignore fields they
  don't know". That works for **server→device** payloads, and the Rust side already accepts
  `family-rules.v1.3` and ignores unknown fields.
- For **device→server** `usage.v1`, the server is deliberately strict (unknown keys are `forbidden_field`, which
  is a privacy feature) and `schema` is `z.literal('usage.v1')`. A client that adds an optional field in a
  minor version is refused by an older server, so client and server must ship in lockstep. Mobile store review
  makes that impossible.
- The naming is also inconsistent: Rust accepts `family-rules.v1.<minor>`, while the TS payload only ever emits
  and validates `family-rules.v1`.

**Recommendation.**
- One rule for every schema:
  - `schema` is `<name>.v<major>`, plus an integer **`minor`** field.
  - The server accepts `usage.v1` with `minor ≤ server_max`, applies strict unknown-key refusal relative to
    **that minor's** field set, and refuses a higher minor with a distinct `unsupported_minor` code that clients
    handle by downgrading.
  - The server advertises `accepts: {"usage.v1": <max minor>, "heartbeat.v1": …}` in `family-rules.v1`, so
    clients never send what the server can't take.
- For safety-relevant server→device fields, add **`requires`** (a list of capability names, or a minimum agent
  version). An older agent that can't honour a new safety field, for example a future `protected_categories`,
  reports `unsupported` in the heartbeat instead of silently ignoring it. "Ignore unknown fields" is the wrong
  default for a field that protects a child.
- Export the JSON Schema per minor version (OK-118), with a CI check that a minor version only adds optional
  fields.

**Why now.** This is the cheapest moment there will ever be: no client has shipped.

### F7. Define "the child's day" and "now" for devices (time zone, clock skew, tampering)
**What happens.**
- The server judges dates in the **profile** time zone (`users.timezone`, carried in `child.timezone`). Nothing
  says the agent must compute `local_date` in that zone rather than the OS zone.
- A child travelling (Toronto → Paris) produces dates "after local today", so whole days are rejected with only
  10 minutes of tolerance, and the device's budget day disagrees with the parent's Today.
- The verifier takes `now` from the caller. A child who sets the clock back can keep an expired document valid
  and get "a new day" of budget. Setting it forward makes a fresh document look stale.
- `rotate()` stamps `retired_at` with the device clock.

**Recommendation.** Before OK-115b, OK-157 and OK-117:
- The contract states that `local_date`, budget days, routines and `bonus.local_date` are computed in
  `child.timezone` from the signed document. Changing the OS time zone changes nothing.
- The agent keeps **trusted time**: `server_time` from the last verified document or usage response, plus
  elapsed **monotonic** time, never wall-clock alone. It is used for `not_after`, staleness, day rollover and
  budget resets. Disagreement with the wall clock beyond a threshold is reported in the heartbeat (`clock_skew_s`).
- The key-rotation message carries a server `retired_at`.
- Server: once F4's `seq` provides ordering, use `server_time − sent_at` to correct skew for `started_at`
  instead of rejecting.

**Why now.** Clock tampering is the first bypass children try. Retrofitting trusted time means changing the
agent's state model on every platform.

---

## Later

| # | Item | Rationale | When |
|---|---|---|---|
| L1 | **Bulk writes at ingestion.** One SAVEPOINT, INSERT and RELEASE per row (up to about 20k rows times 3 round trips in one transaction), the guard trigger re-reading `child_profiles` for every row, and `categoryMap` queried per day. Use multi-row `INSERT … SELECT unnest(…)` per table, and fall back to per-row savepoints only when a bulk insert raises a guard code. Hoist the category lookup across days. Snapshot-replace also re-writes the whole day every upload, so state an upload cadence of 5–15 min in the contract. | Performance only. Correctness is held by the pre-SQL filter and the trigger. | OK-153 (p95 at 10k families) |
| L2 | **The API clock vs the database clock and tzdata.** The trigger uses `now()` and Postgres tzdata; `tierAt` uses `deps.now()` and Node ICU. They disagree for seconds at the boundary (safe direction: the row is dropped, but `db_trigger_violations_total` fires on every teen's boundary) and possibly for an hour after a tz rule change. Validate IANA zones on write (`users.timezone` has no check; an invalid zone makes `Intl` throw, so ingestion returns 500). Pin tzdata in the image, and don't alert on trigger violations within ±5 min of a child's boundary. | Noise and robustness; safety holds. | OK-140 (child time zone input); ops alerts in E4 |
| L3 | **DST in routines.** `instantOf` iterates twice. A local time in the spring-forward gap (02:30) has no instant and can land an hour off; the fall-back overlap picks one occurrence arbitrarily. State in the contract: a gap shifts forward to the first valid instant, and an overlap takes the **first** occurrence. Add tests for Toronto in March and November, `Australia/Lord_Howe` (30-minute DST) and `Asia/Kolkata`. Native clients must implement the same rule. | Display today, but enforcement once agents implement routines. | Write the rule into the contract with F6; tests with OK-117 |
| L4 | **Two time zones in Today.** `TodayDTO.date` is the parent's local date, while each card uses the child's. A Vancouver parent at 22:00 sees a Toronto child already on tomorrow's budget. Add `local_date` per card (additive). `ageOn`/`assertMinor` use UTC months, not the child's zone, so the 18th-birthday edge is off by up to a day. | UX consistency; additive. | OK-121 (Today screen) |
| L5 | **Edge zones in tests.** Add the date window and tier at `Pacific/Kiritimati` (+14) and `Pacific/Pago_Pago` (−11) (the child's day two calendar days from UTC), and a child whose zone differs from the parent's and the server's. | Cheap tests of code that is believed correct. | Next test pass |
| L6 | **App identity across platforms.** `app_id` is free text: an Android package, an iOS bundle id, or a Windows/macOS executable or bundle. Protected-app matching and `category_map` need `platform:app_id` keys or a platform field, or `com.example` on one platform will collide with or miss another. | Expensive only once data accumulates; the category map already has `platform`. | OK-117 / OK-125, before mobile |
| L7 | **Video titles carry content the protected list doesn't see.** Protection is by domain or app, so a video from a crisis line's own channel, or titled with a help line's name, is stored when titles are on. Titles are off everywhere by default (LQ-2), so this is latent. When titles are turned on, add `channel_id` and a protected-channel list, and filter titles containing a protected entry's names (EN/FR) as well. | Latent until a jurisdiction turns titles on. | Before any `youtube_titles = true` |
| L8 | **The shared limiter and sync fan-out.** The one-concurrent-sync limit is per process and so is the LISTEN connection, so N tasks allow N syncs per device. With F1's scheduled re-fetch, add jitter (± 30 min) to avoid a thundering herd at local midnight across a time zone. | Known, documented. | The shared limiter story (heartbeat 2/min, usage 1/min) |
| L9 | **Re-enrolment double count.** Usage is summed across `device_id`, so on the day a device is re-enrolled the old and new ids both report. | Already flagged. | OK-110a (`replaced_by` max-fold) |
| L10 | **Family-wide revision.** `policy_revision` is per organization: one child's edit wakes and re-signs for every device of every child. Fine at family scale. If it ever hurts, use per-child revisions (the floor is per device, so the change stays internal). | Not worth it now. | Only if metrics show it |
| L11 | **Payload integrity on the server.** Sign over canonical JSON (sorted keys) and store `payload_digest` per issued document. That gives F1's heartbeat comparison something stable, makes the CI fixture diff-friendly, and supports audit. | Small; helps F1. | OK-156 |
| L12 | **Error code naming.** `validation_failed` vs `validation` (architecture §5.1). Decide before OK-118 publishes codes to clients. After that, an error code is a contract. | Already flagged; it becomes a contract with F6. | With F6 |

---

## Batch 2 hand-off notes (extensibility)

- **OK-115b / OK-156:** implement F1 (floor as `(revision, issued_at)`, recovery after a lost cache, scheduled
  re-fetch, `payload_digest` and `protected_list_version` in the heartbeat) and F7 (trusted time). Do it before
  the agent persists anything.
- **OK-118:** export JSON Schema only after F3–F6 change the contract. Add a CI check that a minor version is
  additive and optional-only.
- **OK-123:** use the single `bumpRevision` helper (F1) for grants and bonuses; never call `pg_notify`
  directly.
- **OK-142a:** owns the only override of F2's monotonic boundary.
- **OK-157, OK-117, OK-125 (native clients):** follow F5's retry classes, F7's time model, `child.timezone` for
  local dates, F3's normalisation, and F4's persisted `seq`.
- **OK-110a:** fold usage by `replaced_by` (L9). F4's `seq` restarts per device id, which is correct.
