//! The minimal `usage.v1` producer of a child's computer (OK-117; FR-42, FR-5, FR-6, FR-77;
//! architecture §5.4; ADR-0007).
//!
//! **What is collected.** Only the foreground application while one is in front (a locked
//! screen is not screen time), and — for the **detail tier only** — the registrable domain the
//! browser extension reports for the active tab. Per local day (in the child's profile
//! timezone, on trusted time) the device keeps milliseconds per app and per domain, nothing
//! else: no window title, no path, no URL, no input counts. A protected app or domain (FR-77,
//! from the signed document) is not counted at all, not even in the total.
//!
//! **What is sent** (`POST /v1/device/usage`, every 5 minutes and on reconnect): a snapshot of
//! each local day not yet acknowledged, at most 8 days back, with `total_minutes` and
//! `categories` for every tier, plus `apps` (and `sites`) for the detail tier. A category-tier
//! (teen) payload has no `apps`, `sites` or `videos` key at all (FR-5): the tier comes from the
//! signed `child.tier`. Categories come from the [`CategoryMap`]; the device holds no signed
//! category map yet (E2), so until then every minute is `other` and the server fills each
//! app's category from its own map (architecture §5.4 rule 7).
//!
//! **How answers are handled** (`USAGE_ERROR_CLASSES` of the contract, AC3, AC5):
//! * 200: each day is acknowledged; `rejected_days` are dropped for good and `rejected_items`
//!   need nothing (the rest of their day was stored);
//! * 5xx, 429, 408, a timeout or no network: retry with exponential backoff, 30 s to 15 min,
//!   with jitter;
//! * 403 `consent_required`: hold (the days are kept, ≤ 8 days) until the next 200 heartbeat;
//! * 413 `payload_too_large`: one day per request (one a minute: the route's limit); a single
//!   day still too large is dropped;
//! * 400: the days of that batch are dropped as sent; a day is tried at most 3 times;
//! * 401 `device_revoked`: uploads stop and the store is cleared.
//!
//! **Storage** (`usage.sqlite` in the service's data directory): the per-day counters, the
//! acknowledgement state and the per-device `seq`, which is raised and persisted before every
//! upload so it never goes back (counsel F4).

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::time::Duration;

use chrono::{DateTime, NaiveDate, TimeDelta, Utc};
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::api::{ApiClient, ApiError};
use crate::contract::{self, check, join, Validate};
use crate::platform::ForegroundAppInfo;

/// The minor of `usage.v1` this agent sends (≤ the server's `accepts["usage.v1"]`).
pub const USAGE_V1_MINOR: u32 = 0;
/// Days are sent up to this many days before the child's local today (the server's window).
pub const USAGE_DAYS_BACK: i64 = 8;
/// A day refused with a 400 is tried at most this many times (AC3).
pub const MAX_ATTEMPTS: i64 = 3;
/// The contract's caps (`USAGE_LIMITS`).
pub const MAX_DAYS_PER_REQUEST: usize = 9;
/// Items across one request.
pub const MAX_ITEMS_PER_REQUEST: usize = 5000;
/// Apps per day.
pub const MAX_APPS_PER_DAY: usize = 300;
/// Sites per day.
pub const MAX_SITES_PER_DAY: usize = 500;
/// A gap between two samples longer than this (sleep, a stalled loop) is not screen time.
pub const MAX_SAMPLE_GAP: Duration = Duration::from_secs(5);
/// Minutes in a day: the contract's cap on every minutes value.
pub const MAX_MINUTES: u32 = 1440;

// ───────────────────────────── wire types (`usage.v1`) ─────────────────────────────────────

/// The product categories (`PRODUCT_CATEGORIES` in `visibility.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(missing_docs)]
pub enum Category {
    Social,
    Video,
    Games,
    School,
    Creativity,
    Communication,
    Browsing,
    Other,
}

/// `{category, minutes}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CategoryMinutes {
    /// The category.
    pub category: Category,
    /// Minutes that day.
    pub minutes: u32,
}

/// A detail-tier app row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AppMinutes {
    /// The canonical app id.
    pub app_id: String,
    /// Its display name (1–200 characters).
    pub name: String,
    /// When the device knows it; else the server fills it from its category map.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<Category>,
    /// Minutes that day.
    pub minutes: u32,
}

/// A detail-tier site row: a registrable domain, never a URL (FR-6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SiteMinutes {
    /// The canonical registrable domain.
    pub domain: String,
    /// When the device knows it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<Category>,
    /// Minutes, or `null` where the platform can't measure them (Android, Q-15).
    #[serde(default)]
    pub minutes: Option<u32>,
    /// Visits that day.
    pub visits: u32,
}

/// A detail-tier YouTube title (only where the region's title flag is on). Never produced by
/// this agent yet; part of the contract.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VideoView {
    /// The title (cleaned and cut to 200 code points by the server).
    pub title: String,
    /// When known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<Category>,
    /// Minutes watched.
    pub minutes: u32,
    /// When it started (RFC 3339).
    pub started_at: String,
}

/// What a blocked attempt was.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(missing_docs)]
pub enum BlockedKind {
    Site,
    App,
}

/// Blocked attempts (E2): a teen's device sends no target.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BlockedAttempt {
    /// Site or app.
    pub kind: BlockedKind,
    /// A domain for a site, an app id for an app; never for the category tier.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// How many.
    pub count: u32,
}

/// A limit crossing by rule reference (alerts are OK-133).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LimitEvent {
    /// The rule kind (`app_limit`…).
    pub rule: String,
    /// Its index in the signed rules.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule_index: Option<u32>,
    /// The signed revision it belongs to.
    pub revision: u64,
    /// When.
    pub at: String,
    /// Detail tier only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
    /// Detail tier only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
}

/// A threshold event (iOS, FR-70).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ThresholdEvent {
    /// `budget_75`…
    pub event: String,
    /// When.
    pub at: String,
}

/// One local day of one device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UsageDayV1 {
    /// The child's local date (profile timezone).
    pub local_date: String,
    /// Screen time that day on this device, protected time excluded.
    pub total_minutes: u32,
    /// Every tier.
    #[serde(default)]
    pub categories: Vec<CategoryMinutes>,
    /// Detail tier only: absent (not empty) for the category tier.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub apps: Option<Vec<AppMinutes>>,
    /// Detail tier only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sites: Option<Vec<SiteMinutes>>,
    /// Detail tier, title flag on (not produced yet).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub videos: Option<Vec<VideoView>>,
    /// Blocked attempts (E2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked: Option<Vec<BlockedAttempt>>,
    /// Limit events (E2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit_events: Option<Vec<LimitEvent>>,
    /// Threshold events (iOS).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub threshold_events: Option<Vec<ThresholdEvent>>,
    /// iOS DeviceActivity thresholds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ios_thresholds: Option<Vec<ThresholdEvent>>,
}

/// `POST /v1/device/usage`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UsageV1 {
    /// Always `usage.v1`.
    pub schema: String,
    /// The additive minor (0).
    #[serde(default)]
    pub minor: u32,
    /// Per-device, monotonic, persisted (counsel F4).
    pub seq: u64,
    /// When it was sent (RFC 3339).
    pub sent_at: String,
    /// 1–9 days, each date at most once.
    pub days: Vec<UsageDayV1>,
}

/// A day the server did not store.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RejectedDay {
    /// Its date.
    pub local_date: String,
    /// `date_window` or `stale_snapshot`.
    pub code: String,
}

/// An item dropped alone (path only, never the value).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RejectedItem {
    /// `days.0.apps.3`.
    pub path: String,
    /// `invalid_item` or `future_start`.
    pub code: String,
}

/// Rows stored, by kind.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[allow(missing_docs)]
pub struct StoredCounts {
    pub categories: u32,
    pub apps: u32,
    pub sites: u32,
    pub videos: u32,
    pub blocked: u32,
}

/// The 200 answer (unknown fields are ignored).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsageResponse {
    /// Days stored.
    pub accepted_days: u32,
    /// Days not stored.
    #[serde(default)]
    pub rejected_days: Vec<RejectedDay>,
    /// Items dropped alone.
    #[serde(default)]
    pub rejected_items: Vec<RejectedItem>,
    /// Rows stored.
    #[serde(default)]
    pub stored: StoredCounts,
    /// The server clock.
    #[serde(default, with = "crate::ts::option")]
    pub server_time: Option<DateTime<Utc>>,
}

fn validate_list<T>(
    list: &Option<Vec<T>>,
    path: &str,
    max: usize,
    f: impl Fn(&T, &str) -> Result<(), contract::ContractError>,
) -> Result<(), contract::ContractError> {
    if let Some(items) = list {
        check(items.len() <= max, path, "too many items")?;
        for (i, it) in items.iter().enumerate() {
            f(it, &join(path, i))?;
        }
    }
    Ok(())
}

fn short(s: &str, max: usize) -> bool {
    contract::chars(s) <= max
}

impl UsageDayV1 {
    fn validate_at(&self, p: &str) -> Result<(), contract::ContractError> {
        check(
            contract::is_iso_date(&self.local_date),
            join(p, "local_date"),
            "a date",
        )?;
        check(
            self.categories.len() <= 8,
            join(p, "categories"),
            "too many items",
        )?;
        validate_list(&self.apps, &join(p, "apps"), MAX_APPS_PER_DAY, |a, q| {
            check(
                contract::normalize_app_id(&a.app_id).is_some(),
                join(q, "app_id"),
                "an app id",
            )?;
            check(
                !a.name.is_empty() && short(&a.name, 200),
                join(q, "name"),
                "1 to 200 characters",
            )
        })?;
        validate_list(&self.sites, &join(p, "sites"), MAX_SITES_PER_DAY, |s, q| {
            check(
                contract::normalize_domain(&s.domain).is_some(),
                join(q, "domain"),
                "a registrable domain",
            )?;
            check(s.visits <= 100_000, join(q, "visits"), "at most 100000")
        })?;
        validate_list(&self.videos, &join(p, "videos"), 100, |v, q| {
            check(
                v.title.len() <= 4000 && !contract::clean_title(&v.title).is_empty(),
                join(q, "title"),
                "a title",
            )?;
            check(
                contract::is_iso_datetime(&v.started_at),
                join(q, "started_at"),
                "a date-time",
            )
        })?;
        validate_list(&self.blocked, &join(p, "blocked"), 300, |b, q| {
            check(b.count <= 100_000, join(q, "count"), "at most 100000")?;
            match (&b.target, b.kind) {
                (None, _) => Ok(()),
                (Some(t), BlockedKind::Site) => check(
                    t.len() <= 300 && contract::normalize_domain(t).is_some(),
                    join(q, "target"),
                    "a registrable domain",
                ),
                (Some(t), BlockedKind::App) => check(
                    t.len() <= 300 && contract::normalize_app_id(t).is_some(),
                    join(q, "target"),
                    "an app id",
                ),
            }
        })?;
        validate_list(&self.limit_events, &join(p, "limit_events"), 200, |e, q| {
            check(short(&e.rule, 40), join(q, "rule"), "at most 40 characters")?;
            check(
                e.rule_index.is_none_or(|i| i <= 1000),
                join(q, "rule_index"),
                "at most 1000",
            )?;
            check(
                contract::is_iso_datetime(&e.at),
                join(q, "at"),
                "a date-time",
            )?;
            check(
                e.app_id
                    .as_deref()
                    .is_none_or(|a| contract::normalize_app_id(a).is_some()),
                join(q, "app_id"),
                "an app id",
            )?;
            check(
                e.domain
                    .as_deref()
                    .is_none_or(|d| contract::normalize_domain(d).is_some()),
                join(q, "domain"),
                "a registrable domain",
            )
        })?;
        let threshold = |e: &ThresholdEvent, q: &str| {
            check(
                short(&e.event, 40),
                join(q, "event"),
                "at most 40 characters",
            )?;
            check(
                contract::is_iso_datetime(&e.at),
                join(q, "at"),
                "a date-time",
            )
        };
        validate_list(
            &self.threshold_events,
            &join(p, "threshold_events"),
            50,
            threshold,
        )?;
        validate_list(
            &self.ios_thresholds,
            &join(p, "ios_thresholds"),
            50,
            threshold,
        )
    }
}

impl Validate for UsageV1 {
    fn validate(&self) -> Result<(), contract::ContractError> {
        check(self.schema == "usage.v1", "schema", "usage.v1")?;
        check(
            (1..=(1u64 << 53) - 1).contains(&self.seq),
            "seq",
            "a positive integer",
        )?;
        check(
            contract::is_iso_datetime(&self.sent_at),
            "sent_at",
            "a date-time",
        )?;
        check(
            (1..=MAX_DAYS_PER_REQUEST).contains(&self.days.len()),
            "days",
            "1 to 9 days",
        )?;
        let mut seen = std::collections::HashSet::new();
        check(
            self.days.iter().all(|d| seen.insert(d.local_date.as_str())),
            "days",
            "each local_date at most once",
        )?;
        for (i, d) in self.days.iter().enumerate() {
            d.validate_at(&join("days", i))?;
        }
        Ok(())
    }
}

// ───────────────────────────── tier, map, protected ──────────────────────────────────────

/// The visibility tier from the signed `child.tier` (FR-5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tier {
    /// Under 13: apps and sites with minutes.
    Detail,
    /// A teen: total and category minutes only.
    Category,
}

impl Tier {
    /// `detail` → [`Tier::Detail`]; anything else (`category`, an unknown value) → the tier
    /// with the fewest details.
    pub fn from_signed(s: &str) -> Self {
        if s == "detail" {
            Tier::Detail
        } else {
            Tier::Category
        }
    }
}

/// App and domain → category. Empty until the device holds a signed category map (E2): then
/// every minute is `other` on the device and the server categorises the apps it stores.
#[derive(Debug, Clone, Default)]
pub struct CategoryMap {
    apps: HashMap<String, Category>,
    domains: HashMap<String, Category>,
}

impl CategoryMap {
    /// Adds an app (canonical id).
    pub fn insert_app(&mut self, app_id: &str, c: Category) {
        self.apps.insert(app_id.to_owned(), c);
    }
    /// Adds a domain (canonical).
    pub fn insert_domain(&mut self, domain: &str, c: Category) {
        self.domains.insert(domain.to_owned(), c);
    }
    /// The app's category, if mapped.
    pub fn app(&self, app_id: &str) -> Option<Category> {
        self.apps.get(app_id).copied()
    }
    /// The domain's category, if mapped.
    pub fn domain(&self, domain: &str) -> Option<Category> {
        self.domains.get(domain).copied()
    }
}

/// The protected resources of the signed document (FR-77): never counted or reported.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Protected {
    /// Registrable domains; a subdomain is protected too.
    pub domains: Vec<String>,
    /// App ids.
    pub apps: Vec<String>,
}

impl Protected {
    /// Whether `domain` (canonical) is or is under a protected domain.
    pub fn domain(&self, domain: &str) -> bool {
        self.domains.iter().any(|p| {
            let p = p.trim().trim_end_matches('.').to_ascii_lowercase();
            !p.is_empty() && (domain == p || domain.ends_with(&format!(".{p}")))
        })
    }
    /// Whether `app_id` (canonical) is protected.
    pub fn app(&self, app_id: &str) -> bool {
        self.apps
            .iter()
            .any(|p| contract::normalize_app_id(p).as_deref() == Some(app_id))
    }
}

// ───────────────────────────── the store (SQLite) ────────────────────────────────────────

/// Store failure.
#[derive(Debug, thiserror::Error)]
pub enum UsageError {
    /// SQLite.
    #[error("usage store: {0}")]
    Db(#[from] rusqlite::Error),
}

/// One stored day, as counted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DayUsage {
    /// The child's local date.
    pub date: NaiveDate,
    /// Raised on every change; acknowledged up to `sent_version`.
    pub version: i64,
    /// Screen time, protected time excluded.
    pub total_ms: i64,
    /// `(app_id, name, ms)`; an app whose id has no canonical form counts in the total only.
    pub apps: Vec<(String, String, i64)>,
    /// `(domain, ms, visits)`.
    pub sites: Vec<(String, i64, i64)>,
}

/// The per-day counters, their acknowledgement state and the `seq`, in one SQLite file.
pub struct UsageStore {
    conn: Connection,
}

impl std::fmt::Debug for UsageStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UsageStore").finish_non_exhaustive()
    }
}

fn date_key(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

impl UsageStore {
    /// Opens (or creates) the store at `path`.
    pub fn open(path: &Path) -> Result<Self, UsageError> {
        Self::init(Connection::open(path)?)
    }

    /// A store in memory (tests).
    pub fn in_memory() -> Result<Self, UsageError> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self, UsageError> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS days (
               local_date TEXT PRIMARY KEY, total_ms INTEGER NOT NULL DEFAULT 0,
               version INTEGER NOT NULL DEFAULT 0, sent_version INTEGER NOT NULL DEFAULT 0,
               attempts INTEGER NOT NULL DEFAULT 0, dropped INTEGER NOT NULL DEFAULT 0);
             CREATE TABLE IF NOT EXISTS apps (
               local_date TEXT NOT NULL, app_id TEXT NOT NULL, name TEXT NOT NULL,
               ms INTEGER NOT NULL, PRIMARY KEY (local_date, app_id));
             CREATE TABLE IF NOT EXISTS sites (
               local_date TEXT NOT NULL, domain TEXT NOT NULL, ms INTEGER NOT NULL,
               visits INTEGER NOT NULL, PRIMARY KEY (local_date, domain));",
        )?;
        Ok(Self { conn })
    }

    /// Adds counted time to a day (one transaction).
    pub fn add(&mut self, date: NaiveDate, delta: &DayDelta) -> Result<(), UsageError> {
        let d = date_key(date);
        let tx = self.conn.transaction()?;
        tx.execute(
            "INSERT INTO days (local_date, total_ms, version) VALUES (?1, ?2, 1)
             ON CONFLICT (local_date) DO UPDATE SET total_ms = total_ms + ?2, version = version + 1",
            params![d, delta.total_ms],
        )?;
        for (id, (name, ms)) in &delta.apps {
            tx.execute(
                "INSERT INTO apps (local_date, app_id, name, ms) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (local_date, app_id) DO UPDATE SET ms = ms + ?4, name = ?3",
                params![d, id, name, ms],
            )?;
        }
        for (domain, (ms, visits)) in &delta.sites {
            tx.execute(
                "INSERT INTO sites (local_date, domain, ms, visits) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (local_date, domain) DO UPDATE SET ms = ms + ?3, visits = visits + ?4",
                params![d, domain, ms, visits],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Days changed since their last acknowledgement, not dropped, within 8 days of `today`,
    /// oldest first. Older days are deleted first.
    pub fn pending(&mut self, today: NaiveDate) -> Result<Vec<DayUsage>, UsageError> {
        self.prune(today)?;
        let mut stmt = self.conn.prepare(
            "SELECT local_date, version, total_ms FROM days
             WHERE version > sent_version AND dropped = 0 AND local_date <= ?1 ORDER BY local_date",
        )?;
        let rows: Vec<(String, i64, i64)> = stmt
            .query_map(params![date_key(today)], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })?
            .collect::<Result<_, _>>()?;
        drop(stmt);
        let mut out = Vec::with_capacity(rows.len());
        for (d, version, total_ms) in rows {
            let Ok(date) = NaiveDate::parse_from_str(&d, "%Y-%m-%d") else {
                continue;
            };
            let apps = self
                .conn
                .prepare("SELECT app_id, name, ms FROM apps WHERE local_date = ?1")?
                .query_map(params![d], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect::<Result<_, _>>()?;
            let sites = self
                .conn
                .prepare("SELECT domain, ms, visits FROM sites WHERE local_date = ?1")?
                .query_map(params![d], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect::<Result<_, _>>()?;
            out.push(DayUsage {
                date,
                version,
                total_ms,
                apps,
                sites,
            });
        }
        Ok(out)
    }

    /// The screen time counted on `date` (stored minutes, protected time excluded).
    pub fn day_total_ms(&self, date: NaiveDate) -> Result<i64, UsageError> {
        Ok(self
            .conn
            .query_row(
                "SELECT total_ms FROM days WHERE local_date = ?1",
                params![date_key(date)],
                |r| r.get::<_, i64>(0),
            )
            .optional()?
            .unwrap_or(0))
    }

    /// How many days wait to be sent.
    pub fn pending_count(&self) -> Result<u64, UsageError> {
        Ok(self.conn.query_row(
            "SELECT count(*) FROM days WHERE version > sent_version AND dropped = 0",
            [],
            |r| r.get::<_, i64>(0),
        )? as u64)
    }

    /// Raises the `seq` and persists it before it is used: it never goes back.
    pub fn next_seq(&mut self) -> Result<u64, UsageError> {
        let tx = self.conn.transaction()?;
        let cur: i64 = tx
            .query_row("SELECT value FROM meta WHERE key = 'seq'", [], |r| r.get(0))
            .optional()?
            .unwrap_or(0);
        let next = cur + 1;
        tx.execute(
            "INSERT INTO meta (key, value) VALUES ('seq', ?1)
             ON CONFLICT (key) DO UPDATE SET value = ?1",
            params![next],
        )?;
        tx.commit()?;
        Ok(next as u64)
    }

    /// The last `seq` used (0 before the first upload).
    pub fn seq(&self) -> Result<u64, UsageError> {
        Ok(self
            .conn
            .query_row("SELECT value FROM meta WHERE key = 'seq'", [], |r| {
                r.get::<_, i64>(0)
            })
            .optional()?
            .unwrap_or(0) as u64)
    }

    /// The day's snapshot at `version` was stored (or refused as stale).
    pub fn acknowledge(&mut self, date: NaiveDate, version: i64) -> Result<(), UsageError> {
        self.conn.execute(
            "UPDATE days SET sent_version = max(sent_version, ?2), attempts = 0 WHERE local_date = ?1",
            params![date_key(date), version],
        )?;
        Ok(())
    }

    /// The day is never sent again (`date_window`, a single-day 413).
    pub fn drop_day(&mut self, date: NaiveDate) -> Result<(), UsageError> {
        self.conn.execute(
            "UPDATE days SET dropped = 1 WHERE local_date = ?1",
            params![date_key(date)],
        )?;
        Ok(())
    }

    /// A 400 for the day's snapshot at `version`: not resent as is; dropped after 3 attempts.
    pub fn refused(&mut self, date: NaiveDate, version: i64) -> Result<(), UsageError> {
        self.conn.execute(
            "UPDATE days SET sent_version = max(sent_version, ?2), attempts = attempts + 1,
               dropped = CASE WHEN attempts + 1 >= ?3 THEN 1 ELSE dropped END
             WHERE local_date = ?1",
            params![date_key(date), version, MAX_ATTEMPTS],
        )?;
        Ok(())
    }

    /// Deletes every day (401 `device_revoked`: the outbox is cleared). The `seq` stays.
    pub fn clear(&mut self) -> Result<(), UsageError> {
        self.conn
            .execute_batch("DELETE FROM apps; DELETE FROM sites; DELETE FROM days;")?;
        Ok(())
    }

    /// Deletes days more than 8 days before `today`.
    pub fn prune(&mut self, today: NaiveDate) -> Result<(), UsageError> {
        let oldest = date_key(today - TimeDelta::days(USAGE_DAYS_BACK));
        for t in ["apps", "sites", "days"] {
            self.conn.execute(
                &format!("DELETE FROM {t} WHERE local_date < ?1"),
                params![oldest],
            )?;
        }
        Ok(())
    }
}

// ───────────────────────────── recording ─────────────────────────────────────────────────

/// Time counted for one day since the last flush.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DayDelta {
    /// Screen time.
    pub total_ms: i64,
    /// `app_id → (name, ms)`.
    pub apps: BTreeMap<String, (String, i64)>,
    /// `domain → (ms, visits)`.
    pub sites: BTreeMap<String, (i64, i64)>,
}

/// Turns foreground samples into per-day counters, in memory until flushed.
#[derive(Debug, Default)]
pub struct UsageRecorder {
    last: Option<Duration>,
    last_domain: Option<String>,
    buffer: BTreeMap<NaiveDate, DayDelta>,
    last_flush: Option<Duration>,
}

fn app_name(a: &ForegroundAppInfo) -> String {
    let n = crate::apps::sanitize(&a.app_name);
    let n = if n.is_empty() {
        crate::apps::sanitize(&a.app_identifier)
    } else {
        n
    };
    n.chars().take(200).collect()
}

impl UsageRecorder {
    /// Credits the monotonic time since the previous sample (when ≤ [`MAX_SAMPLE_GAP`]) to `app`
    /// on `date`. Nothing is counted without an app in front, without a date (no signed
    /// document yet) or for a protected app or domain.
    pub fn sample(
        &mut self,
        mono: Duration,
        date: Option<NaiveDate>,
        app: Option<&ForegroundAppInfo>,
        domain: Option<&str>,
        protected: &Protected,
    ) {
        let elapsed = self.last.map(|l| mono.saturating_sub(l));
        self.last = Some(mono);
        let ms = match elapsed {
            Some(e) if e <= MAX_SAMPLE_GAP => e.as_millis() as i64,
            _ => 0,
        };
        let (Some(date), Some(app)) = (date, app) else {
            self.last_domain = None;
            return;
        };
        let app_id = contract::normalize_app_id(&crate::apps::sanitize(&app.app_identifier));
        if app_id.as_deref().is_some_and(|id| protected.app(id)) {
            self.last_domain = None;
            return;
        }
        let domain = domain.and_then(contract::normalize_domain);
        if domain.as_deref().is_some_and(|d| protected.domain(d)) {
            self.last_domain = None;
            return;
        }
        let new_visit = domain.is_some() && domain != self.last_domain;
        self.last_domain = domain.clone();
        let day = self.buffer.entry(date).or_default();
        day.total_ms += ms;
        if let Some(id) = app_id {
            let e = day.apps.entry(id).or_insert_with(|| (app_name(app), 0));
            e.1 += ms;
        }
        if let Some(d) = domain {
            let e = day.sites.entry(d).or_insert((0, 0));
            e.0 += ms;
            e.1 += i64::from(new_visit);
        }
    }

    /// Whether a minute passed since the last flush.
    pub fn flush_due(&self, mono: Duration) -> bool {
        !self.buffer.is_empty()
            && self
                .last_flush
                .is_none_or(|t| mono.saturating_sub(t) >= Duration::from_secs(60))
    }

    /// Writes what was counted to the store.
    pub fn flush(&mut self, mono: Duration, store: &mut UsageStore) -> Result<(), UsageError> {
        self.last_flush = Some(mono);
        for (date, delta) in std::mem::take(&mut self.buffer) {
            if delta.total_ms == 0 && delta.sites.values().all(|s| s.1 == 0) {
                continue;
            }
            store.add(date, &delta)?;
        }
        Ok(())
    }
}

// ───────────────────────────── building a payload ────────────────────────────────────────

/// Milliseconds → whole minutes (nearest), at most a day.
pub fn minutes(ms: i64) -> u32 {
    (((ms.max(0) + 30_000) / 60_000) as u32).min(MAX_MINUTES)
}

/// One stored day as `usage.v1` for `tier`: the category tier gets no `apps`, `sites` or
/// `videos` key at all (FR-5).
pub fn build_day(d: &DayUsage, tier: Tier, map: &CategoryMap) -> UsageDayV1 {
    let mut by_cat: BTreeMap<Category, i64> = BTreeMap::new();
    let mut counted = 0i64;
    for (id, _, ms) in &d.apps {
        *by_cat
            .entry(map.app(id).unwrap_or(Category::Other))
            .or_default() += ms;
        counted += ms;
    }
    // Time of apps without a canonical id is in the total only.
    if d.total_ms > counted {
        *by_cat.entry(Category::Other).or_default() += d.total_ms - counted;
    }
    let mut categories: Vec<CategoryMinutes> = by_cat
        .into_iter()
        .map(|(category, ms)| CategoryMinutes {
            category,
            minutes: minutes(ms),
        })
        .filter(|c| c.minutes > 0)
        .collect();
    categories.sort_by(|a, b| b.minutes.cmp(&a.minutes).then(a.category.cmp(&b.category)));

    let (apps, sites) = match tier {
        Tier::Category => (None, None),
        Tier::Detail => {
            let mut apps: Vec<AppMinutes> = d
                .apps
                .iter()
                .map(|(id, name, ms)| AppMinutes {
                    app_id: id.clone(),
                    name: name.clone(),
                    category: map.app(id),
                    minutes: minutes(*ms),
                })
                .filter(|a| a.minutes > 0 && !a.name.is_empty())
                .collect();
            apps.sort_by(|a, b| b.minutes.cmp(&a.minutes).then(a.app_id.cmp(&b.app_id)));
            apps.truncate(MAX_APPS_PER_DAY);
            let mut sites: Vec<SiteMinutes> = d
                .sites
                .iter()
                .map(|(domain, ms, visits)| SiteMinutes {
                    domain: domain.clone(),
                    category: map.domain(domain),
                    minutes: Some(minutes(*ms)),
                    visits: (*visits).clamp(0, 100_000) as u32,
                })
                .filter(|s| s.visits > 0 || s.minutes.unwrap_or(0) > 0)
                .collect();
            sites.sort_by(|a, b| b.minutes.cmp(&a.minutes).then(a.domain.cmp(&b.domain)));
            sites.truncate(MAX_SITES_PER_DAY);
            (Some(apps), Some(sites))
        }
    };
    UsageDayV1 {
        local_date: date_key(d.date),
        total_minutes: minutes(d.total_ms),
        categories,
        apps,
        sites,
        videos: None,
        blocked: None,
        limit_events: None,
        threshold_events: None,
        ios_thresholds: None,
    }
}

fn items(d: &UsageDayV1) -> usize {
    d.categories.len() + d.apps.as_ref().map_or(0, Vec::len) + d.sites.as_ref().map_or(0, Vec::len)
}

// ───────────────────────────── uploading ─────────────────────────────────────────────────

/// Timers of the uploader.
#[derive(Debug, Clone)]
pub struct UsageConfig {
    /// Between uploads (5 minutes).
    pub interval: Duration,
    /// The first retry after a failure (30 s).
    pub backoff_min: Duration,
    /// The longest retry wait (15 minutes).
    pub backoff_max: Duration,
    /// Between requests while splitting (the route takes 1 a minute).
    pub split_interval: Duration,
}

impl Default for UsageConfig {
    fn default() -> Self {
        Self {
            interval: Duration::from_secs(300),
            backoff_min: Duration::from_secs(30),
            backoff_max: Duration::from_secs(900),
            split_interval: Duration::from_secs(61),
        }
    }
}

/// What one [`UsageUploader::upload`] did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadOutcome {
    /// Nothing to send (or stopped, or held).
    Nothing,
    /// A 200.
    Sent,
    /// A retryable failure: backing off.
    Retry,
    /// 403 `consent_required`: held until the next 200.
    Held,
    /// 413 for several days: one day per request from now on.
    Split,
    /// A 400 or a single-day 413: the batch's days were dropped as sent.
    Dropped,
    /// 401 `device_revoked`: stopped, store cleared.
    Revoked,
}

/// What `rd-agent status` shows about usage.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct UsageStatus {
    /// The last `seq` used.
    pub seq: u64,
    /// Days waiting to be sent.
    pub pending_days: u64,
    /// Days the server stored, since start.
    pub accepted_days: u64,
    /// Days it refused (`rejected_days`), since start.
    pub rejected_days: u64,
    /// Items it dropped (`rejected_items`), since start.
    pub rejected_items: u64,
    /// Days dropped after a 400 or a 413, since start.
    pub dropped_days: u64,
    /// Held by 403 `consent_required`.
    pub held: bool,
    /// The last failure (a code, never a body).
    pub last_error: Option<String>,
}

/// Records usage and sends it.
pub struct UsageUploader {
    cfg: UsageConfig,
    store: UsageStore,
    recorder: UsageRecorder,
    rng: StdRng,
    next_upload: Duration,
    failures: u32,
    held: bool,
    split: bool,
    stopped: bool,
    status: UsageStatus,
}

impl std::fmt::Debug for UsageUploader {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UsageUploader")
            .field("held", &self.held)
            .field("stopped", &self.stopped)
            .finish_non_exhaustive()
    }
}

impl UsageUploader {
    /// An uploader around `store`; the first upload is due at once (start-up counts as a
    /// reconnect: days left from the last run go out).
    pub fn new(store: UsageStore, cfg: UsageConfig, seed: u64, now: Duration) -> Self {
        Self {
            cfg,
            store,
            recorder: UsageRecorder::default(),
            rng: StdRng::seed_from_u64(seed),
            next_upload: now,
            failures: 0,
            held: false,
            split: false,
            stopped: false,
            status: UsageStatus::default(),
        }
    }

    /// One foreground sample (see [`UsageRecorder::sample`]); flushed to the store each minute.
    pub fn record(
        &mut self,
        mono: Duration,
        date: Option<NaiveDate>,
        app: Option<&ForegroundAppInfo>,
        domain: Option<&str>,
        protected: &Protected,
    ) {
        if self.stopped {
            return;
        }
        self.recorder.sample(mono, date, app, domain, protected);
        if self.recorder.flush_due(mono) {
            self.flush(mono);
        }
    }

    /// Writes the counters to the store now (each minute, and before stopping).
    pub fn flush(&mut self, mono: Duration) {
        if let Err(e) = self.recorder.flush(mono, &mut self.store) {
            log::error!("usage: {e}");
        }
    }

    /// An upload is due (on the 5-minute timer, after a backoff, or at once after a reconnect).
    pub fn due(&self, mono: Duration) -> bool {
        !self.stopped && !self.held && mono >= self.next_upload
    }

    /// Back online: upload now (unless held for consent or stopped).
    pub fn reconnected(&mut self, mono: Duration) {
        self.next_upload = mono;
    }

    /// A 200 heartbeat: a consent hold ends and the held days go now.
    pub fn heartbeat_ok(&mut self, mono: Duration) {
        if self.held {
            self.held = false;
            self.next_upload = mono;
        }
    }

    /// 401 `device_revoked` seen elsewhere: stop and clear.
    pub fn revoked(&mut self) {
        self.stopped = true;
        self.recorder = UsageRecorder::default();
        if let Err(e) = self.store.clear() {
            log::error!("usage: {e}");
        }
    }

    /// Whole minutes counted on this computer on `date` (what was flushed to the store).
    pub fn used_minutes(&self, date: NaiveDate) -> Option<u32> {
        self.store
            .day_total_ms(date)
            .ok()
            .map(|ms| u32::try_from(ms.max(0) / 60_000).unwrap_or(u32::MAX))
    }

    /// What `rd-agent status` shows.
    pub fn status(&self) -> UsageStatus {
        UsageStatus {
            seq: self.store.seq().unwrap_or(0),
            pending_days: self.store.pending_count().unwrap_or(0),
            held: self.held,
            ..self.status.clone()
        }
    }

    fn backoff(&mut self, mono: Duration) {
        self.failures = self.failures.saturating_add(1);
        let base = self
            .cfg
            .backoff_min
            .saturating_mul(1u32 << (self.failures - 1).min(10));
        let jitter: f64 = self.rng.gen_range(0.8..1.2);
        let wait = base.mul_f64(jitter).min(self.cfg.backoff_max);
        self.next_upload = mono + wait;
    }

    /// Sends the pending days now (the caller checks [`Self::due`]): the days of `today` and
    /// up to 8 days before, shaped for `tier`, under a newly raised `seq`.
    pub fn upload(
        &mut self,
        api: &ApiClient,
        mono: Duration,
        today: NaiveDate,
        tier: Tier,
        map: &CategoryMap,
        sent_at: DateTime<Utc>,
    ) -> UploadOutcome {
        if self.stopped || self.held {
            return UploadOutcome::Nothing;
        }
        self.flush(mono);
        let pending = match self.store.pending(today) {
            Ok(p) => p,
            Err(e) => {
                log::error!("usage: {e}");
                return UploadOutcome::Nothing;
            }
        };
        let earliest = today - TimeDelta::days(USAGE_DAYS_BACK);
        let mut batch: Vec<(&DayUsage, UsageDayV1)> = Vec::new();
        let mut n_items = 0;
        let max_days = if self.split { 1 } else { MAX_DAYS_PER_REQUEST };
        for d in pending.iter().filter(|d| d.date >= earliest) {
            let day = build_day(d, tier, map);
            let k = items(&day);
            if batch.len() >= max_days || (!batch.is_empty() && n_items + k > MAX_ITEMS_PER_REQUEST)
            {
                break;
            }
            n_items += k;
            batch.push((d, day));
        }
        if batch.is_empty() {
            self.split = false;
            self.next_upload = mono + self.cfg.interval;
            return UploadOutcome::Nothing;
        }
        let seq = match self.store.next_seq() {
            Ok(s) => s,
            Err(e) => {
                log::error!("usage: {e}");
                return UploadOutcome::Nothing;
            }
        };
        let body = UsageV1 {
            schema: "usage.v1".into(),
            minor: USAGE_V1_MINOR,
            seq,
            sent_at: crate::ts::format(&crate::ts::to_millis(sent_at)),
            days: batch.iter().map(|(_, d)| d.clone()).collect(),
        };
        if let Err(e) = body.validate() {
            // A bug: never send what the contract refuses. The batch is dropped like a 400.
            log::error!("usage: built an invalid body at {}", e.path);
            return self.refused(&batch, mono, "invalid_body");
        }
        let r = api.post_usage(&body);
        let outcome = match r {
            Ok(resp) => {
                self.failures = 0;
                self.status.last_error = None;
                let rejected: HashMap<&str, &str> = resp
                    .rejected_days
                    .iter()
                    .map(|d| (d.local_date.as_str(), d.code.as_str()))
                    .collect();
                for (d, day) in &batch {
                    let res = match rejected.get(day.local_date.as_str()) {
                        // Older than (or equal to) what is stored: a newer snapshot follows.
                        Some(&"stale_snapshot") => self.store.acknowledge(d.date, d.version),
                        Some(_) => self.store.drop_day(d.date),
                        None => self.store.acknowledge(d.date, d.version),
                    };
                    if let Err(e) = res {
                        log::error!("usage: {e}");
                    }
                }
                self.status.accepted_days += u64::from(resp.accepted_days);
                self.status.rejected_days += resp.rejected_days.len() as u64;
                self.status.rejected_items += resp.rejected_items.len() as u64;
                if !resp.rejected_items.is_empty() {
                    let paths: Vec<&str> = resp
                        .rejected_items
                        .iter()
                        .map(|i| i.path.as_str())
                        .collect();
                    log::warn!("usage: items dropped by the server at {paths:?}");
                }
                UploadOutcome::Sent
            }
            Err(ApiError::DeviceRevoked) => {
                self.revoked();
                self.status.last_error = Some("device_revoked".into());
                return UploadOutcome::Revoked;
            }
            Err(ApiError::Http { status: 403, code })
                if code.as_deref() == Some("consent_required") =>
            {
                self.held = true;
                self.status.last_error = Some("consent_required".into());
                return UploadOutcome::Held;
            }
            Err(ApiError::Http { status: 413, .. }) => {
                if batch.len() > 1 {
                    self.split = true;
                    self.status.last_error = Some("payload_too_large".into());
                    self.next_upload = mono + self.cfg.split_interval;
                    return UploadOutcome::Split;
                }
                for (d, _) in &batch {
                    if let Err(e) = self.store.drop_day(d.date) {
                        log::error!("usage: {e}");
                    }
                }
                self.status.dropped_days += 1;
                self.status.last_error = Some("payload_too_large".into());
                UploadOutcome::Dropped
            }
            Err(ApiError::Http { status: 400, code }) => {
                let code = code.unwrap_or_else(|| "http_400".into());
                return self.refused(&batch, mono, &code);
            }
            Err(e) => {
                let code = e.code().map(str::to_owned).unwrap_or_else(|| match &e {
                    ApiError::Transport(_) => "offline".into(),
                    ApiError::Http { status, .. } => format!("http_{status}"),
                    _ => "error".into(),
                });
                log::debug!("usage upload failed ({e}); backing off");
                self.status.last_error = Some(code);
                self.backoff(mono);
                return UploadOutcome::Retry;
            }
        };
        self.next_upload = mono
            + if self.split {
                self.cfg.split_interval
            } else {
                self.cfg.interval
            };
        outcome
    }

    fn refused(
        &mut self,
        batch: &[(&DayUsage, UsageDayV1)],
        mono: Duration,
        code: &str,
    ) -> UploadOutcome {
        log::warn!(
            "usage: the server refused {} day(s) ({code}); dropped",
            batch.len()
        );
        for (d, _) in batch {
            if let Err(e) = self.store.refused(d.date, d.version) {
                log::error!("usage: {e}");
            }
        }
        self.status.dropped_days += batch.len() as u64;
        self.status.last_error = Some(code.to_owned());
        self.next_upload = mono + self.cfg.interval;
        UploadOutcome::Dropped
    }
}

#[cfg(test)]
mod tests;
