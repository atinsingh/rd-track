//! The device-side façade for removal protection (code counsel v1.2 CC-5; ADR-0016; arch §16.1
//! v1.2.5). Every client — the desktop service and daemon (OK-220, OK-221), and the Kotlin and
//! Swift ports (OK-511, OK-807), which mirror it — wires the pieces of [`crate::removal`] the
//! same way, through [`RemovalGuard`]:
//!
//! * **one call order per document:** verify (the signature, the floor and `not_after` on
//!   **trusted** time) → trusted time update → latch → protection state, then persist;
//! * **trusted time only:** [`FamilyRulesStore::apply`] takes a [`crate::removal::TrustedNow`],
//!   never the wall clock. A child who sets the date a year forward can't make fresh documents
//!   look expired (which would freeze the rules and, with trusted time advancing on uptime alone,
//!   lapse protection while the device is online);
//! * **periodic persistence:** [`RemovalGuard::tick`] stores trusted time on a timer, not only
//!   when a document arrives, so uptime isn't lost at every reboot (a laptop that reboots daily
//!   must still lapse after 15 days without the server, RK-20);
//! * **a wrong code is stored before the result is returned**, so killing the process after each
//!   wrong try doesn't escape the 5-try lockout;
//! * **one atomic, versioned state file** (`"v": 1`; written to a temporary file, `fsync`,
//!   renamed) holds the trusted time, the latch, the code entry (highest counter, failures,
//!   lockout) and the last verified document's protection fields, so a crash can't leave them
//!   inconsistent with each other.
//!
//! The scenario vectors `tests/fixtures/removal-scenarios.v1.json` (documents, clock moves,
//! codes, kills and reboots, with the expected states) run against it in
//! `tests/removal_scenarios.rs`.

use std::path::PathBuf;
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::family_rules::{FamilyRulesError, FamilyRulesStore, SignedEnvelope};
use crate::removal::{
    CodeEntryState, CodeError, OffReason, ProtectionLatch, ProtectionState, ProtectionView,
    RemovalCodeVerifier, TrustedClock, TrustedTime,
};

/// The version of [`GuardState`] this build reads and writes.
pub const GUARD_STATE_VERSION: u32 = 1;

/// The heartbeat's `protection.reason` while no platform guard holds protection (CCb-1).
pub const REASON_PLATFORM_GUARD_MISSING: &str = "platform_guard_missing";
/// The heartbeat's `protection.reason` when the guard's state can't be read (CCb-1): reported
/// as `off`, never `on`, while enforcement fails closed.
pub const REASON_GUARD_ERROR: &str = "guard_error";

/// What actually stops a removal on this platform (code counsel Batch 2, CCb-1): the desktop
/// service and its ACLs (OK-220), the macOS daemon (OK-221), Android's device admin (OK-511).
/// [`RemovalGuard`] computes what the **signed policy** asks for; only a platform guard can say
/// that this device **holds** it. The agent reports `protection: on` only when both agree.
pub trait PlatformGuard: Send {
    /// The platform mechanism is in place and would stop the child removing Openkin (the
    /// service runs, the files are the service's, the ACLs are set).
    fn holds(&self) -> bool;
}

/// No platform guard: every desktop build until OK-220 and OK-221. It never holds, so the
/// heartbeat says `unsupported` whatever the policy says.
#[derive(Debug, Clone, Copy, Default)]
pub struct NoGuard;

impl PlatformGuard for NoGuard {
    fn holds(&self) -> bool {
        false
    }
}

/// Everything removal protection keeps on the device, in one file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct GuardState {
    /// The state file's version ([`GUARD_STATE_VERSION`]).
    pub v: u32,
    /// The highest trusted time reached; `None` before the first verified document.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trusted: Option<TrustedTime>,
    /// The 18th-birthday latch (CR2v-1): never unlatched.
    #[serde(default)]
    pub latch: ProtectionLatch,
    /// The parent-code entry: the highest accepted counter, the failures and the lockout.
    #[serde(default)]
    pub code: CodeEntryState,
    /// The protection fields of the last verified document.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<ProtectionView>,
}

/// Where the guard's state lives: the service's data directory, which a standard child account
/// can't write (ProgramData, `/Library/Application Support`, Android's no-backup directory).
pub trait GuardStateStore: Send {
    /// The stored state, `None` if there is none yet. An unreadable file is an error: the guard
    /// then fails closed (it doesn't start from nothing, which would reset the lockout).
    fn load(&self) -> Result<Option<GuardState>, String>;
    /// Replaces the stored state.
    fn store(&mut self, state: &GuardState) -> Result<(), String>;
}

/// In-memory state (tests): counts the writes.
#[derive(Debug, Default, Clone)]
pub struct MemoryGuardState {
    /// The last state stored.
    pub stored: Option<GuardState>,
    /// How many times it was written.
    pub writes: usize,
}

impl GuardStateStore for MemoryGuardState {
    fn load(&self) -> Result<Option<GuardState>, String> {
        Ok(self.stored.clone())
    }
    fn store(&mut self, state: &GuardState) -> Result<(), String> {
        self.stored = Some(state.clone());
        self.writes += 1;
        Ok(())
    }
}

/// The state in one JSON file, replaced atomically (a temporary sibling, `fsync`, rename,
/// `fsync` the directory).
#[derive(Debug, Clone)]
pub struct FileGuardState {
    path: PathBuf,
}

impl FileGuardState {
    /// The file at `path` (created on the first store).
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }
}

impl GuardStateStore for FileGuardState {
    fn load(&self) -> Result<Option<GuardState>, String> {
        match std::fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|e| format!("unreadable removal guard state: {e}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }
    fn store(&mut self, state: &GuardState) -> Result<(), String> {
        let bytes = serde_json::to_vec(state).map_err(|e| e.to_string())?;
        crate::family_rules::write_atomic(&self.path, &bytes)
    }
}

/// Why the guard refused.
#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum GuardError {
    /// The document was refused; the last good one stays in force.
    #[error(transparent)]
    Rules(#[from] FamilyRulesError),
    /// The state file can't be read or written (or is of another version).
    #[error("removal guard state: {0}")]
    State(String),
    /// This device holds no removal secret: no code can be checked.
    #[error("no removal secret on this device")]
    NoSecret,
}

/// Removal protection on one device: the rules store, trusted time, the latch and the code
/// entry, persisted together.
pub struct RemovalGuard {
    rules: FamilyRulesStore,
    store: Box<dyn GuardStateStore>,
    clock: TrustedClock,
    /// Whether trusted time has an anchor (a verified document, now or before a restart).
    anchored: bool,
    latch: ProtectionLatch,
    code: CodeEntryState,
    view: Option<ProtectionView>,
    secret: Option<Vec<u8>>,
}

impl std::fmt::Debug for RemovalGuard {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RemovalGuard")
            .field("rules", &self.rules)
            .field("anchored", &self.anchored)
            .field("latch", &self.latch)
            .finish_non_exhaustive()
    }
}

impl RemovalGuard {
    /// Opens the guard at monotonic `mono` (at start-up, after a reboot or a restart) from the
    /// stored state: trusted time resumes from its persisted high-water mark (time spent off or
    /// since the last persist does not count), and the latch and the code entry are as stored.
    /// `secret` is the device's removal secret, if it has one.
    pub fn open(
        rules: FamilyRulesStore,
        store: Box<dyn GuardStateStore>,
        secret: Option<Vec<u8>>,
        mono: Duration,
    ) -> Result<Self, GuardError> {
        let stored = store.load().map_err(GuardError::State)?;
        if let Some(s) = &stored {
            if s.v != GUARD_STATE_VERSION {
                return Err(GuardError::State(format!(
                    "version {} (this build reads {GUARD_STATE_VERSION})",
                    s.v
                )));
            }
        }
        let s = stored.unwrap_or_default();
        let (clock, anchored) = match s.trusted {
            Some(t) => (TrustedClock::restore(t, mono), true),
            // Before any verified document there is no trusted time: the first document's
            // `not_after` can't be checked against anything the device trusts, so it is
            // accepted on its signature (the floor still refuses a rollback), and its
            // `issued_at` anchors trusted time.
            None => (
                TrustedClock::restore(
                    TrustedTime {
                        high: DateTime::<Utc>::MIN_UTC,
                    },
                    mono,
                ),
                false,
            ),
        };
        Ok(Self {
            rules,
            store,
            clock,
            anchored,
            latch: s.latch,
            code: s.code,
            view: s.view,
            secret,
        })
    }

    /// A signed document from the server, at monotonic `mono`: verify (on trusted time), move
    /// trusted time to its `issued_at`, update the latch, then persist; returns the protection
    /// state. A refused document changes nothing (the last good one stays in force).
    pub fn on_envelope(
        &mut self,
        env: &SignedEnvelope,
        mono: Duration,
    ) -> Result<ProtectionState, GuardError> {
        // 1. Verify: signature, device, floor, and `not_after` on trusted time.
        let doc = self.rules.apply(env, self.clock.trusted_now(mono))?.clone();
        // 2. Trusted time: never backwards.
        self.clock.observe_issued_at(doc.issued_at, mono);
        self.anchored = true;
        // 3. and 4. The latch and the protection state, then one write.
        self.view = Some(ProtectionView::from(&doc));
        let state = self.evaluate(mono);
        self.persist(mono)?;
        Ok(state)
    }

    /// The protection state at monotonic `mono` (the release table on trusted time, with the
    /// latch). If it latches row (d) now, the latch is persisted at once.
    pub fn state(&mut self, mono: Duration) -> Result<ProtectionState, GuardError> {
        let before = self.latch.clone();
        let state = self.evaluate(mono);
        if self.latch != before {
            self.persist(mono)?;
        }
        Ok(state)
    }

    /// The periodic persist (every few minutes, and before a planned shutdown): stores trusted
    /// time, so uptime survives a reboot; returns the protection state.
    pub fn tick(&mut self, mono: Duration) -> Result<ProtectionState, GuardError> {
        let state = self.evaluate(mono);
        self.persist(mono)?;
        Ok(state)
    }

    /// A parent code typed on the device, at monotonic `mono` and wall clock `wall`: the step is
    /// `max(trusted, wall)` with the ±1-step edges (CC-4), single use and the lockout on trusted
    /// time. The outcome — a wrong try included — is **persisted before it is returned**.
    pub fn verify_code(
        &mut self,
        code: &str,
        mono: Duration,
        wall: DateTime<Utc>,
    ) -> Result<Result<u64, CodeError>, GuardError> {
        let secret = self.secret.clone().ok_or(GuardError::NoSecret)?;
        let mut v = RemovalCodeVerifier::new(secret, self.code.clone());
        let outcome = v.verify(code, self.clock.now(mono), wall);
        self.code = v.state().clone();
        self.persist(mono)?;
        Ok(outcome)
    }

    /// Restores the envelope the service cached on disk at start-up (OK-115b): it must still
    /// verify for this device and be exactly the floor's document. Trusted time, the latch and
    /// the protection view are not touched (they come from the state file).
    pub fn restore(&mut self, env: &SignedEnvelope) -> Result<(), GuardError> {
        self.rules.restore(env)?;
        Ok(())
    }

    /// Whether trusted time has an anchor (a verified document, now or before a restart).
    pub fn anchored(&self) -> bool {
        self.anchored
    }

    /// Trusted now at monotonic `mono`.
    pub fn trusted_now(&self, mono: Duration) -> DateTime<Utc> {
        self.clock.now(mono)
    }

    /// The rules store (the rules in force, the floor, the envelope to cache).
    pub fn rules(&self) -> &FamilyRulesStore {
        &self.rules
    }

    /// The code entry as stored (the highest counter, failures, lockout).
    pub fn code_entry(&self) -> &CodeEntryState {
        &self.code
    }

    fn evaluate(&mut self, mono: Duration) -> ProtectionState {
        match &self.view {
            None => ProtectionState::Off(OffReason::NotConfigured),
            Some(v) => self.latch.observe(v, self.clock.now(mono)),
        }
    }

    fn persist(&mut self, mono: Duration) -> Result<(), GuardError> {
        let state = GuardState {
            v: GUARD_STATE_VERSION,
            trusted: self.anchored.then(|| self.clock.state(mono)),
            latch: self.latch.clone(),
            code: self.code.clone(),
            view: self.view.clone(),
        };
        self.store.store(&state).map_err(GuardError::State)
    }
}
