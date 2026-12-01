//! The family sync loop (OK-115b; ADR-0008; architecture §6.3, §6.6, §16.1).
//!
//! A child's computer learns about a rule change from the long-poll
//! (`GET /v1/device/sync?revision=`), fetches the signed document
//! (`GET /v1/device/family-rules`), and feeds **every** envelope through the
//! [`RemovalGuard`] — verify (signature, device, floor, `not_after` on trusted time) → trusted
//! time → latch → protection state — before caching it. It also:
//!
//! * heartbeats every 60 s with `heartbeat.v1` (`applied_policy_revision`, `revision_floor`,
//!   `extension_state`, `account_type`, `clock_skew_s` clamped to ±365 days, `protection`), and
//!   only that shape: a 400 is logged and never switches the device to another (D4);
//! * re-fetches at least every 24 h (± 30 min jitter), at the child's local midnight (in
//!   `child.timezone`, on trusted time), and after a heartbeat or long-poll above the applied
//!   revision; a lost cache is recovered by fetching at start-up (AC5);
//! * keeps enforcing the cached document when the server can't be reached, until `not_after`,
//!   and keeps its rules after that as stale (AC1, arch §6.6);
//! * ticks the guard every 5 minutes so trusted time survives a reboot (CC-5);
//! * stops on 401 `device_revoked` with "Openkin is no longer connected on this computer.",
//!   keeping the rules and removal protection exactly as they are: a bare 401 never releases
//!   anything (AC3, arch §6.6).
//!
//! Every call goes through an [`ApiClient`] with the device signer (`x-ok-sig`, OK-157). Track
//! routes are never called (AC4). Time: `not_after`, staleness, protection and the queue's
//! ageing use trusted time (the last verified `issued_at` plus monotonic time); the child's
//! **day** uses [`day_time`], which after an offline boot may follow the wall clock, at most
//! 7 days past trusted time (CCb-2). The wall clock is otherwise only compared with trusted
//! time to report `clock_skew_s` (AC6). The server time of an unverified response corrects
//! only the signature time, never trusted time.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, NaiveDate, Utc};
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use serde::Serialize;

use crate::api::{
    AccountType, ApiClient, ApiError, DeviceSyncResponse, FamilyHeartbeat, HeartbeatResponse,
    HeartbeatTrigger, ProtectionReport,
};
use crate::clock::Clock;
use crate::family_requests::{AskOutcome, BudgetStatus, RequestDesk, RequestStore, RequestsStatus};
use crate::family_rules::{FamilyRules, FamilyRulesDocument, FamilyRulesStore, SignedEnvelope};
use crate::family_usage::{
    CategoryMap, Protected, Tier, UploadOutcome, UsageStatus, UsageUploader,
};
use crate::i18n::Lang;
use crate::platform::ForegroundAppInfo;
use crate::removal::{OffReason, ProtectionState};
use crate::removal_guard::{PlatformGuard, RemovalGuard};
use crate::signed_lists::{lists_turned_on, ListStore};

/// Wall clock and trusted time may disagree by this much before the heartbeat reports it.
pub const CLOCK_SKEW_REPORT_S: i64 = 300;
/// The reported `clock_skew_s` is clamped to ± this (365 days; D4).
pub const CLOCK_SKEW_CLAMP_S: i64 = 365 * 86_400;

/// Timers of the loop.
#[derive(Debug, Clone)]
pub struct FamilyAgentConfig {
    /// Between heartbeats (60 s).
    pub heartbeat_interval: Duration,
    /// The periodic re-fetch of the rules (24 h).
    pub refresh_interval: Duration,
    /// ± this around [`Self::refresh_interval`] (30 min).
    pub refresh_jitter: Duration,
    /// Between guard ticks, which persist trusted time (5 min).
    pub guard_tick_interval: Duration,
    /// The longest pause after failed long-polls (60 s).
    pub max_sync_backoff: Duration,
    /// The longest pause after failed fetches (30 min).
    pub max_fetch_backoff: Duration,
}

impl Default for FamilyAgentConfig {
    fn default() -> Self {
        Self {
            heartbeat_interval: Duration::from_secs(60),
            refresh_interval: Duration::from_secs(24 * 3600),
            refresh_jitter: Duration::from_secs(30 * 60),
            guard_tick_interval: Duration::from_secs(5 * 60),
            max_sync_backoff: Duration::from_secs(60),
            max_fetch_backoff: Duration::from_secs(30 * 60),
        }
    }
}

/// Where the last verified envelope is cached (the service's data directory), so the rules
/// apply offline after a restart. Re-verified when read.
pub trait EnvelopeCache: Send {
    /// The cached envelope, if any (an unreadable cache is `None`: the agent re-fetches).
    fn load(&self) -> Option<SignedEnvelope>;
    /// Replaces it.
    fn store(&mut self, env: &SignedEnvelope) -> Result<(), String>;
}

/// In-memory cache (tests); clones share it.
#[derive(Debug, Clone, Default)]
pub struct MemoryEnvelopeCache(pub Arc<Mutex<Option<SignedEnvelope>>>);

impl MemoryEnvelopeCache {
    /// The cached envelope.
    pub fn get(&self) -> Option<SignedEnvelope> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

impl EnvelopeCache for MemoryEnvelopeCache {
    fn load(&self) -> Option<SignedEnvelope> {
        self.get()
    }
    fn store(&mut self, env: &SignedEnvelope) -> Result<(), String> {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(env.clone());
        Ok(())
    }
}

/// The envelope in one JSON file, replaced atomically.
#[derive(Debug, Clone)]
pub struct FileEnvelopeCache {
    path: std::path::PathBuf,
}

impl FileEnvelopeCache {
    /// The cache at `path`.
    pub fn new(path: impl Into<std::path::PathBuf>) -> Self {
        Self { path: path.into() }
    }
}

impl EnvelopeCache for FileEnvelopeCache {
    fn load(&self) -> Option<SignedEnvelope> {
        let bytes = std::fs::read(&self.path).ok()?;
        serde_json::from_slice(&bytes).ok()
    }
    fn store(&mut self, env: &SignedEnvelope) -> Result<(), String> {
        let bytes = serde_json::to_vec(env).map_err(|e| e.to_string())?;
        crate::family_rules::write_atomic(&self.path, &bytes)
    }
}

/// Collaborators of a [`FamilyAgent`].
pub struct FamilyAgentDeps {
    /// Wall and monotonic clock.
    pub clock: Arc<dyn Clock>,
    /// The client, with the device credential and signer.
    pub api: ApiClient,
    /// The removal guard around the rules store.
    pub guard: RemovalGuard,
    /// The envelope cache.
    pub cache: Box<dyn EnvelopeCache>,
    /// The computer account type (heartbeat).
    pub account_type: AccountType,
    /// Seed for the refresh jitter.
    pub seed: u64,
    /// The `usage.v1` producer (OK-117); `None` sends no usage.
    pub usage: Option<UsageUploader>,
    /// The requests store (OK-125); `None`: the child can't ask from this loop.
    pub requests: Option<RequestStore>,
    /// What holds removal protection on this platform ([`crate::removal_guard::NoGuard`] until
    /// OK-220 and OK-221): the heartbeat reports `on` only when it holds (CCb-1).
    pub platform_guard: Box<dyn PlatformGuard>,
    /// Openkin's signed site lists held on this computer (OK-1001).
    pub lists: ListStore,
}

/// What the loop reports (`rd-agent status`, the tray in E2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FamilyStatus {
    /// The device is still connected (no 401 `device_revoked`).
    pub connected: bool,
    /// The last call reached the server.
    pub online: bool,
    /// The revision in force (0 before the first document).
    pub applied_policy_revision: i64,
    /// The stored floor.
    pub revision_floor: i64,
    /// Past `not_after` on trusted time (the last rules still apply).
    pub stale: bool,
    /// The document in force ends at.
    #[serde(with = "crate::ts::option")]
    pub not_after: Option<DateTime<Utc>>,
    /// Its lifecycle state.
    pub lifecycle: Option<String>,
    /// Removal protection as the heartbeat reports it (CCb-1): `on` only when a platform guard
    /// holds it; `off`; or `unsupported` (no platform guard on this build).
    pub protection: String,
    /// Why protection is off or unsupported.
    pub protection_reason: Option<String>,
    /// `on` or `off`: what the signed policy asks for on trusted time, which the agent
    /// enforces (it fails closed).
    pub protection_policy: String,
    /// Trusted now.
    #[serde(with = "crate::ts::option")]
    pub trusted_now: Option<DateTime<Utc>>,
    /// The child's local date on trusted time.
    pub child_local_date: Option<NaiveDate>,
    /// Wall minus trusted, when beyond 5 minutes.
    pub clock_skew_s: Option<i64>,
    /// The last heartbeat was accepted.
    pub last_heartbeat_ok: bool,
    /// When the rules were last verified and applied (wall clock).
    #[serde(with = "crate::ts::option")]
    pub last_rules_at: Option<DateTime<Utc>>,
    /// The last failure (a code, never a body).
    pub last_error: Option<String>,
    /// Shown to the child (in the child's language).
    pub message: Option<String>,
    /// The usage producer (OK-117), when it runs.
    pub usage: Option<UsageStatus>,
    /// The child's language (the signed document's), for a one-off `rd-agent ask`.
    pub lang: Lang,
    /// The signed `allow_requests` (FR-28), when a document applies.
    pub requests_allowed: Option<bool>,
    /// Today's time from the signed rules and bonus (OK-125).
    pub budget: Option<BudgetStatus>,
    /// Asking for more time and the answer (OK-125).
    pub requests: Option<RequestsStatus>,
    /// The version held of each signed site list (OK-1001).
    pub signed_lists: std::collections::BTreeMap<String, i64>,
    /// What the parents can see (OK-129), the last one fetched.
    pub transparency: Option<crate::api::Transparency>,
}

/// The loop's state; one thread drives it (the long-poll may run on another, see
/// [`FamilyAgent::sync_call`]).
pub struct FamilyAgent {
    cfg: FamilyAgentConfig,
    clock: Arc<dyn Clock>,
    api: ApiClient,
    guard: RemovalGuard,
    cache: Box<dyn EnvelopeCache>,
    account_type: AccountType,
    pub(crate) rng: StdRng,
    next_heartbeat: Duration,
    next_refresh: Duration,
    next_guard_tick: Duration,
    next_sync: Duration,
    sync_failures: u32,
    fetch_failures: u32,
    child_day: Option<NaiveDate>,
    /// A document was verified since this process started (CCb-2, [`day_time`]).
    verified_since_start: bool,
    /// The next heartbeat reports a state change (a newly applied revision).
    state_change: bool,
    disconnected: bool,
    online: bool,
    last_heartbeat_ok: bool,
    last_rules_at: Option<DateTime<Utc>>,
    last_error: Option<String>,
    usage: Option<UsageUploader>,
    category_map: CategoryMap,
    requests: Option<RequestDesk>,
    platform_guard: Box<dyn PlatformGuard>,
    lists: ListStore,
    /// The newest version of each list the server named (rules or heartbeat).
    list_targets: std::collections::BTreeMap<String, i64>,
    next_list_fetch: Duration,
    list_failures: u32,
    /// The last "What my parent can see" fetched (OK-129).
    transparency: Option<crate::api::Transparency>,
}

impl std::fmt::Debug for FamilyAgent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FamilyAgent")
            .field("guard", &self.guard)
            .field("disconnected", &self.disconnected)
            .finish_non_exhaustive()
    }
}

fn off_reason(r: OffReason) -> &'static str {
    match r {
        OffReason::Ended => "ended",
        OffReason::Released => "released",
        OffReason::ProtectionOff => "protection_off",
        OffReason::NotConfigured => "not_configured",
        OffReason::ProtectionUntil => "protection_until",
        OffReason::Lapse => "lapse",
        OffReason::RemovalAllowed => "removal_allowed",
    }
}

/// What the heartbeat says about removal protection (`protection {state, reason}`, RC14-3,
/// CC-2, CCb-1), from the guard's state (the signed policy on trusted time) and whether a
/// platform guard holds protection on this device:
///
/// * no platform guard: `unsupported` (`platform_guard_missing`), whatever the policy says.
///   Nothing on this computer could stop a removal, so the parent must never read "Protected";
/// * a guard-state error: `off` (`guard_error`), never `on` (enforcement still fails closed,
///   see [`FamilyAgent::protection`]);
/// * otherwise the policy: `on`, or `off` with its reason.
pub fn protection_report(
    state: Result<ProtectionState, String>,
    platform_holds: bool,
) -> ProtectionReport {
    let report = |state: &str, reason: Option<&str>| ProtectionReport {
        state: state.into(),
        reason: reason.map(Into::into),
    };
    if !platform_holds {
        return report(
            "unsupported",
            Some(crate::removal_guard::REASON_PLATFORM_GUARD_MISSING),
        );
    }
    match state {
        Ok(ProtectionState::On) => report("on", None),
        Ok(ProtectionState::Off(r)) => report("off", Some(off_reason(r))),
        Err(e) => {
            log::error!("removal guard: {e}; reported as off");
            report("off", Some(crate::removal_guard::REASON_GUARD_ERROR))
        }
    }
}

/// How far ahead of trusted time the wall clock may move the child's day (CCb-2): the FR-56
/// offline window.
pub const DAY_FROM_WALL_MAX_DAYS: i64 = 7;

/// The time the child's **day** is read on (code counsel Batch 2, CCb-2): the local date of
/// asks (D3), usage day buckets, today's budget and bonus, and the midnight re-fetch. Nothing
/// else: `not_after`, the lapse, `protection_until`, the latch, codes and the queue's ageing
/// stay on trusted time.
///
/// Trusted time stops while the computer is off, so after an offline boot it is still last
/// night. So:
/// * a document verified since this process started: trusted time (it is then current, and a
///   manual clock change can't start a new day, FR-56);
/// * otherwise `max(trusted, wall)`, at most trusted + 7 days. A clock set back never moves
///   the day; one set forward offline can start the next day early, by 7 days at most (the
///   residual OK-206 accepts or tightens; `clock_skew_s` reports it).
pub fn day_time(
    trusted: DateTime<Utc>,
    wall: DateTime<Utc>,
    verified_since_start: bool,
) -> DateTime<Utc> {
    if verified_since_start {
        return trusted;
    }
    wall.max(trusted)
        .min(trusted + chrono::TimeDelta::days(DAY_FROM_WALL_MAX_DAYS))
}

impl FamilyAgent {
    /// A loop around `deps.guard`. The cached envelope, if any, is restored (re-verified against
    /// the pinned keys and the floor) so the rules apply before the server answers; the first
    /// [`Self::run_due`] fetches the rules and heartbeats at once.
    pub fn new(cfg: FamilyAgentConfig, deps: FamilyAgentDeps) -> Self {
        let mut guard = deps.guard;
        if let Some(env) = deps.cache.load() {
            match guard.restore(&env) {
                Ok(()) => log::info!(
                    "restored family rules revision {}",
                    guard.rules().applied_policy_revision()
                ),
                Err(e) => log::warn!("cached family rules not restored: {e}"),
            }
        }
        let now = deps.clock.monotonic();
        let mut agent = Self {
            cfg,
            api: deps.api,
            guard,
            cache: deps.cache,
            account_type: deps.account_type,
            rng: StdRng::seed_from_u64(deps.seed),
            next_heartbeat: now,
            next_refresh: now,
            next_guard_tick: now,
            next_sync: now,
            sync_failures: 0,
            fetch_failures: 0,
            child_day: None,
            verified_since_start: false,
            state_change: false,
            disconnected: false,
            online: true,
            last_heartbeat_ok: false,
            last_rules_at: None,
            last_error: None,
            usage: deps.usage,
            category_map: CategoryMap::default(),
            requests: deps.requests.map(|s| RequestDesk::new(s, now)),
            platform_guard: deps.platform_guard,
            lists: deps.lists,
            list_targets: std::collections::BTreeMap::new(),
            next_list_fetch: now,
            list_failures: 0,
            transparency: None,
            clock: deps.clock,
        };
        agent.child_day = agent.child_local_date();
        if let Some(doc) = agent.current_document() {
            let targets = doc.signed_lists.clone();
            agent.want_lists(&targets);
        }
        agent
    }

    // ----- what the rest of the agent reads -------------------------------------------------

    /// The revision in force (the next heartbeat's `applied_policy_revision`).
    pub fn applied_revision(&self) -> i64 {
        self.rules().applied_policy_revision()
    }

    /// The rules to enforce: the newest verified document's, kept when offline and when stale.
    pub fn rules_in_force(&self) -> Option<&FamilyRules> {
        self.rules().rules_in_force()
    }

    /// The document in force.
    pub fn current_document(&self) -> Option<&FamilyRulesDocument> {
        self.rules().current()
    }

    /// Past `not_after` on trusted time (or no document yet).
    pub fn is_stale(&self) -> bool {
        self.rules().is_stale(self.trusted_now())
    }

    /// Removal protection to **enforce** now (the release table on trusted time). It fails
    /// closed; what the device *reports* is [`Self::reported_protection`], which never says
    /// `on` for an error or without a platform guard (CCb-1).
    pub fn protection(&mut self) -> ProtectionState {
        let mono = self.clock.monotonic();
        match self.guard.state(mono) {
            Ok(s) => s,
            Err(e) => {
                log::error!("removal guard: {e}");
                // Fail closed: an unreadable or unwritable state keeps protection as last seen.
                ProtectionState::On
            }
        }
    }

    /// Removal protection as the heartbeat reports it: see [`protection_report`] (CCb-1).
    pub fn reported_protection(&mut self) -> ProtectionReport {
        let mono = self.clock.monotonic();
        let state = self.guard.state(mono).map_err(|e| e.to_string());
        protection_report(state, self.platform_guard.holds())
    }

    /// The time the child's day is read on: see [`day_time`] (CCb-2); `None` before a
    /// document. For day bucketing only.
    pub fn day_now(&self) -> Option<DateTime<Utc>> {
        self.guard.anchored().then(|| {
            day_time(
                self.trusted_now(),
                self.clock.wall(),
                self.verified_since_start,
            )
        })
    }

    /// The child's local date (in `child.timezone`) on [`Self::day_now`]; `None` before a
    /// document. Asks (D3), usage days, today's budget and bonus, and the midnight re-fetch
    /// read it.
    pub fn child_local_date(&self) -> Option<NaiveDate> {
        if !self.guard.anchored() {
            return None;
        }
        let tz: chrono_tz::Tz = self
            .current_document()?
            .child
            .as_ref()?
            .timezone
            .parse()
            .ok()?;
        Some(self.day_now()?.with_timezone(&tz).date_naive())
    }

    /// Wall clock minus trusted time in seconds, when they disagree by more than 5 minutes.
    pub fn clock_skew_s(&self) -> Option<i64> {
        if !self.guard.anchored() {
            return None;
        }
        let skew = (self.clock.wall() - self.trusted_now()).num_seconds();
        (skew.abs() > CLOCK_SKEW_REPORT_S).then_some(skew)
    }

    /// The loop stopped: the server answered 401 `device_revoked`.
    pub fn is_stopped(&self) -> bool {
        self.disconnected
    }

    /// The child's language (the signed document's), else English.
    pub fn lang(&self) -> Lang {
        self.current_document()
            .and_then(|d| d.child.as_ref())
            .map_or(Lang::En, |c| Lang::from_tag(&c.language))
    }

    /// What the loop reports.
    pub fn status(&mut self) -> FamilyStatus {
        let policy = match self.protection() {
            ProtectionState::On => "on",
            ProtectionState::Off(_) => "off",
        };
        let reported = self.reported_protection();
        let doc = self.current_document();
        FamilyStatus {
            connected: !self.disconnected,
            online: self.online,
            applied_policy_revision: self.applied_revision(),
            revision_floor: self.rules().revision_floor(),
            stale: self.is_stale(),
            not_after: doc.map(|d| d.not_after),
            lifecycle: doc.map(|d| d.lifecycle.state.clone()),
            protection: reported.state,
            protection_reason: reported.reason,
            protection_policy: policy.to_owned(),
            trusted_now: self.guard.anchored().then(|| self.trusted_now()),
            child_local_date: self.child_local_date(),
            clock_skew_s: self.clock_skew_s(),
            last_heartbeat_ok: self.last_heartbeat_ok,
            last_rules_at: self.last_rules_at,
            last_error: self.last_error.clone(),
            message: self
                .disconnected
                .then(|| self.lang().messages().family_disconnected.to_owned()),
            usage: self.usage.as_ref().map(UsageUploader::status),
            lang: self.lang(),
            requests_allowed: self.rules_in_force().map(|r| r.allow_requests),
            budget: self.budget(),
            requests: self.requests.as_ref().map(|d| d.status(self.lang())),
            signed_lists: self.lists.versions(),
            transparency: self.transparency.clone(),
        }
    }

    // ----- signed site lists (OK-1001) -----------------------------------------------------

    /// The list that blocks `domain` now (one the parent turned on), or `None`. Help lines
    /// (`protected_domains`) are never blocked (ADR-0012), whatever a held list says.
    pub fn site_blocked_by(&self, domain: &str) -> Option<&str> {
        let doc = self.current_document()?;
        let on = lists_turned_on(&self.rules_in_force()?.web);
        self.lists.blocked_by(domain, &on, &doc.protected_domains)
    }

    /// The lists held.
    pub fn lists(&self) -> &ListStore {
        &self.lists
    }

    /// Notes the versions the server named; a newer one is fetched at the next [`Self::run_due`].
    fn want_lists(&mut self, named: &std::collections::BTreeMap<String, i64>) {
        for (name, &v) in named {
            let t = self.list_targets.entry(name.clone()).or_insert(v);
            *t = (*t).max(v);
        }
    }

    /// Fetches the lists the server has a newer version of; a failure backs off (30 s doubling,
    /// at most [`FamilyAgentConfig::max_fetch_backoff`]) and the list held stays in force.
    fn lists_due(&mut self) {
        let now = self.clock.monotonic();
        if now < self.next_list_fetch {
            return;
        }
        let due = self.lists.due(&self.list_targets);
        let mut failed = false;
        for (name, held) in due {
            match self.api.signed_list(name, held) {
                // The server's head is what it just showed: a target above it (rules naming a
                // version the server no longer has, after a restore) is lowered, so the list
                // isn't asked for again on every pass. A later heartbeat raises it again.
                Ok(None) => {
                    if let Some(h) = held {
                        self.list_targets.insert(name.to_owned(), h);
                    }
                }
                Ok(Some(env)) => {
                    let keys = self.guard.rules().key_set().clone();
                    match self.lists.apply(&keys, name, &env) {
                        Ok(v) => {
                            log::info!("holding list {name} version {v}");
                            self.list_targets.insert(name.to_owned(), v);
                        }
                        Err(e) => {
                            log::warn!("list {name} refused: {e}");
                            self.last_error = Some(format!("list_refused: {e}"));
                            failed = true;
                        }
                    }
                }
                Err(ApiError::DeviceRevoked) => return self.on_revoked(),
                Err(e) => {
                    self.note_error(&e);
                    failed = true;
                }
            }
        }
        if failed {
            self.list_failures = self.list_failures.saturating_add(1);
            let wait = Duration::from_secs(30u64 << self.list_failures.min(6))
                .min(self.cfg.max_fetch_backoff);
            self.next_list_fetch = self.clock.monotonic() + wait;
        } else {
            self.list_failures = 0;
        }
    }

    // ----- requests (OK-125) ----------------------------------------------------------------

    /// Asks the parents now (more time, or a site): see [`crate::family_requests::ask`].
    pub fn ask(&mut self, mut req: crate::api::DeviceRequestV1) -> AskOutcome {
        if self.disconnected {
            return AskOutcome::Revoked;
        }
        // D3: more time is asked for the child's today (trusted time, `child.timezone`).
        if req.kind == crate::api::DeviceRequestKind::MoreTime && req.local_date.is_none() {
            req.local_date = self
                .child_local_date()
                .map(|d| d.format("%Y-%m-%d").to_string());
        }
        let allowed = self.rules_in_force().map(|r| r.allow_requests);
        let now = self.queue_now();
        let Some(desk) = self.requests.as_mut() else {
            return AskOutcome::Failed("no_store".into());
        };
        let out = desk.ask(&self.api, &req, allowed, now);
        match out {
            AskOutcome::Revoked => self.on_revoked(),
            AskOutcome::Queued => {}
            _ => self.set_online(true),
        }
        out
    }

    /// The time the request queue ages on (CR1b-10): trusted time, or the wall clock before the
    /// first verified document.
    fn queue_now(&self) -> DateTime<Utc> {
        if self.guard.anchored() {
            self.trusted_now()
        } else {
            self.clock.wall()
        }
    }

    /// Today's time from the signed rules and bonus only (FR-22, FR-36): `None` before a
    /// document. A parent's yes in the request list adds nothing until the signed bonus comes.
    pub fn budget(&self) -> Option<BudgetStatus> {
        let rules = self.rules_in_force()?;
        let date = self.child_local_date()?;
        let used = self.usage.as_ref().and_then(|u| u.used_minutes(date));
        Some(crate::family_requests::budget_for(
            rules,
            self.current_document(),
            date,
            used,
        ))
    }

    /// Sends queued requests and reads the answers when due.
    fn requests_due(&mut self) {
        let mono = self.clock.monotonic();
        let now = self.queue_now();
        let today = self.child_local_date();
        let Some(desk) = self.requests.as_mut() else {
            return;
        };
        let report = desk.run_due(&self.api, mono, now, today);
        if report.revoked {
            self.on_revoked();
        } else if let Some(reached) = report.reached {
            self.set_online(reached);
        }
    }

    // ----- usage (OK-117) -------------------------------------------------------------------

    /// One foreground sample (about once a second): the app in front, and for the detail tier
    /// the active tab's domain (see [`Self::wants_domains`]).
    pub fn record_foreground(&mut self, app: Option<&ForegroundAppInfo>, domain: Option<String>) {
        if self.disconnected || self.usage.is_none() {
            return;
        }
        let mono = self.clock.monotonic();
        let ctx = self.usage_context();
        let date = ctx.as_ref().and(self.child_local_date());
        let (tier, protected) = ctx.unwrap_or((Tier::Category, Protected::default()));
        // A teen's domain is never even kept in memory (FR-5).
        let domain = domain.filter(|_| tier == Tier::Detail);
        if let Some(u) = self.usage.as_mut() {
            u.record(mono, date, app, domain.as_deref(), &protected);
        }
    }

    /// Whether to ask the browser extension for domains: the detail tier only (a teen's are
    /// never collected, FR-5).
    pub fn wants_domains(&self) -> bool {
        self.usage.is_some()
            && self
                .usage_context()
                .is_some_and(|(tier, _)| tier == Tier::Detail)
    }

    /// Before the process stops: what was counted goes to the store and, unless held for
    /// consent, one last time to the server (what isn't acknowledged goes on the next start).
    pub fn stop(&mut self) {
        let mono = self.clock.monotonic();
        if let Some(u) = self.usage.as_mut() {
            u.flush(mono);
            u.reconnected(mono);
        }
        self.upload_usage();
    }

    /// The tier and the protected resources of the document in force, when it lets the device
    /// report usage: an `active` lifecycle with a child (a lifecycle-only document — ended,
    /// released, paused — carries none).
    fn usage_context(&self) -> Option<(Tier, Protected)> {
        let doc = self.current_document()?;
        if doc.lifecycle.state != "active" {
            return None;
        }
        let child = doc.child.as_ref()?;
        Some((
            Tier::from_signed(&child.tier),
            Protected {
                domains: doc.protected_domains.clone(),
                apps: doc.protected_apps.clone(),
            },
        ))
    }

    /// Sends the pending days when due (every 5 minutes, after a backoff, on reconnect).
    fn usage_due(&mut self) {
        let mono = self.clock.monotonic();
        if self.usage.as_ref().is_some_and(|u| u.due(mono)) {
            self.upload_usage();
        }
    }

    fn upload_usage(&mut self) {
        if self.disconnected {
            return;
        }
        let (Some((tier, _)), Some(today)) = (self.usage_context(), self.child_local_date()) else {
            return;
        };
        let mono = self.clock.monotonic();
        let sent_at = self.trusted_now();
        let Some(u) = self.usage.as_mut() else {
            return;
        };
        if !u.due(mono) {
            return;
        }
        let outcome = u.upload(&self.api, mono, today, tier, &self.category_map, sent_at);
        let offline = u.status().last_error.as_deref() == Some("offline");
        match outcome {
            UploadOutcome::Revoked => self.on_revoked(),
            UploadOutcome::Retry if offline => self.set_online(false),
            UploadOutcome::Retry | UploadOutcome::Nothing => {}
            _ => self.set_online(true),
        }
    }

    // ----- the loop -------------------------------------------------------------------------

    /// The timed work that is due: the guard tick, the heartbeat, a re-fetch (periodic, at the
    /// child's midnight, or after a heartbeat above the applied revision). Short calls only.
    pub fn run_due(&mut self) {
        if self.disconnected {
            return;
        }
        let now = self.clock.monotonic();
        if now >= self.next_guard_tick {
            self.next_guard_tick = now + self.cfg.guard_tick_interval;
            if let Err(e) = self.guard.tick(now) {
                log::error!("removal guard tick: {e}");
            }
        }
        let today = self.child_local_date();
        if today.is_some() && self.child_day.is_some() && today != self.child_day {
            log::info!("the child's day changed; fetching the rules");
            self.next_refresh = now;
        }
        if today.is_some() {
            self.child_day = today;
        }
        if now >= self.next_refresh {
            self.refresh_now();
        }
        let now = self.clock.monotonic();
        if !self.disconnected && now >= self.next_heartbeat {
            self.next_heartbeat = now + self.cfg.heartbeat_interval;
            self.heartbeat();
        }
        if !self.disconnected {
            self.usage_due();
        }
        if !self.disconnected {
            self.requests_due();
        }
        if !self.disconnected {
            self.lists_due();
        }
    }

    /// A long-poll to run now (possibly on another thread): a client and the revision to ask
    /// from; `None` while stopped or backing off.
    pub fn sync_call(&self) -> Option<(ApiClient, i64)> {
        (!self.disconnected && self.clock.monotonic() >= self.next_sync)
            .then(|| (self.api.clone(), self.applied_revision()))
    }

    /// The long-poll's answer: a newer revision is fetched and applied at once.
    pub fn on_sync(&mut self, r: Result<Option<DeviceSyncResponse>, ApiError>) {
        let now = self.clock.monotonic();
        match r {
            Ok(answer) => {
                self.set_online(true);
                self.sync_failures = 0;
                self.next_sync = now;
                if let Some(a) = answer {
                    if a.inbox {
                        log::debug!("the child's inbox has news");
                        if let Some(d) = self.requests.as_mut() {
                            d.wake();
                        }
                    }
                    if a.policy_revision > self.applied_revision() {
                        log::info!("rules changed to revision {}; fetching", a.policy_revision);
                        self.refresh_now();
                    }
                }
            }
            Err(ApiError::DeviceRevoked) => self.on_revoked(),
            Err(e) => {
                self.note_error(&e);
                self.sync_failures = self.sync_failures.saturating_add(1);
                let base = Duration::from_secs(1 << self.sync_failures.min(6));
                let wait = if matches!(e, ApiError::Http { status: 429, .. }) {
                    self.cfg.max_sync_backoff
                } else {
                    base.min(self.cfg.max_sync_backoff)
                };
                self.next_sync = now + wait;
                log::debug!("sync failed ({e}); retrying in {wait:?}");
            }
        }
    }

    /// One long-poll on this thread (tests, and a loop without a worker thread).
    pub fn sync_once(&mut self) {
        if let Some((api, revision)) = self.sync_call() {
            let r = api.device_sync(revision);
            self.on_sync(r);
        }
    }

    /// Fetches, verifies (through the guard) and caches the rules now.
    pub fn refresh_now(&mut self) {
        if self.disconnected {
            return;
        }
        let env = match self.api.family_rules() {
            Ok(env) => env,
            Err(ApiError::DeviceRevoked) => return self.on_revoked(),
            Err(e) => {
                self.note_error(&e);
                return self.retry_fetch();
            }
        };
        self.set_online(true);
        let mono = self.clock.monotonic();
        let before = self.applied_revision();
        match self.guard.on_envelope(&env, mono) {
            Ok(state) => {
                // Trusted time is current again: the child's day follows it (CCb-2).
                self.verified_since_start = true;
                // A state change is reported at once, not at the next 60 s tick (arch §5.3),
                // as `trigger: 'state_change'`: the server counts it in its own bucket, not
                // against the 2-a-minute interval limit (OK-156 AC3).
                if self.applied_revision() != before {
                    self.next_heartbeat = mono;
                    self.state_change = true;
                    // An answer bumps the revision with the bonus (OK-123): read it too, in
                    // case its inbox wake was missed.
                    if let Some(d) = self.requests.as_mut() {
                        d.wake();
                    }
                }
                self.fetch_failures = 0;
                self.last_error = None;
                self.last_rules_at = Some(self.clock.wall());
                if let Err(e) = self.cache.store(&env) {
                    log::warn!("could not cache the family rules: {e}");
                }
                if let Some(doc) = self.current_document() {
                    log::info!(
                        "applied family rules revision {} (protection {state:?})",
                        doc.revision
                    );
                    let targets = doc.signed_lists.clone();
                    self.want_lists(&targets);
                }
                // The child's home screen (OK-129); a failure keeps the last one.
                match self.api.transparency() {
                    Ok(t) => self.transparency = Some(t),
                    Err(e) => log::warn!("could not fetch what the parents can see: {e}"),
                }
                self.child_day = self.child_local_date();
                let jitter = self.cfg.refresh_jitter.as_secs() as i64;
                let offset = if jitter > 0 {
                    self.rng.gen_range(-jitter..=jitter)
                } else {
                    0
                };
                let base = self.cfg.refresh_interval.as_secs() as i64;
                self.next_refresh = mono + Duration::from_secs((base + offset).max(60) as u64);
            }
            Err(e) => {
                // Refused (rollback, bad signature, another device…): the last good one stays.
                log::warn!("family rules refused: {e}");
                self.last_error = Some(format!("rules_refused: {e}"));
                self.retry_fetch();
            }
        }
    }

    fn retry_fetch(&mut self) {
        self.fetch_failures = self.fetch_failures.saturating_add(1);
        let wait = Duration::from_secs(30u64 << self.fetch_failures.min(6))
            .min(self.cfg.max_fetch_backoff);
        self.next_refresh = self.clock.monotonic() + wait;
    }

    fn heartbeat_body(&mut self) -> FamilyHeartbeat {
        let protection = self.reported_protection();
        FamilyHeartbeat {
            schema: "heartbeat.v1".into(),
            minor: None,
            client_version: crate::AGENT_VERSION.into(),
            trigger: if self.state_change {
                HeartbeatTrigger::StateChange
            } else {
                HeartbeatTrigger::Interval
            },
            applied_policy_revision: Some(self.applied_revision()),
            revision_floor: Some(self.rules().revision_floor()),
            extension_state: Default::default(),
            account_type: Some(self.account_type),
            going_offline: false,
            resolver_errors: None,
            protection: Some(protection),
            // Clamped to ±365 days (D4, CR1b-3): a clock set decades away still sends a value
            // the contract takes (±1e9 s), so the heartbeat is never refused for it.
            clock_skew_s: self
                .clock_skew_s()
                .map(|s| s.clamp(-CLOCK_SKEW_CLAMP_S, CLOCK_SKEW_CLAMP_S) as f64),
            // CCc-1: this agent doesn't show the signed downgrade notice to the teen yet (E2,
            // OK-203), so it declares no capability and its heartbeats never start the 7 days.
            capabilities: Vec::new(),
        }
    }

    /// Sends `heartbeat.v1`, always: a family route takes no other shape, so a 400 is logged and
    /// the next heartbeat is `heartbeat.v1` again (D4; CR1b-3, CR2b-4). The `trigger` is what
    /// happened; the server decides the rate bucket.
    fn heartbeat(&mut self) {
        let body = self.heartbeat_body();
        // Reported (or tried): the next one is a regular interval heartbeat.
        self.state_change = false;
        match self.api.post_heartbeat(&body) {
            Ok(resp) => self.on_heartbeat(resp),
            Err(ApiError::DeviceRevoked) => self.on_revoked(),
            Err(e) => {
                if matches!(e, ApiError::Http { status: 400, .. }) {
                    log::warn!(
                        "the server refused a heartbeat.v1 ({e}); the next one is sent as usual"
                    );
                }
                self.last_heartbeat_ok = false;
                self.note_error(&e);
            }
        }
    }

    fn on_heartbeat(&mut self, resp: HeartbeatResponse) {
        self.set_online(true);
        self.last_heartbeat_ok = true;
        // A 200 ends a consent hold of the usage uploads (OK-117 AC5).
        let mono = self.clock.monotonic();
        if let Some(u) = self.usage.as_mut() {
            u.heartbeat_ok(mono);
        }
        if let (Some(server), Some(signer)) = (resp.server_time, self.api.signer()) {
            signer.observe_server_time(server, self.clock.wall());
        }
        if resp.credential_status == "revoked" {
            return self.on_revoked();
        }
        if let Some(named) = resp.signed_lists.as_ref() {
            self.want_lists(named);
        }
        if resp.policy_revision > self.applied_revision() {
            log::info!(
                "heartbeat names revision {} (applied {}); fetching",
                resp.policy_revision,
                self.applied_revision()
            );
            self.refresh_now();
        }
    }

    /// 401 `device_revoked`: the loop stops and says so. The cached rules keep applying and
    /// removal protection stays as it is (only a verified signed state releases it, §6.6).
    fn on_revoked(&mut self) {
        if !self.disconnected {
            log::warn!("{}", Lang::En.messages().family_disconnected);
        }
        self.disconnected = true;
        self.last_error = Some("device_revoked".into());
        // Usage uploads stop and the outbox is cleared (OK-117 AC5).
        if let Some(u) = self.usage.as_mut() {
            u.revoked();
        }
        if let Err(e) = self.guard.tick(self.clock.monotonic()) {
            log::error!("removal guard tick: {e}");
        }
    }

    fn note_error(&mut self, e: &ApiError) {
        if matches!(e, ApiError::Transport(_)) {
            self.set_online(false);
        }
        self.last_error = Some(e.code().map(str::to_owned).unwrap_or_else(|| match e {
            ApiError::Transport(_) => "offline".into(),
            ApiError::Http { status, .. } => format!("http_{status}"),
            _ => "error".into(),
        }));
    }

    fn set_online(&mut self, online: bool) {
        if online != self.online {
            log::info!("{}", if online { "back online" } else { "offline" });
            self.online = online;
            // On reconnect the queued usage goes at once (OK-117 AC1, AC4).
            if online {
                let mono = self.clock.monotonic();
                if let Some(u) = self.usage.as_mut() {
                    u.reconnected(mono);
                }
                if let Some(d) = self.requests.as_mut() {
                    d.reconnected(mono);
                }
            }
        }
    }

    fn rules(&self) -> &FamilyRulesStore {
        self.guard.rules()
    }

    fn trusted_now(&self) -> DateTime<Utc> {
        self.guard.trusted_now(self.clock.monotonic())
    }
}

#[cfg(test)]
mod tests;
