//! Removal protection on the device (OK-163a; PRD FR-7, FR-7b, FR-87; ADR-0016; arch §16.1).
//!
//! * [`protection_state`]: the release table. Protection lifts only on what a child can't
//!   forge: a verified `ended` or `released`, a signed `removal_protection: 'off'`, an open
//!   approval window for this device, the lapse (`not_after` + 7 days) or `protection_until`.
//!   A bare 401 or a network failure is not an input: it never releases.
//! * [`TrustedClock`]: the time those rows read (RC14-5): the highest verified `issued_at` plus
//!   the monotonic time elapsed since, persisted, never decreasing, and not advancing while the
//!   device is off. Moving the wall clock changes nothing.
//! * [`ProtectionLatch`]: row (d) is final (v1.2 review CR2v-1): once trusted time reaches the
//!   earliest `protection_until` ever verified, no later document protects the device again.
//! * [`RemovalCodeVerifier`]: the parent code (TOTP, RFC 6238, HMAC-SHA-256, 8 digits, 600-s
//!   step; the current step, and the neighbouring step during the 120 s at each edge, CC-4),
//!   accepted once (above the highest accepted counter), with a 5-try /
//!   15-minute lockout on trusted time. The step is that of `max(trusted, wall)` (CR1v-3,
//!   CR2v-2), so a device that slept still accepts the parent's current code.
//!
//! The shared vectors in `tests/fixtures/removal-*.v1.json` are also run by the TypeScript
//! reference (`packages/contracts`, `apps/api`).

use std::path::PathBuf;
use std::time::Duration;

use chrono::{DateTime, NaiveDate, TimeDelta, Utc};
use serde::{Deserialize, Serialize};

use crate::family_rules::{FamilyRulesDocument, Lifecycle};

/// How long one approval opens a removal window (`removal_allowed_until` ≤ `issued_at` + this).
pub const REMOVAL_WINDOW: TimeDelta = TimeDelta::minutes(10);
/// No server: protection lapses this long after the last verified document's `not_after`.
pub const LAPSE_GRACE: TimeDelta = TimeDelta::days(7);
/// The parent code's TOTP step, in seconds.
pub const CODE_STEP_SECONDS: i64 = 600;
/// Digits of a parent code.
pub const CODE_DIGITS: u32 = 8;
/// Wrong codes before entry locks.
pub const MAX_CODE_FAILURES: u32 = 5;
/// How long entry stays locked after [`MAX_CODE_FAILURES`] wrong codes.
pub const CODE_LOCKOUT: TimeDelta = TimeDelta::minutes(15);

/// Why protection is off.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OffReason {
    /// (a) A verified `lifecycle.state = 'ended'`.
    Ended,
    /// (b) A verified `lifecycle.state = 'released'` (misuse suspension only).
    Released,
    /// (e) A signed `removal_protection: 'off'` (the parent's toggle, or consent revoked).
    ProtectionOff,
    /// The document carries no `removal_protection` at all: nothing to hold.
    NotConfigured,
    /// (d) `protection_until` reached.
    ProtectionUntil,
    /// (c) No server for `not_after` + 7 days.
    Lapse,
    /// A parent approval's window for this device is open.
    RemovalAllowed,
}

/// Whether Openkin can be removed without a parent right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProtectionState {
    /// Protected: removal needs a parent approval or code.
    On,
    /// Not protected, and why.
    Off(OffReason),
}

/// The fields of a verified document the release table reads.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProtectionView {
    /// The signed lifecycle.
    pub lifecycle: Lifecycle,
    /// When the document was signed.
    #[serde(with = "crate::ts")]
    pub issued_at: DateTime<Utc>,
    /// Its validity end.
    #[serde(with = "crate::ts")]
    pub not_after: DateTime<Utc>,
    /// `on` or `off`; absent from documents of servers before OK-163.
    #[serde(default)]
    pub removal_protection: Option<String>,
    /// An open approval for this device.
    #[serde(default, with = "crate::ts::option")]
    pub removal_allowed_until: Option<DateTime<Utc>>,
    /// When that approval was given (CR1v-5).
    #[serde(default, with = "crate::ts::option")]
    pub removal_allowed_issued_at: Option<DateTime<Utc>>,
    /// The first day of the month of the 18th birthday.
    #[serde(default)]
    pub protection_until: Option<NaiveDate>,
}

impl From<&FamilyRulesDocument> for ProtectionView {
    fn from(d: &FamilyRulesDocument) -> Self {
        Self {
            lifecycle: d.lifecycle.clone(),
            issued_at: d.issued_at,
            not_after: d.not_after,
            removal_protection: d.removal_protection.clone(),
            removal_allowed_until: d.removal_allowed_until,
            removal_allowed_issued_at: d.removal_allowed_issued_at,
            protection_until: d.protection_until,
        }
    }
}

impl ProtectionView {
    /// The release table at `trusted_now` (from [`TrustedClock`], never the wall clock).
    pub fn state(&self, trusted_now: DateTime<Utc>) -> ProtectionState {
        use ProtectionState::Off;
        match self.lifecycle.state.as_str() {
            "ended" => return Off(OffReason::Ended),
            "released" => return Off(OffReason::Released),
            _ => {}
        }
        match self.removal_protection.as_deref() {
            None => return Off(OffReason::NotConfigured),
            Some("on") => {}
            Some(_) => return Off(OffReason::ProtectionOff),
        }
        if let Some(day) = self.protection_until {
            if trusted_now >= day.and_time(chrono::NaiveTime::MIN).and_utc() {
                return Off(OffReason::ProtectionUntil);
            }
        }
        if trusted_now >= self.not_after + LAPSE_GRACE {
            return Off(OffReason::Lapse);
        }
        if let Some(until) = self.removal_allowed_until {
            // A window longer than one approval's is never honoured: it is bounded by the
            // approval's own time (CR1v-5), which can't postdate the document.
            let approved = self.removal_allowed_issued_at.unwrap_or(self.issued_at);
            if approved <= self.issued_at
                && until <= approved + REMOVAL_WINDOW
                && trusted_now < until
            {
                return Off(OffReason::RemovalAllowed);
            }
        }
        ProtectionState::On
    }
}

/// The release table for the last verified document at `trusted_now`.
pub fn protection_state(doc: &FamilyRulesDocument, trusted_now: DateTime<Utc>) -> ProtectionState {
    ProtectionView::from(doc).state(trusted_now)
}

// ───────────── the 18th-birthday latch (CR2v-1) ─────────────

/// Row (d) is final on the device: once trusted time reaches `protection_until`, protection
/// stays off whatever a later document says, and the device keeps the earliest
/// `protection_until` it has ever verified. A parent who edits the birth date to a younger one
/// (or a later document for any other reason) can't protect an adult's device again (RK-20).
/// Persisted next to the trusted time ([`FileProtectionLatch`]).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProtectionLatch {
    /// Row (d) has been reached: never cleared.
    pub adult: bool,
    /// The earliest `protection_until` of any verified document.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub earliest_protection_until: Option<NaiveDate>,
}

impl ProtectionLatch {
    /// The release table for `view` at `trusted_now`, with the earliest `protection_until` seen
    /// and the latch applied; latches when row (d) is reached. Persist the latch afterwards.
    pub fn observe(
        &mut self,
        view: &ProtectionView,
        trusted_now: DateTime<Utc>,
    ) -> ProtectionState {
        if let Some(day) = view.protection_until {
            self.earliest_protection_until =
                Some(self.earliest_protection_until.map_or(day, |e| e.min(day)));
        }
        if let Some(day) = self.earliest_protection_until {
            if trusted_now >= day.and_time(chrono::NaiveTime::MIN).and_utc() {
                self.adult = true;
            }
        }
        let mut v = view.clone();
        v.protection_until = self.earliest_protection_until;
        match v.state(trusted_now) {
            ProtectionState::Off(r @ (OffReason::Ended | OffReason::Released)) => {
                ProtectionState::Off(r)
            }
            _ if self.adult => ProtectionState::Off(OffReason::ProtectionUntil),
            other => other,
        }
    }

    /// The two latches merged: latched if either is, the earlier date.
    fn merge(&self, other: &ProtectionLatch) -> ProtectionLatch {
        let earliest = match (
            self.earliest_protection_until,
            other.earliest_protection_until,
        ) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        ProtectionLatch {
            adult: self.adult || other.adult,
            earliest_protection_until: earliest,
        }
    }
}

/// A [`ProtectionLatch`] kept in one small JSON file in the service's data directory (replaced
/// atomically). It never goes back: a store is merged with what is stored.
#[derive(Debug, Clone)]
pub struct FileProtectionLatch {
    path: PathBuf,
}

impl FileProtectionLatch {
    /// The file at `path` (created on the first store).
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    /// The stored latch (the default when there is none yet); an unreadable file is an error.
    pub fn load(&self) -> Result<ProtectionLatch, String> {
        match std::fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|e| format!("unreadable protection latch: {e}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(ProtectionLatch::default()),
            Err(e) => Err(e.to_string()),
        }
    }

    /// Stores `l` merged with the stored latch: never unlatches, never moves the date later.
    pub fn store(&self, l: &ProtectionLatch) -> Result<(), String> {
        let merged = self.load()?.merge(l);
        let bytes = serde_json::to_vec(&merged).map_err(|e| e.to_string())?;
        crate::family_rules::write_atomic(&self.path, &bytes)
    }
}

// ───────────── trusted time ─────────────

/// What [`TrustedClock`] persists: the highest trusted time it has reached.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrustedTime {
    /// Never decreases.
    #[serde(with = "crate::ts")]
    pub high: DateTime<Utc>,
}

/// A reading of trusted time (code counsel v1.2 CC-5): what [`crate::family_rules::FamilyRulesStore::apply`]
/// checks a document's `not_after` against. It can only be read from a [`TrustedClock`], so a
/// caller can't pass the wall clock: a child who sets the date a year forward must not make
/// every fresh document look expired (and then lapse protection on uptime while online).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct TrustedNow(DateTime<Utc>);

impl TrustedNow {
    /// The time it reads.
    pub fn get(self) -> DateTime<Utc> {
        self.0
    }
}

/// Trusted time: the highest verified `issued_at`, plus the monotonic time elapsed since it was
/// seen. After a restart it resumes from the persisted high-water mark, so time spent powered
/// off does not count, and nothing the child does to the wall clock moves it.
#[derive(Debug, Clone)]
pub struct TrustedClock {
    anchor: DateTime<Utc>,
    anchor_mono: Duration,
}

impl TrustedClock {
    /// Resumes from a persisted state (or from a first verified `issued_at`) at monotonic `mono`.
    pub fn restore(state: TrustedTime, mono: Duration) -> Self {
        Self {
            anchor: state.high,
            anchor_mono: mono,
        }
    }

    /// A verified document's `issued_at` seen at monotonic `mono`: moves time forward only.
    pub fn observe_issued_at(&mut self, issued_at: DateTime<Utc>, mono: Duration) {
        if issued_at > self.now(mono) {
            self.anchor = issued_at;
            self.anchor_mono = mono;
        }
    }

    /// Trusted now at monotonic `mono`, as the reading a document is verified against.
    pub fn trusted_now(&self, mono: Duration) -> TrustedNow {
        TrustedNow(self.now(mono))
    }

    /// Trusted now at monotonic `mono`.
    pub fn now(&self, mono: Duration) -> DateTime<Utc> {
        let elapsed = mono.saturating_sub(self.anchor_mono);
        let elapsed = TimeDelta::from_std(elapsed).unwrap_or(TimeDelta::MAX);
        self.anchor
            .checked_add_signed(elapsed)
            .unwrap_or(self.anchor)
    }

    /// The state to persist at monotonic `mono`.
    pub fn state(&self, mono: Duration) -> TrustedTime {
        TrustedTime {
            high: self.now(mono),
        }
    }
}

/// A [`TrustedTime`] kept in one small JSON file in the service's data directory (replaced
/// atomically). It only ever moves forward: an older value is not written.
#[derive(Debug, Clone)]
pub struct FileTrustedTime {
    path: PathBuf,
}

impl FileTrustedTime {
    /// The file at `path` (created on the first store).
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    /// The stored time, `None` if there is none yet; an unreadable file is an error.
    pub fn load(&self) -> Result<Option<TrustedTime>, String> {
        match std::fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|e| format!("unreadable trusted time: {e}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    /// Stores `t` unless the stored time is later.
    pub fn store(&self, t: TrustedTime) -> Result<(), String> {
        if matches!(self.load(), Ok(Some(stored)) if stored.high >= t.high) {
            return Ok(());
        }
        let bytes = serde_json::to_vec(&t).map_err(|e| e.to_string())?;
        crate::family_rules::write_atomic(&self.path, &bytes)
    }
}

// ───────────── the parent code ─────────────

/// The TOTP step counter of `t` (600-s steps since the Unix epoch).
pub fn code_counter(t: DateTime<Utc>) -> u64 {
    u64::try_from(t.timestamp().div_euclid(CODE_STEP_SECONDS)).unwrap_or(0)
}

/// The edge of a step, in seconds (code counsel v1.2 CC-4).
pub const CODE_EDGE_SECONDS: i64 = 120;

/// The steps whose code the device accepts at `t` (code counsel v1.2 CC-4): the current step
/// N, plus N − 1 during the first 120 s of N (a code read out just before the change) and N + 1
/// during the last 120 s of N (the parent app shows the next code then). `t` is
/// `max(trusted, wall)`. The current step comes first. Shared vectors: `removal-code.v1.json`
/// `acceptance`; the TypeScript reference is `acceptedCodeCounters` (`packages/contracts`).
pub fn accepted_counters(t: DateTime<Utc>) -> Vec<u64> {
    let n = code_counter(t);
    let into = t.timestamp().rem_euclid(CODE_STEP_SECONDS);
    let mut out = vec![n];
    if into < CODE_EDGE_SECONDS && n > 0 {
        out.insert(0, n - 1);
    }
    if into >= CODE_STEP_SECONDS - CODE_EDGE_SECONDS {
        out.push(n + 1);
    }
    out
}

/// The 8-digit parent code of `counter` (RFC 4226 truncation over HMAC-SHA-256).
pub fn removal_code(secret: &[u8], counter: u64) -> String {
    let h = hmac_sha256(secret, &counter.to_be_bytes());
    let offset = usize::from(h[31] & 0x0f);
    let word = u32::from_be_bytes([h[offset], h[offset + 1], h[offset + 2], h[offset + 3]]);
    let code = (word & 0x7fff_ffff) % 10u32.pow(CODE_DIGITS);
    format!("{code:08}")
}

/// HMAC-SHA-256 (RFC 2104) over `sha2`.
fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    const BLOCK: usize = 64;
    let mut k = [0u8; BLOCK];
    if key.len() > BLOCK {
        k[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(k.map(|b| b ^ 0x36));
    inner.update(msg);
    let mut outer = Sha256::new();
    outer.update(k.map(|b| b ^ 0x5c));
    outer.update(inner.finalize());
    outer.finalize().into()
}

/// Constant-time comparison of two equal-length codes.
fn same_code(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

/// What the code entry persists (the service's data directory, with the trusted time).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CodeEntryState {
    /// The highest counter accepted: a code works once.
    pub last_counter: Option<u64>,
    /// Wrong codes since the last success or lock.
    pub failures: u32,
    /// Entry is locked until this trusted time.
    #[serde(
        default,
        with = "crate::ts::option",
        skip_serializing_if = "Option::is_none"
    )]
    pub locked_until: Option<DateTime<Utc>>,
}

/// Why a code was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodeError {
    /// Too many wrong codes: entry is locked until then (trusted time).
    Locked(DateTime<Utc>),
    /// Not the code of an accepted step (the current one, or its neighbour at a 120-s edge).
    Wrong,
    /// An accepted step's code, at or below the highest counter already accepted.
    Used,
}

/// Checks parent codes offline.
#[derive(Debug, Clone)]
pub struct RemovalCodeVerifier {
    secret: Vec<u8>,
    state: CodeEntryState,
}

impl RemovalCodeVerifier {
    /// A verifier for `secret` with its persisted state.
    pub fn new(secret: Vec<u8>, state: CodeEntryState) -> Self {
        Self { secret, state }
    }

    /// The state to persist after every call.
    pub fn state(&self) -> &CodeEntryState {
        &self.state
    }

    /// Checks `code`; on success returns its counter (for `removal-started`, with the code).
    ///
    /// The step is that of `max(trusted_now, wall_now)` (CR1v-3, CR2v-2): trusted time stands
    /// still while the device sleeps or is off, so after a night asleep it is hours behind the
    /// parent's code. The wall clock is right then; moving it forward gains a child nothing
    /// without the secret, and moving it back is floored by trusted time and by the last used
    /// step. The single use and the 5-try / 15-minute lockout stay on trusted time.
    pub fn verify(
        &mut self,
        code: &str,
        trusted_now: DateTime<Utc>,
        wall_now: DateTime<Utc>,
    ) -> Result<u64, CodeError> {
        if let Some(until) = self.state.locked_until {
            if trusted_now < until {
                return Err(CodeError::Locked(until));
            }
            self.state.locked_until = None;
            self.state.failures = 0;
        }
        // CC-4: the current step, and the neighbouring one at the 120-s edges. Every candidate
        // is compared (in constant time each), so timing says nothing about which matched.
        let well_formed =
            code.len() == CODE_DIGITS as usize && code.bytes().all(|b| b.is_ascii_digit());
        let matched = accepted_counters(trusted_now.max(wall_now))
            .into_iter()
            .fold(None, |hit, c| {
                let same = well_formed && same_code(code, &removal_code(&self.secret, c));
                if same {
                    Some(c)
                } else {
                    hit
                }
            });
        let refusal = if let Some(counter) = matched {
            if self.state.last_counter.is_some_and(|last| counter <= last) {
                CodeError::Used
            } else {
                self.state.last_counter = Some(counter);
                self.state.failures = 0;
                return Ok(counter);
            }
        } else {
            CodeError::Wrong
        };
        self.state.failures += 1;
        if self.state.failures >= MAX_CODE_FAILURES {
            let until = trusted_now + CODE_LOCKOUT;
            self.state.locked_until = Some(until);
            return Err(CodeError::Locked(until));
        }
        Err(refusal)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn at(s: &str) -> DateTime<Utc> {
        crate::ts::parse(s).unwrap()
    }

    fn view(state: &str) -> ProtectionView {
        ProtectionView {
            lifecycle: Lifecycle {
                state: state.into(),
                ends_at: None,
                reason: None,
            },
            issued_at: at("2026-11-02T12:00:00Z"),
            not_after: at("2026-11-10T12:00:00Z"),
            removal_protection: Some("on".into()),
            removal_allowed_until: None,
            removal_allowed_issued_at: None,
            protection_until: NaiveDate::from_ymd_opt(2032, 5, 1),
        }
    }

    // ── the release table ──
    #[test]
    fn verified_ended_and_released_turn_protection_off() {
        let now = at("2026-11-02T12:05:00Z");
        assert_eq!(view("active").state(now), ProtectionState::On);
        assert_eq!(
            view("ended").state(now),
            ProtectionState::Off(OffReason::Ended)
        );
        assert_eq!(
            view("released").state(now),
            ProtectionState::Off(OffReason::Released)
        );
    }

    #[test]
    fn paused_and_ending_never_release() {
        let now = at("2026-11-02T12:05:00Z");
        assert_eq!(view("paused").state(now), ProtectionState::On);
        assert_eq!(view("ending").state(now), ProtectionState::On);
    }

    #[test]
    fn the_lapse_and_protection_until_release_with_no_server() {
        let v = view("active");
        assert_eq!(v.state(at("2026-11-17T11:59:59Z")), ProtectionState::On);
        assert_eq!(
            v.state(at("2026-11-17T12:00:01Z")),
            ProtectionState::Off(OffReason::Lapse)
        );
        let mut late = view("active");
        late.issued_at = at("2032-04-30T12:00:00Z");
        late.not_after = at("2032-05-08T12:00:00Z");
        assert_eq!(late.state(at("2032-04-30T23:59:59Z")), ProtectionState::On);
        assert_eq!(
            late.state(at("2032-05-01T00:00:00Z")),
            ProtectionState::Off(OffReason::ProtectionUntil)
        );
    }

    #[test]
    fn an_approval_window_opens_ten_minutes_at_most() {
        let mut v = view("active");
        v.removal_allowed_until = Some(at("2026-11-02T12:10:00Z"));
        assert_eq!(
            v.state(at("2026-11-02T12:09:59Z")),
            ProtectionState::Off(OffReason::RemovalAllowed)
        );
        assert_eq!(v.state(at("2026-11-02T12:10:00Z")), ProtectionState::On);
        v.removal_allowed_until = Some(at("2026-11-02T14:00:00Z"));
        assert_eq!(v.state(at("2026-11-02T13:00:00Z")), ProtectionState::On);
    }

    #[test]
    fn a_signed_off_or_no_field_holds_nothing() {
        let mut v = view("active");
        v.removal_protection = Some("off".into());
        let now = at("2026-11-02T12:05:00Z");
        assert_eq!(v.state(now), ProtectionState::Off(OffReason::ProtectionOff));
        v.removal_protection = None;
        assert_eq!(v.state(now), ProtectionState::Off(OffReason::NotConfigured));
    }

    // ── trusted time (RC14-5) ──
    #[test]
    fn trusted_time_is_the_highest_issued_at_plus_monotonic_elapsed() {
        let t0 = at("2026-11-02T12:00:00Z");
        let mut c = TrustedClock::restore(TrustedTime { high: t0 }, Duration::from_secs(100));
        assert_eq!(c.now(Duration::from_secs(160)), t0 + TimeDelta::seconds(60));
        // An older document does not move time back.
        c.observe_issued_at(t0 - TimeDelta::days(3), Duration::from_secs(200));
        assert_eq!(
            c.now(Duration::from_secs(200)),
            t0 + TimeDelta::seconds(100)
        );
        // A newer one moves it forward.
        let t1 = at("2026-11-03T12:00:00Z");
        c.observe_issued_at(t1, Duration::from_secs(300));
        assert_eq!(c.now(Duration::from_secs(310)), t1 + TimeDelta::seconds(10));
    }

    #[test]
    fn trusted_time_never_decreases_and_stands_still_while_the_device_is_off() {
        let t0 = at("2026-11-02T12:00:00Z");
        let c = TrustedClock::restore(TrustedTime { high: t0 }, Duration::from_secs(5_000));
        let saved = c.state(Duration::from_secs(8_600)); // one hour on
        assert_eq!(saved.high, t0 + TimeDelta::hours(1));
        // Rebooted days later: uptime restarts at 10 s; nothing counts while it was off.
        let after = TrustedClock::restore(saved, Duration::from_secs(10));
        assert_eq!(after.now(Duration::from_secs(10)), t0 + TimeDelta::hours(1));
        // A monotonic reading below the anchor (should not happen) never goes back.
        assert_eq!(after.now(Duration::from_secs(1)), t0 + TimeDelta::hours(1));
    }

    #[test]
    fn a_wall_clock_moved_16_days_or_past_the_birthday_releases_nothing() {
        // RC14-5: the child sets the date forward; trusted time moved only by uptime.
        let doc_issued = at("2032-04-20T12:00:00Z");
        let mut v = view("active");
        v.issued_at = doc_issued;
        v.not_after = doc_issued + TimeDelta::days(8);
        let c = TrustedClock::restore(TrustedTime { high: doc_issued }, Duration::from_secs(0));
        let one_hour = Duration::from_secs(3_600);
        let wall = doc_issued + TimeDelta::days(16);
        assert!(wall > v.not_after + LAPSE_GRACE);
        assert_eq!(v.state(c.now(one_hour)), ProtectionState::On);
    }

    #[test]
    fn the_trusted_time_file_only_moves_forward() {
        let dir = tempfile::tempdir().unwrap();
        let f = FileTrustedTime::new(dir.path().join("trusted-time.json"));
        assert_eq!(f.load().unwrap(), None);
        let t0 = at("2026-11-02T12:00:00Z");
        f.store(TrustedTime { high: t0 }).unwrap();
        f.store(TrustedTime {
            high: t0 - TimeDelta::days(1),
        })
        .unwrap();
        assert_eq!(f.load().unwrap(), Some(TrustedTime { high: t0 }));
        std::fs::write(dir.path().join("trusted-time.json"), b"{").unwrap();
        assert!(f.load().is_err());
    }

    // ── the parent code ──
    const SECRET: [u8; 32] = [
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
        25, 26, 27, 28, 29, 30, 31,
    ];

    #[test]
    fn the_code_is_8_digits_of_the_600_second_step() {
        let t = Utc
            .with_ymd_and_hms(2026, 11, 2, 12, 0, 0)
            .single()
            .unwrap();
        assert_eq!(code_counter(t), 2_989_368);
        assert_eq!(code_counter(t + TimeDelta::seconds(599)), 2_989_368);
        assert_eq!(code_counter(t + TimeDelta::seconds(600)), 2_989_369);
        assert_eq!(removal_code(&SECRET, 2_989_368), "30147633");
    }

    #[test]
    fn mid_step_only_the_current_step_is_accepted_and_only_once() {
        let now = at("2026-11-02T12:05:00Z");
        let mut v = RemovalCodeVerifier::new(SECRET.to_vec(), CodeEntryState::default());
        // Mid-step (CC-4: away from the 120-s edges) the previous and the next codes are refused.
        assert_eq!(v.verify("06324818", now, now), Err(CodeError::Wrong));
        assert_eq!(
            v.verify(&removal_code(&SECRET, 2_989_367), now, now),
            Err(CodeError::Wrong)
        );
        assert_eq!(v.verify("30147633", now, now), Ok(2_989_368));
        assert_eq!(v.state().last_counter, Some(2_989_368));
        assert_eq!(v.state().failures, 0);
        assert_eq!(v.verify("30147633", now, now), Err(CodeError::Used));
        // The next step's code works in the next step.
        assert_eq!(
            v.verify(
                "06324818",
                at("2026-11-02T12:10:00Z"),
                at("2026-11-02T12:10:00Z")
            ),
            Ok(2_989_369)
        );
    }

    #[test]
    fn five_wrong_codes_lock_entry_for_15_minutes_of_trusted_time() {
        let now = at("2026-11-02T12:01:00Z");
        let mut v = RemovalCodeVerifier::new(SECRET.to_vec(), CodeEntryState::default());
        for _ in 0..4 {
            assert_eq!(v.verify("00000000", now, now), Err(CodeError::Wrong));
        }
        let until = now + CODE_LOCKOUT;
        assert_eq!(
            v.verify("00000000", now, now),
            Err(CodeError::Locked(until))
        );
        // Even the right code is refused while locked; the lock survives a restart.
        let restored = v.state().clone();
        let mut v = RemovalCodeVerifier::new(SECRET.to_vec(), restored);
        assert_eq!(
            v.verify(
                "30147633",
                now + TimeDelta::minutes(5),
                now + TimeDelta::minutes(5)
            ),
            Err(CodeError::Locked(until))
        );
        // After the lock (trusted time), the current step's code works.
        let later = until + TimeDelta::seconds(1);
        let code = removal_code(&SECRET, code_counter(later));
        assert_eq!(v.verify(&code, later, later), Ok(code_counter(later)));
        assert_eq!(v.state().failures, 0);
        assert_eq!(v.state().locked_until, None);
    }

    #[test]
    fn a_malformed_code_is_a_wrong_code() {
        let now = at("2026-11-02T12:01:00Z");
        for bad in ["", "3014763", "301476330", "3014763a", " 30147633"] {
            let mut v = RemovalCodeVerifier::new(SECRET.to_vec(), CodeEntryState::default());
            assert_eq!(v.verify(bad, now, now), Err(CodeError::Wrong), "{bad:?}");
            assert_eq!(v.state().failures, 1, "{bad:?} counts as a wrong code");
        }
    }

    // ── v1.2 review fixes ──

    #[test]
    fn trusted_time_does_not_move_back_for_a_document_between_the_anchor_and_now() {
        // CR1v-7 (mutant M5): anchor t0, one hour elapsed; a document issued at t0 + 30 min.
        let t0 = at("2026-11-02T12:00:00Z");
        let mut c = TrustedClock::restore(TrustedTime { high: t0 }, Duration::from_secs(0));
        let hour = Duration::from_secs(3_600);
        c.observe_issued_at(t0 + TimeDelta::minutes(30), hour);
        assert_eq!(c.now(hour), t0 + TimeDelta::hours(1));
        assert_eq!(
            c.now(hour + Duration::from_secs(60)),
            t0 + TimeDelta::hours(1) + TimeDelta::minutes(1)
        );
    }

    #[test]
    fn after_8_hours_asleep_the_parents_current_code_is_accepted() {
        // CR1v-3 / CR2v-2: trusted time stood still while the device slept (no new document);
        // the wall clock is right. The parent sees the server's current step: it must work.
        let trusted = at("2026-11-02T22:00:00Z");
        let wall = trusted + TimeDelta::hours(8);
        let mut v = RemovalCodeVerifier::new(SECRET.to_vec(), CodeEntryState::default());
        let code = removal_code(&SECRET, code_counter(wall));
        assert_eq!(v.verify(&code, trusted, wall), Ok(code_counter(wall)));
        // The step trusted time is in is not the parent's: its code is refused.
        let mut v = RemovalCodeVerifier::new(SECRET.to_vec(), CodeEntryState::default());
        let stale = removal_code(&SECRET, code_counter(trusted));
        assert_eq!(v.verify(&stale, trusted, wall), Err(CodeError::Wrong));
    }

    #[test]
    fn a_wall_clock_moved_back_below_trusted_time_reopens_no_used_step() {
        let now = at("2026-11-02T12:05:00Z");
        let mut v = RemovalCodeVerifier::new(SECRET.to_vec(), CodeEntryState::default());
        assert_eq!(v.verify("30147633", now, now), Ok(2_989_368));
        // The child moves the wall clock back a day: the step is still trusted time's.
        let back = now - TimeDelta::days(1);
        assert_eq!(v.verify("30147633", now, back), Err(CodeError::Used));
        let old = removal_code(&SECRET, code_counter(back));
        assert_eq!(v.verify(&old, now, back), Err(CodeError::Wrong));
    }

    #[test]
    fn the_lockout_stays_on_trusted_time_whatever_the_wall_clock_says() {
        let now = at("2026-11-02T12:01:00Z");
        let mut v = RemovalCodeVerifier::new(SECRET.to_vec(), CodeEntryState::default());
        for _ in 0..4 {
            assert_eq!(v.verify("00000000", now, now), Err(CodeError::Wrong));
        }
        let until = now + CODE_LOCKOUT;
        assert_eq!(
            v.verify("00000000", now, now + TimeDelta::hours(5)),
            Err(CodeError::Locked(until))
        );
        // A wall clock moved past the lock frees nothing: the lock is on trusted time.
        let later_wall = now + TimeDelta::days(1);
        let code = removal_code(&SECRET, code_counter(later_wall));
        assert_eq!(
            v.verify(&code, now + TimeDelta::minutes(1), later_wall),
            Err(CodeError::Locked(until))
        );
    }

    #[test]
    fn the_lapse_releases_at_exactly_not_after_plus_7_days() {
        // CR1v-14: AC9 says protection lifts *at* not_after + 7 days.
        let v = view("active");
        assert_eq!(v.state(at("2026-11-17T11:59:59Z")), ProtectionState::On);
        assert_eq!(
            v.state(at("2026-11-17T12:00:00Z")),
            ProtectionState::Off(OffReason::Lapse)
        );
    }

    #[test]
    fn an_approval_is_bounded_by_its_own_issued_at_not_the_documents() {
        // CR1v-5: a document issued 5 minutes after the approval.
        let mut v = view("active");
        v.issued_at = at("2026-11-02T12:05:00Z");
        v.removal_allowed_issued_at = Some(at("2026-11-02T12:00:00Z"));
        v.removal_allowed_until = Some(at("2026-11-02T12:10:00Z"));
        assert_eq!(
            v.state(at("2026-11-02T12:09:00Z")),
            ProtectionState::Off(OffReason::RemovalAllowed)
        );
        // A window stretched past approval + 10 min is never honoured, even within issued_at + 10.
        v.removal_allowed_until = Some(at("2026-11-02T12:14:00Z"));
        assert_eq!(v.state(at("2026-11-02T12:09:00Z")), ProtectionState::On);
        // An approval said to be issued after its own document is refused.
        v.removal_allowed_issued_at = Some(at("2026-11-02T12:06:00Z"));
        v.removal_allowed_until = Some(at("2026-11-02T12:16:00Z"));
        assert_eq!(v.state(at("2026-11-02T12:09:00Z")), ProtectionState::On);
    }

    // ── CR2v-1: the 18th-birthday latch ──

    #[test]
    fn once_protection_until_is_reached_a_later_document_cannot_protect_again() {
        let mut latch = ProtectionLatch::default();
        let mut v = view("active");
        v.issued_at = at("2026-11-30T12:00:00Z");
        v.not_after = at("2026-12-08T12:00:00Z");
        v.protection_until = NaiveDate::from_ymd_opt(2026, 12, 1);
        assert_eq!(
            latch.observe(&v, at("2026-11-30T23:59:59Z")),
            ProtectionState::On
        );
        assert!(!latch.adult);
        assert_eq!(
            latch.observe(&v, at("2026-12-01T00:00:00Z")),
            ProtectionState::Off(OffReason::ProtectionUntil)
        );
        assert!(latch.adult);
        // A parent edits the birth date: the next document carries a later protection_until.
        let mut later = v.clone();
        later.issued_at = at("2026-12-01T00:05:00Z");
        later.protection_until = NaiveDate::from_ymd_opt(2029, 12, 1);
        assert_eq!(
            latch.observe(&later, at("2026-12-01T00:10:00Z")),
            ProtectionState::Off(OffReason::ProtectionUntil)
        );
        // Ended and released still say why they release.
        assert_eq!(
            latch.observe(&view("ended"), at("2026-12-01T00:10:00Z")),
            ProtectionState::Off(OffReason::Ended)
        );
    }

    #[test]
    fn the_device_keeps_the_earliest_protection_until_it_has_verified() {
        let mut latch = ProtectionLatch::default();
        let mut v = view("active");
        v.protection_until = NaiveDate::from_ymd_opt(2027, 3, 1);
        assert_eq!(
            latch.observe(&v, at("2026-11-02T12:05:00Z")),
            ProtectionState::On
        );
        v.protection_until = NaiveDate::from_ymd_opt(2030, 3, 1);
        // Not yet reached on the later date, but the earlier one has been: off, and latched.
        assert_eq!(
            latch.observe(&v, at("2027-03-01T00:00:00Z")),
            ProtectionState::Off(OffReason::ProtectionUntil)
        );
        assert_eq!(
            latch.earliest_protection_until,
            NaiveDate::from_ymd_opt(2027, 3, 1)
        );
    }

    #[test]
    fn the_latch_is_persisted_and_never_unlatched() {
        let dir = tempfile::tempdir().unwrap();
        let f = FileProtectionLatch::new(dir.path().join("protection-latch.json"));
        assert_eq!(f.load().unwrap(), ProtectionLatch::default());
        let latched = ProtectionLatch {
            adult: true,
            earliest_protection_until: NaiveDate::from_ymd_opt(2026, 12, 1),
        };
        f.store(&latched).unwrap();
        // A restart reads it back; a later document's state cannot undo it.
        let mut restored = f.load().unwrap();
        assert_eq!(restored, latched);
        let mut later = view("active");
        later.protection_until = NaiveDate::from_ymd_opt(2029, 12, 1);
        assert_eq!(
            restored.observe(&later, at("2026-11-02T12:00:00Z")),
            ProtectionState::Off(OffReason::ProtectionUntil)
        );
        // Storing an unlatched or later state over it changes nothing.
        f.store(&ProtectionLatch {
            adult: false,
            earliest_protection_until: NaiveDate::from_ymd_opt(2029, 12, 1),
        })
        .unwrap();
        assert_eq!(f.load().unwrap(), latched);
        std::fs::write(dir.path().join("protection-latch.json"), b"{").unwrap();
        assert!(f.load().is_err());
    }
}
