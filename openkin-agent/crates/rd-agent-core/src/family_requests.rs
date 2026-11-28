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
    DEVICE_REQUEST_V1_MINOR,
};
use crate::family_rules::{FamilyRules, FamilyRulesDocument};
use crate::i18n::{fill, Lang};

/// A request the server didn't get is kept this long, then dropped (FR-56: ≥ 7 days).
pub const QUEUE_RETENTION_DAYS: i64 = 7;
/// The answer is re-read at least this often (an `If-None-Match` read: a 304 when unchanged).
pub const POLL_INTERVAL: Duration = Duration::from_secs(60);
/// The longest pause between tries to send the queue.
pub const MAX_FLUSH_BACKOFF: Duration = Duration::from_secs(10 * 60);
/// How often the loop looks for another process's ask (a cheap `PRAGMA data_version`).
const CHANGE_CHECK_INTERVAL: Duration = Duration::from_secs(1);

fn clean_note(note: Option<&str>) -> Option<String> {
    note.map(str::trim)
        .filter(|n| !n.is_empty())
        .map(str::to_owned)
}

/// A request for `minutes` more minutes today (15, 30 or 60), with an optional note.
pub fn more_time(minutes: u32, note: Option<&str>) -> DeviceRequestV1 {
    DeviceRequestV1 {
        schema: "device-request.v1".into(),
        minor: None,
        kind: DeviceRequestKind::MoreTime,
        minutes: Some(minutes),
        target: None,
        note: clean_note(note),
        client_request_id: None,
        local_date: None,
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
        note: clean_note(note),
        client_request_id: None,
        local_date: None,
    }
}

/// "Ask a parent" to remove Openkin (OK-163b, FR-87), with an optional note.
pub fn removal(note: Option<&str>) -> DeviceRequestV1 {
    DeviceRequestV1 {
        schema: "device-request.v1".into(),
        minor: None,
        kind: DeviceRequestKind::Removal,
        minutes: None,
        target: None,
        note: clean_note(note),
        client_request_id: None,
        local_date: None,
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
    /// A `more_time` from an earlier day of the child's (D3): not sent, or 422 `request_stale`.
    Stale,
    /// 401 `device_revoked`.
    Revoked,
    /// Anything else (a code, never a body); not retried.
    Failed(String),
}

impl AskOutcome {
    /// A short code (`rd-agent status`, logs).
    pub fn code(&self) -> &str {
        match self {
            AskOutcome::Sent(_) => "sent",
            AskOutcome::Queued => "queued",
            AskOutcome::AlreadyOpen => "request_open",
            AskOutcome::RateLimited => "rate_limited",
            AskOutcome::Disabled => "requests_disabled",
            AskOutcome::ProtectedTarget => "protected_resource",
            AskOutcome::ConsentRequired => "consent_required",
            AskOutcome::Invalid => "validation",
            AskOutcome::Stale => "request_stale",
            AskOutcome::Revoked => "device_revoked",
            AskOutcome::Failed(code) => code,
        }
    }

    /// What the child is told, in `lang`.
    pub fn message(&self, lang: Lang) -> &'static str {
        let m = lang.messages();
        match self {
            AskOutcome::Sent(_) => m.ask_sent,
            AskOutcome::Queued => m.ask_offline,
            AskOutcome::AlreadyOpen => m.ask_open,
            AskOutcome::RateLimited => m.ask_rate_limited,
            AskOutcome::Disabled => m.ask_disabled,
            AskOutcome::ProtectedTarget => m.ask_protected,
            AskOutcome::ConsentRequired => m.ask_consent,
            AskOutcome::Invalid => m.ask_invalid,
            AskOutcome::Stale => m.ask_stale,
            AskOutcome::Revoked => m.family_disconnected,
            AskOutcome::Failed(_) => m.ask_failed,
        }
    }

    /// The words of a stored [`LastAsk`] code.
    pub fn message_for_code(code: &str, lang: Lang) -> &'static str {
        let m = lang.messages();
        match code {
            "sent" => m.ask_sent,
            "queued" => m.ask_offline,
            "request_open" => m.ask_open,
            "rate_limited" => m.ask_rate_limited,
            "requests_disabled" => m.ask_disabled,
            "protected_resource" => m.ask_protected,
            "consent_required" => m.ask_consent,
            "validation" => m.ask_invalid,
            "request_stale" => m.ask_stale,
            "device_revoked" => m.family_disconnected,
            _ => m.ask_failed,
        }
    }

    /// The server's answer to a post that failed: `None` when it didn't get the request (no
    /// connection, a 5xx, a timeout), so it is kept and sent later.
    fn from_error(e: &ApiError) -> Option<Self> {
        Some(match e {
            ApiError::Transport(_) => return None,
            ApiError::Http { status, .. } if *status >= 500 || *status == 408 => return None,
            ApiError::DeviceRevoked => AskOutcome::Revoked,
            ApiError::Http { status: 429, .. } => AskOutcome::RateLimited,
            ApiError::Http { status: 422, code } if code.as_deref() == Some("request_stale") => {
                AskOutcome::Stale
            }
            ApiError::Http { status: 422, .. } => AskOutcome::ProtectedTarget,
            // CCb-3: the server reads a lower minor than this body declares. A hard error: it is
            // never sent again with fewer fields, nor queued (servers deploy first, arch §5.1).
            ApiError::Http { status: 400, code }
                if code.as_deref() == Some("unsupported_minor") =>
            {
                log::error!(
                    "the server refused device-request.v1 minor {}: unsupported_minor",
                    DEVICE_REQUEST_V1_MINOR
                );
                AskOutcome::Failed("unsupported_minor".into())
            }
            ApiError::Http { status: 400, .. } => AskOutcome::Invalid,
            ApiError::Http { status, code } => match (status, code.as_deref()) {
                (409, Some("request_open")) => AskOutcome::AlreadyOpen,
                (403, Some("requests_disabled")) => AskOutcome::Disabled,
                (403, Some("consent_required")) => AskOutcome::ConsentRequired,
                (_, Some(c)) => AskOutcome::Failed(c.to_owned()),
                (s, None) => AskOutcome::Failed(format!("http_{s}")),
            },
            // A 2xx whose body didn't decode: the server has the request; never sent twice.
            ApiError::Decode(_) => AskOutcome::Failed("decode".into()),
            ApiError::NotEnrolled => AskOutcome::Failed("not_enrolled".into()),
            ApiError::LicenseUnavailable(b) => AskOutcome::Failed(b.code().to_owned()),
        })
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
        Self::init(Connection::open(path)?)
    }

    /// A store in memory (tests).
    pub fn in_memory() -> Result<Self, RequestStoreError> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self, RequestStoreError> {
        // The loop and a one-off `rd-agent ask` share the file: wait for the other's write.
        conn.busy_timeout(Duration::from_secs(5))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS queue (
               id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, queued_at TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )?;
        Ok(Self { conn })
    }

    fn meta<T: serde::de::DeserializeOwned>(
        &self,
        key: &str,
    ) -> Result<Option<T>, RequestStoreError> {
        let v: Option<String> = self
            .conn
            .query_row("SELECT value FROM meta WHERE key = ?1", params![key], |r| {
                r.get(0)
            })
            .optional()?;
        Ok(match v {
            Some(v) => Some(serde_json::from_str(&v)?),
            None => None,
        })
    }

    fn set_meta<T: Serialize>(&mut self, key: &str, value: &T) -> Result<(), RequestStoreError> {
        self.conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = ?2",
            params![key, serde_json::to_string(value)?],
        )?;
        Ok(())
    }

    /// Keeps `req` to send later.
    pub fn enqueue(
        &mut self,
        req: &DeviceRequestV1,
        at: DateTime<Utc>,
    ) -> Result<i64, RequestStoreError> {
        self.conn.execute(
            "INSERT INTO queue (body, queued_at) VALUES (?1, ?2)",
            params![serde_json::to_string(req)?, crate::ts::format(&at)],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    /// What waits to be sent, oldest first (an unreadable row is skipped, and pruned).
    pub fn queued(&self) -> Result<Vec<Queued>, RequestStoreError> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, body, queued_at FROM queue ORDER BY id")?;
        let rows: Vec<(i64, String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
        Ok(rows
            .into_iter()
            .filter_map(|(id, body, at)| {
                Some(Queued {
                    id,
                    request: serde_json::from_str(&body).ok()?,
                    queued_at: crate::ts::parse(&at)?,
                })
            })
            .collect())
    }

    /// How many wait.
    pub fn pending_count(&self) -> Result<u64, RequestStoreError> {
        let n: i64 = self
            .conn
            .query_row("SELECT count(*) FROM queue", [], |r| r.get(0))?;
        Ok(n.max(0) as u64)
    }

    /// Removes one (sent, or answered by the server).
    pub fn remove(&mut self, id: i64) -> Result<(), RequestStoreError> {
        self.conn
            .execute("DELETE FROM queue WHERE id = ?1", params![id])?;
        Ok(())
    }

    /// Drops what was asked more than [`QUEUE_RETENTION_DAYS`] days before `now` (and any
    /// unreadable row); how many.
    pub fn prune(&mut self, now: DateTime<Utc>) -> Result<usize, RequestStoreError> {
        let mut stmt = self.conn.prepare("SELECT id, body, queued_at FROM queue")?;
        let rows: Vec<(i64, String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
        drop(stmt);
        let limit = chrono::TimeDelta::days(QUEUE_RETENTION_DAYS);
        let mut dropped = 0;
        for (id, body, at) in rows {
            let readable = serde_json::from_str::<DeviceRequestV1>(&body).is_ok();
            if !readable || crate::ts::parse(&at).is_none_or(|at| now - at > limit) {
                self.remove(id)?;
                dropped += 1;
            }
        }
        Ok(dropped)
    }

    /// Records the last ask.
    pub fn set_last_ask(&mut self, last: &LastAsk) -> Result<(), RequestStoreError> {
        self.set_meta("last_ask", last)
    }

    /// The last ask.
    pub fn last_ask(&self) -> Result<Option<LastAsk>, RequestStoreError> {
        self.meta("last_ask")
    }

    /// Keeps the last list read and its `ETag` (the next read sends it back).
    pub fn set_answers(
        &mut self,
        list: &DeviceRequestList,
        etag: Option<&str>,
    ) -> Result<(), RequestStoreError> {
        self.set_meta("answers", &(list, etag))
    }

    /// The last list read and its `ETag`.
    pub fn answers(
        &self,
    ) -> Result<Option<(DeviceRequestList, Option<String>)>, RequestStoreError> {
        self.meta("answers")
    }

    /// Changes when another connection (another process) commits to the file.
    pub fn data_version(&self) -> Result<i64, RequestStoreError> {
        Ok(self
            .conn
            .query_row("PRAGMA data_version", [], |r| r.get(0))?)
    }

    /// A time request waits in the queue.
    fn time_request_queued(&self) -> Result<bool, RequestStoreError> {
        Ok(self
            .queued()?
            .iter()
            .any(|q| q.request.kind == DeviceRequestKind::MoreTime))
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
    let out = ask_inner(api, store, req, allowed, now);
    record(store, &out, now);
    log::info!("asked ({:?}): {}", req.kind, out.code());
    out
}

fn record(store: &mut RequestStore, out: &AskOutcome, now: DateTime<Utc>) {
    let last = LastAsk {
        code: out.code().to_owned(),
        at: now,
    };
    if let Err(e) = store.set_last_ask(&last) {
        log::warn!("{e}");
    }
}

fn ask_inner(
    api: &ApiClient,
    store: &mut RequestStore,
    req: &DeviceRequestV1,
    allowed: Option<bool>,
    now: DateTime<Utc>,
) -> AskOutcome {
    use crate::contract::Validate;
    // D2: the id is made before the first try and queued with the request, so a resend after a
    // lost 201 is the same request to the server. CCb-3: the body declares the minor its fields
    // need (minor 1 for the id and `local_date`).
    let mut req = req.clone();
    req.client_request_id.get_or_insert_with(uuid::Uuid::new_v4);
    let req = &req.declared();
    if req.validate().is_err() {
        return AskOutcome::Invalid;
    }
    if allowed == Some(false) {
        return AskOutcome::Disabled;
    }
    // One open time request per child (FR-34): one waiting here counts.
    if req.kind == DeviceRequestKind::MoreTime && store.time_request_queued().unwrap_or(false) {
        return AskOutcome::AlreadyOpen;
    }
    match api.create_device_request(req) {
        Ok(created) => AskOutcome::Sent(created),
        Err(e) => AskOutcome::from_error(&e).unwrap_or_else(|| match store.enqueue(req, now) {
            Ok(_) => AskOutcome::Queued,
            Err(e) => {
                log::error!("could not keep the request: {e}");
                AskOutcome::Failed("store".into())
            }
        }),
    }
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
    let b = &rules.daily_budget;
    let daily_minutes = match date.weekday() {
        Weekday::Mon => b.mon,
        Weekday::Tue => b.tue,
        Weekday::Wed => b.wed,
        Weekday::Thu => b.thu,
        Weekday::Fri => b.fri,
        Weekday::Sat => b.sat,
        Weekday::Sun => b.sun,
    };
    let today = date.format("%Y-%m-%d").to_string();
    let bonus_minutes = doc
        .and_then(|d| d.bonus.as_ref())
        .filter(|b| b.local_date == today)
        .map_or(0, |b| b.minutes);
    let effective_budget = daily_minutes.map(|m| m.saturating_add(bonus_minutes));
    BudgetStatus {
        local_date: date,
        daily_minutes,
        bonus_minutes,
        effective_budget,
        used_minutes,
        time_left_minutes: effective_budget.map(|e| e.saturating_sub(used_minutes.unwrap_or(0))),
    }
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
    let m = lang.messages();
    let answer_minutes = item.answer.as_ref().and_then(|a| a.minutes);
    let approved = item.status == RequestStatus::Approved
        || item
            .answer
            .as_ref()
            .is_some_and(|a| a.decision == RequestDecision::Approve);
    let (message, detail) = match item.status {
        _ if approved && item.kind == RequestKind::MoreTime => {
            let n = answer_minutes.or(item.minutes).unwrap_or(0).to_string();
            let from = item
                .answered_by_name
                .as_deref()
                .map(|name| fill(m.answer_from, &[("minutes", &n), ("name", name)]));
            (
                fill(m.answer_yes_time, &[("minutes", &n)]),
                from.or_else(|| item.note_from_parent.clone()),
            )
        }
        _ if approved => (
            fill(
                m.answer_yes_site,
                &[("site", item.target.as_deref().unwrap_or(""))],
            ),
            item.note_from_parent.clone(),
        ),
        RequestStatus::NotNow => (m.answer_not_now.to_owned(), item.note_from_parent.clone()),
        RequestStatus::Expired => (m.answer_expired.to_owned(), None),
        RequestStatus::Open | RequestStatus::Talking | RequestStatus::Approved => {
            (m.ask_sent.to_owned(), None)
        }
    };
    AnswerStatus {
        id: item.id.to_string(),
        kind: item.kind,
        status: item.status,
        minutes: item.minutes,
        target: item.target.clone(),
        answer_minutes,
        answered_by_name: item.answered_by_name.clone(),
        note_from_parent: item.note_from_parent.clone(),
        message,
        detail,
    }
}

/// What the loop's last calls showed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DeskReport {
    /// A call reached the server (`Some(true)`) or found no connection (`Some(false)`).
    pub reached: Option<bool>,
    /// 401 `device_revoked`.
    pub revoked: bool,
}

impl DeskReport {
    fn saw(&mut self, r: &Result<(), ApiError>) {
        match r {
            Ok(()) => self.reached = Some(true),
            Err(ApiError::Transport(_)) => {
                if self.reached.is_none() {
                    self.reached = Some(false);
                }
            }
            Err(ApiError::DeviceRevoked) => self.revoked = true,
            Err(_) => self.reached = Some(true),
        }
    }
}

/// The loop's side of requests: sends the queue, reads the answers.
pub struct RequestDesk {
    store: RequestStore,
    /// The last list read, and its `ETag`.
    list: Option<DeviceRequestList>,
    etag: Option<String>,
    last_ask: Option<LastAsk>,
    pending: u64,
    last_error: Option<String>,
    fetch_due: bool,
    next_poll: Duration,
    next_flush: Duration,
    flush_failures: u32,
    next_change_check: Duration,
    seen_version: Option<i64>,
}

impl std::fmt::Debug for RequestDesk {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RequestDesk")
            .field("pending", &self.pending)
            .finish_non_exhaustive()
    }
}

impl RequestDesk {
    /// A desk around `store` (the last list and ask are shown at once); the answers are read on
    /// the first [`Self::run_due`].
    pub fn new(store: RequestStore, mono: Duration) -> Self {
        let (list, etag) = match store.answers() {
            Ok(Some((l, e))) => (Some(l), e),
            Ok(None) => (None, None),
            Err(e) => {
                log::warn!("{e}");
                (None, None)
            }
        };
        let mut desk = Self {
            last_ask: store.last_ask().ok().flatten(),
            pending: store.pending_count().unwrap_or(0),
            seen_version: store.data_version().ok(),
            store,
            list,
            etag,
            last_error: None,
            fetch_due: true,
            next_poll: mono,
            next_flush: mono,
            flush_failures: 0,
            next_change_check: mono,
        };
        desk.reload();
        desk
    }

    fn reload(&mut self) {
        self.last_ask = self.store.last_ask().ok().flatten();
        self.pending = self.store.pending_count().unwrap_or(self.pending);
    }

    /// Asks now (see [`ask`]); a sent request is followed by a read of the answers.
    pub fn ask(
        &mut self,
        api: &ApiClient,
        req: &DeviceRequestV1,
        allowed: Option<bool>,
        now: DateTime<Utc>,
    ) -> AskOutcome {
        let out = ask(api, &mut self.store, req, allowed, now);
        if matches!(out, AskOutcome::Sent(_)) {
            self.fetch_due = true;
        }
        self.reload();
        out
    }

    /// The child's inbox has news (a sync wake), or the rules changed: read the answers.
    pub fn wake(&mut self) {
        self.fetch_due = true;
    }

    /// Back online: send the queue at once.
    pub fn reconnected(&mut self, mono: Duration) {
        self.next_flush = mono;
        self.flush_failures = 0;
    }

    /// Due work: notice another process's ask, drop old requests, send the queue, read the
    /// answers. `now` is trusted time when known; `today` is the child's local date on it.
    pub fn run_due(
        &mut self,
        api: &ApiClient,
        mono: Duration,
        now: DateTime<Utc>,
        today: Option<NaiveDate>,
    ) -> DeskReport {
        let mut report = DeskReport::default();
        if mono >= self.next_change_check {
            self.next_change_check = mono + CHANGE_CHECK_INTERVAL;
            let v = self.store.data_version().ok();
            if v != self.seen_version {
                // Another process asked (or queued): show it and read the answers.
                self.seen_version = v;
                self.reload();
                self.fetch_due = true;
            }
        }
        if self.pending > 0 && mono >= self.next_flush {
            self.flush(api, mono, now, today, &mut report);
        }
        if !report.revoked && (self.fetch_due || mono >= self.next_poll) {
            let r = self.fetch(api, mono);
            report.saw(&r);
        }
        report
    }

    fn flush(
        &mut self,
        api: &ApiClient,
        mono: Duration,
        now: DateTime<Utc>,
        today: Option<NaiveDate>,
        report: &mut DeskReport,
    ) {
        match self.store.prune(now) {
            Ok(n) if n > 0 => log::info!("dropped {n} request(s) older than 7 days"),
            Ok(_) => {}
            Err(e) => log::warn!("{e}"),
        }
        let queued = self.store.queued().unwrap_or_default();
        for q in queued {
            // D3: more time asked on an earlier day of the child's is not sent (an approval
            // would credit today); the child is told why.
            let earlier_day = q.request.kind == DeviceRequestKind::MoreTime
                && matches!((q.request.asked_on(), today), (Some(asked), Some(t)) if asked < t);
            if earlier_day {
                log::info!("dropped a time request from an earlier day");
                let _ = self.store.remove(q.id);
                record(&mut self.store, &AskOutcome::Stale, now);
                continue;
            }
            match api.create_device_request(&q.request) {
                Ok(created) => {
                    report.saw(&Ok(()));
                    let _ = self.store.remove(q.id);
                    record(&mut self.store, &AskOutcome::Sent(created), now);
                    self.fetch_due = true;
                    self.flush_failures = 0;
                    self.last_error = None;
                }
                Err(e) => {
                    report.saw(&Err(e.clone()));
                    match AskOutcome::from_error(&e) {
                        // The server answered: that is the request's outcome; it is not kept.
                        Some(out) => {
                            let _ = self.store.remove(q.id);
                            record(&mut self.store, &out, now);
                            if out == AskOutcome::Revoked {
                                break;
                            }
                        }
                        None => {
                            self.flush_failures = self.flush_failures.saturating_add(1);
                            let wait = Duration::from_secs(15u64 << self.flush_failures.min(6))
                                .min(MAX_FLUSH_BACKOFF);
                            self.next_flush = mono + wait;
                            self.last_error = Some(error_code(&e));
                            break;
                        }
                    }
                }
            }
        }
        self.reload();
    }

    fn fetch(&mut self, api: &ApiClient, mono: Duration) -> Result<(), ApiError> {
        self.fetch_due = false;
        self.next_poll = mono + POLL_INTERVAL;
        match api.device_requests(self.etag.as_deref()) {
            Ok(Some((list, etag))) => {
                if let Err(e) = self.store.set_answers(&list, etag.as_deref()) {
                    log::warn!("{e}");
                }
                self.list = Some(list);
                self.etag = etag;
                self.last_error = None;
                Ok(())
            }
            Ok(None) => Ok(()),
            Err(e) => {
                self.last_error = Some(error_code(&e));
                Err(e)
            }
        }
    }

    /// The status in `lang`.
    pub fn status(&self, lang: Lang) -> RequestsStatus {
        let latest = self.list.as_ref().and_then(|l| l.items.first()).map(|i| {
            // When it last changed: answered, else asked.
            let changed = i
                .answered_at
                .as_deref()
                .and_then(crate::ts::parse)
                .unwrap_or(i.created_at);
            (changed, answer_status(i, lang))
        });
        // What to show: waiting to be sent; else a refusal newer than the newest request's last
        // change; else the newest request's state; else the last ask.
        let message = if self.pending > 0 {
            Some(lang.messages().ask_offline.to_owned())
        } else {
            match (&latest, &self.last_ask) {
                (Some((created, _)), Some(a)) if a.at > *created && a.code != "sent" => {
                    Some(AskOutcome::message_for_code(&a.code, lang).to_owned())
                }
                (Some((_, l)), _) => Some(l.message.clone()),
                (None, Some(a)) => Some(AskOutcome::message_for_code(&a.code, lang).to_owned()),
                (None, None) => None,
            }
        };
        RequestsStatus {
            pending: self.pending,
            message,
            last_ask: self.last_ask.clone(),
            latest: latest.map(|(_, l)| l),
            last_error: self.last_error.clone(),
        }
    }
}

fn error_code(e: &ApiError) -> String {
    match e {
        ApiError::Transport(_) => "offline".into(),
        ApiError::Http { status, code } => code.clone().unwrap_or_else(|| format!("http_{status}")),
        other => other.code().unwrap_or("error").to_owned(),
    }
}

#[cfg(test)]
mod tests;
