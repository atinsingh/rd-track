//! Asking for more time and showing the answer (OK-125; FR-34, FR-36, FR-56; architecture
//! §6.4; ADR-0008).
//!
//! * **Ask:** [`ask`] posts `device-request.v1` (`POST /v1/device/requests`): 15, 30 or 60 more
//!   minutes with an optional note, or a site to unblock. The server's refusals are answers, not
//!   failures to retry: 409 `request_open`, 429 `rate_limited`, 403 `requests_disabled`, 422
//!   `protected_resource` and 400 each have their own words for the child ([`AskOutcome`]).
//! * **Offline:** a request the server didn't get (no connection, a 5xx) is kept in
//!   `requests.sqlite` and sent when the agent is back online, oldest first; it is kept for
//!   [`QUEUE_RETENTION_DAYS`] days (FR-56: at least 7) and then dropped.
//! * **Answer:** the loop reads `GET /v1/device/requests` with the last `ETag` (a 304 when nothing
//!   changed) after a sync wake, after a request was sent and once a minute, and shows the
//!   newest request's state ("Your parent said yes: +15 min", "+15 min from Ana", "Not now"
//!   with the parent's note). The list is **only** for showing the answer: the time a child has
//!   comes from the signed `family-rules.v1` alone ([`budget_for`]: the day's budget plus the
//!   signed `bonus` when its `local_date` is the child's today).
//!
//! The store is shared by the running loop and a one-off `rd-agent ask` (another process): the
//! loop notices the other's writes through SQLite's `data_version`. Nothing here is logged with
//! a note or a target; the store holds the request as asked (the parents see it as asked too).

use std::path::Path;
use std::time::Duration;

use chrono::{DateTime, Datelike, NaiveDate, Utc, Weekday};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::api::{
    ApiClient, ApiError, DeviceRequestCreated, DeviceRequestKind, DeviceRequestList,
    DeviceRequestV1, RequestDecision, RequestItem, RequestKind, RequestStatus,
};
use crate::family_rules::{FamilyRules, FamilyRulesDocument};
use crate::i18n::{fill, Lang};

/// A request the server didn't get is kept this long, then dropped (FR-56: ≥ 7 days).
pub const QUEUE_RETENTION_DAYS: i64 = 7;
/// The answer is re-read at least this often (an `If-None-Match` read: a 304 when unchanged).
pub const POLL_INTERVAL: Duration = Duration::from_secs(60);
/// The longest pause between tries to send the queue.
pub const MAX_FLUSH_BACKOFF: Duration = Duration::from_secs(10 * 60);

/// A request for `minutes` more minutes today (15, 30 or 60), with an optional note.
pub fn more_time(minutes: u32, note: Option<&str>) -> DeviceRequestV1 {
    DeviceRequestV1 {
        schema: "device-request.v1".into(),
        minor: None,
        kind: DeviceRequestKind::MoreTime,
        minutes: Some(minutes),
        target: None,
        note: note
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .map(str::to_owned),
    }
}

/// A request to unblock `target` (the host the block page saw), with an optional note.
pub fn unblock_site(target: &str, note: Option<&str>) -> DeviceRequestV1 {
    DeviceRequestV1 {
        schema: "device-request.v1".into(),
        minor: None,
        kind: DeviceRequestKind::UnblockSite,
        minutes: None,
        target: Some(target.trim().to_owned()),
        note: note
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .map(str::to_owned),
    }
}

/// How an ask ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AskOutcome {
    /// 201: the parents see it now.
    Sent(DeviceRequestCreated),
    /// Not sent (offline, or the server failed): kept and sent when back online.
    Queued,
    /// 409 `request_open`: a time request is already open (or queued).
    AlreadyOpen,
    /// 429: the child's daily limit of requests.
    RateLimited,
    /// 403 `requests_disabled`, or the signed rules say the child can't ask.
    Disabled,
    /// 422 `protected_resource`: the site is never blocked.
    ProtectedTarget,
    /// 403 `consent_required`.
    ConsentRequired,
    /// 400, or refused before sending (minutes not 15, 30 or 60; a note over 140 characters).
    Invalid,
    /// 401 `device_revoked`.
    Revoked,
    /// Anything else (a code, never a body); not retried.
    Failed(String),
}

impl AskOutcome {
    /// A short code (`rd-agent status`, logs).
    pub fn code(&self) -> &str {
        todo!()
    }

    /// What the child is told, in `lang`.
    pub fn message(&self, lang: Lang) -> &'static str {
        todo!("{lang:?}")
    }
}

/// The last ask, as the status shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LastAsk {
    /// [`AskOutcome::code`].
    pub code: String,
    /// When (wall clock).
    #[serde(with = "crate::ts")]
    pub at: DateTime<Utc>,
}

/// One request waiting to be sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Queued {
    /// Row id.
    pub id: i64,
    /// The request as asked.
    pub request: DeviceRequestV1,
    /// When it was asked (wall clock).
    pub queued_at: DateTime<Utc>,
}

/// Store failure.
#[derive(Debug, thiserror::Error)]
pub enum RequestStoreError {
    /// SQLite.
    #[error("request store: {0}")]
    Db(#[from] rusqlite::Error),
    /// A stored value could not be read.
    #[error("request store: {0}")]
    Decode(#[from] serde_json::Error),
}

/// The offline queue, the last ask and the last answer list (with its `ETag`), in one SQLite
/// file (`requests.sqlite`).
pub struct RequestStore {
    conn: Connection,
}

impl std::fmt::Debug for RequestStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RequestStore").finish_non_exhaustive()
    }
}

impl RequestStore {
    /// Opens (or creates) the store at `path`.
    pub fn open(path: &Path) -> Result<Self, RequestStoreError> {
        todo!("{path:?}")
    }

    /// A store in memory (tests).
    pub fn in_memory() -> Result<Self, RequestStoreError> {
        todo!()
    }

    /// Keeps `req` to send later.
    pub fn enqueue(
        &mut self,
        req: &DeviceRequestV1,
        at: DateTime<Utc>,
    ) -> Result<i64, RequestStoreError> {
        todo!("{req:?} {at}")
    }

    /// What waits to be sent, oldest first.
    pub fn queued(&self) -> Result<Vec<Queued>, RequestStoreError> {
        todo!()
    }

    /// How many wait.
    pub fn pending_count(&self) -> Result<u64, RequestStoreError> {
        todo!()
    }

    /// Removes one (sent, or answered by the server).
    pub fn remove(&mut self, id: i64) -> Result<(), RequestStoreError> {
        todo!("{id}")
    }

    /// Drops what was asked more than [`QUEUE_RETENTION_DAYS`] days before `now`; how many.
    pub fn prune(&mut self, now: DateTime<Utc>) -> Result<usize, RequestStoreError> {
        todo!("{now}")
    }

    /// Records the last ask.
    pub fn set_last_ask(&mut self, last: &LastAsk) -> Result<(), RequestStoreError> {
        todo!("{last:?}")
    }

    /// The last ask.
    pub fn last_ask(&self) -> Result<Option<LastAsk>, RequestStoreError> {
        todo!()
    }

    /// Keeps the last list read and its `ETag` (the next read sends it back).
    pub fn set_answers(
        &mut self,
        list: &DeviceRequestList,
        etag: Option<&str>,
    ) -> Result<(), RequestStoreError> {
        todo!("{list:?} {etag:?}")
    }

    /// The last list read and its `ETag`.
    pub fn answers(
        &self,
    ) -> Result<Option<(DeviceRequestList, Option<String>)>, RequestStoreError> {
        todo!()
    }

    /// Changes when another connection (another process) commits to the file.
    pub fn data_version(&self) -> Result<i64, RequestStoreError> {
        todo!()
    }
}

/// Posts `req` now. A request the server didn't get is queued ([`AskOutcome::Queued`]); a
/// refusal is final and never queued. `allowed` is the signed `allow_requests`, when known:
/// `false` answers [`AskOutcome::Disabled`] without asking the server. A time request while
/// another waits in the queue is [`AskOutcome::AlreadyOpen`].
pub fn ask(
    api: &ApiClient,
    store: &mut RequestStore,
    req: &DeviceRequestV1,
    allowed: Option<bool>,
    now: DateTime<Utc>,
) -> AskOutcome {
    todo!("{api:?} {store:?} {req:?} {allowed:?} {now}")
}

/// Today's time from the signed rules alone (FR-22, FR-36).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BudgetStatus {
    /// The child's local date.
    pub local_date: NaiveDate,
    /// The day's budget (`None`: no limit today).
    pub daily_minutes: Option<u32>,
    /// The signed bonus for this date (0 when the signed bonus is for another day).
    pub bonus_minutes: u32,
    /// Budget plus bonus (`None`: no limit today).
    pub effective_budget: Option<u32>,
    /// Counted on this computer today.
    pub used_minutes: Option<u32>,
    /// What is left of the effective budget after this computer's minutes.
    pub time_left_minutes: Option<u32>,
}

/// The day's budget and bonus for `date` from the signed document: the rules in force (the last
/// ones, for a lifecycle-only document) and the document's `bonus` when its `local_date` is
/// `date`. A request list never adds time.
pub fn budget_for(
    rules: &FamilyRules,
    doc: Option<&FamilyRulesDocument>,
    date: NaiveDate,
    used_minutes: Option<u32>,
) -> BudgetStatus {
    todo!("{rules:?} {doc:?} {date} {used_minutes:?}")
}

/// The newest request, as the child sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AnswerStatus {
    /// The request.
    pub id: String,
    /// `more_time`, `unblock_site`…
    pub kind: RequestKind,
    /// Its status.
    pub status: RequestStatus,
    /// The minutes asked.
    pub minutes: Option<u32>,
    /// The site asked.
    pub target: Option<String>,
    /// The minutes given.
    pub answer_minutes: Option<u32>,
    /// Who answered.
    pub answered_by_name: Option<String>,
    /// The parent's note to the child.
    pub note_from_parent: Option<String>,
    /// "Your parent said yes: +15 min", "Not now"…
    pub message: String,
    /// "+15 min from Ana", or the parent's note.
    pub detail: Option<String>,
}

/// What `rd-agent status` (and the tray) show about requests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RequestsStatus {
    /// Requests waiting to be sent (offline).
    pub pending: u64,
    /// The line to show.
    pub message: Option<String>,
    /// The last ask's outcome code.
    pub last_ask: Option<LastAsk>,
    /// The newest request and its answer.
    pub latest: Option<AnswerStatus>,
    /// The last failure reading or sending (a code).
    pub last_error: Option<String>,
}

/// `item` as the child sees it, in `lang`.
pub fn answer_status(item: &RequestItem, lang: Lang) -> AnswerStatus {
    todo!("{item:?} {lang:?}")
}

/// What the loop's last calls showed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DeskReport {
    /// A call reached the server (`Some(true)`) or found no connection (`Some(false)`).
    pub reached: Option<bool>,
    /// 401 `device_revoked`.
    pub revoked: bool,
}

/// The loop's side of requests: sends the queue, reads the answers.
pub struct RequestDesk {
    store: RequestStore,
}

impl std::fmt::Debug for RequestDesk {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RequestDesk").finish_non_exhaustive()
    }
}

impl RequestDesk {
    /// A desk around `store`; the answers are read on the first [`Self::run_due`].
    pub fn new(store: RequestStore, mono: Duration) -> Self {
        let _ = mono;
        Self { store }
    }

    /// Asks now (see [`ask`]); a sent request is followed by a read of the answers.
    pub fn ask(
        &mut self,
        api: &ApiClient,
        req: &DeviceRequestV1,
        allowed: Option<bool>,
        now: DateTime<Utc>,
    ) -> AskOutcome {
        todo!("{api:?} {req:?} {allowed:?} {now}")
    }

    /// The child's inbox has news (a sync wake), or the rules changed: read the answers.
    pub fn wake(&mut self) {
        todo!()
    }

    /// Back online: send the queue at once.
    pub fn reconnected(&mut self, mono: Duration) {
        todo!("{mono:?}")
    }

    /// Due work: notice another process's ask, drop old requests, send the queue, read the
    /// answers.
    pub fn run_due(&mut self, api: &ApiClient, mono: Duration, now: DateTime<Utc>) -> DeskReport {
        todo!("{api:?} {mono:?} {now}")
    }

    /// The status in `lang`.
    pub fn status(&self, lang: Lang) -> RequestsStatus {
        todo!("{lang:?} {:?}", self.store)
    }
}

#[cfg(test)]
mod tests;
