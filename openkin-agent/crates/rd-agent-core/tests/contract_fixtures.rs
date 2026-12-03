//! OK-118 AC2 (NFR-25; architecture §5.1 contract policy rule 5), the Rust side. Every shared
//! fixture under `tests/fixtures/` is registered in `tests/fixtures/contracts.json` and checked
//! here by the agent's serde types (plus [`Validate`], what zod checks beyond shapes), and by
//! the zod schemas in `packages/contracts/test/contract-fixtures.test.ts` from the same
//! registry: valid bodies accepted, invalid ones refused, responses deserialised, signed
//! envelopes verified. A new fixture fails here until it has a registry entry and a Rust type
//! in [`check_case`] / [`check_response`].

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use rd_agent_core::api::{
    Acknowledgement, AcknowledgementResponse, DeviceEventsRequest, DeviceEventsResponse,
    DeviceLeaving, DeviceLeavingResponse, DeviceRequestCreated, DeviceRequestKind,
    DeviceRequestList, DeviceRequestV1, FamilyEnrollRequest, FamilyEnrollResponse, FamilyHeartbeat,
    HeartbeatResponse, LifecycleAck, LifecycleAckResponse, LinkRequestCreate, LinkRequestCreated,
    Os, RequestDecision, RequestItem,
};
use rd_agent_core::contract::{
    chars, check, has_control, is_iso_date, is_iso_datetime, ContractError, Validate,
};
use rd_agent_core::family_rules::{
    FamilyRulesDocument, FamilyRulesStore, KeySet, MemoryFloor, SignedEnvelope,
};
use rd_agent_core::family_usage::{UsageResponse, UsageV1};
use serde::de::DeserializeOwned;
use serde_json::Value;

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn read(path: &Path) -> Value {
    let raw = std::fs::read_to_string(path)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    serde_json::from_str(&raw).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn registry() -> Vec<Value> {
    read(&dir().join("contracts.json"))["contracts"]
        .as_array()
        .expect("contracts[]")
        .clone()
}

/// Strict like the API: serde (unknown keys, types, enums) and then [`Validate`].
fn strict<T: DeserializeOwned + Validate>(body: &Value) -> Result<(), String> {
    let v: T = serde_json::from_value(body.clone()).map_err(|e| e.to_string())?;
    v.validate().map_err(|e| e.to_string())
}

/// What the agent reads from a server answer (unknown fields ignored).
fn lenient<T: DeserializeOwned>(body: &Value) -> Result<(), String> {
    serde_json::from_value::<T>(body.clone())
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// A parent's answer (`request-answer.v1`, OK-123): the web sends it, never the agent, so the
/// type lives here, for the cross-language check only.
#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct RequestAnswerBody {
    decision: RequestDecision,
    #[serde(default)]
    minutes: Option<u32>,
    #[serde(default)]
    note: Option<String>,
}

impl Validate for RequestAnswerBody {
    fn validate(&self) -> Result<(), ContractError> {
        if let Some(m) = self.minutes {
            check(matches!(m, 15 | 30 | 60), "minutes", "15, 30 or 60")?;
            check(
                self.decision == RequestDecision::Approve,
                "minutes",
                "no minutes with not_now",
            )?;
        }
        if let Some(n) = &self.note {
            check(
                chars(n) <= 140 && !has_control(n),
                "note",
                "at most 140 characters, one line",
            )?;
        }
        Ok(())
    }
}

/// `device-request.v1` as the contract reads it since minor 1 (Batch 2 review fixes, D2 and D3):
/// the agent's [`DeviceRequestV1`] plus `client_request_id` and `local_date`. Kept here until the
/// agent's own type carries both fields; its checks are the agent type's plus the two new ones.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct DeviceRequestBody {
    schema: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    minor: Option<u32>,
    kind: DeviceRequestKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    minutes: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    target: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    note: Option<String>,
    /// D2: a UUID per ask, kept on every retry of the offline queue.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    client_request_id: Option<String>,
    /// D3: the child's local date when asked (`YYYY-MM-DD`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    local_date: Option<String>,
}

impl Validate for DeviceRequestBody {
    fn validate(&self) -> Result<(), ContractError> {
        DeviceRequestV1 {
            schema: self.schema.clone(),
            minor: self.minor,
            kind: self.kind,
            minutes: self.minutes,
            target: self.target.clone(),
            note: self.note.clone(),
            client_request_id: self
                .client_request_id
                .as_deref()
                .and_then(|s| uuid::Uuid::parse_str(s).ok()),
            local_date: self.local_date.clone(),
        }
        .validate()?;
        if let Some(id) = &self.client_request_id {
            check(
                id.len() == 36 && uuid::Uuid::parse_str(id).is_ok(),
                "client_request_id",
                "a UUID",
            )?;
        }
        if let Some(d) = &self.local_date {
            check(is_iso_date(d), "local_date", "YYYY-MM-DD, a real date")?;
        }
        Ok(())
    }
}

/// `POST /v1/devices/link-requests` as the server reads it (zod `linkRequestCreate`, strict).
/// The agent sends [`LinkRequestCreate`]; a test below checks the two agree.
#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct LinkRequestBody {
    device_name: String,
    os: Os,
    /// Optional at the server since ADR-0019 (Clerwork's app sends none); a family approval
    /// refuses a request without one (422 `fingerprint_required`).
    install_fingerprint: Option<String>,
}

impl Validate for LinkRequestBody {
    fn validate(&self) -> Result<(), ContractError> {
        let name = self.device_name.trim();
        check(
            !name.is_empty() && chars(name) <= 200,
            "device_name",
            "1 to 200 characters",
        )?;
        if let Some(f) = &self.install_fingerprint {
            check(
                f.len() == 64
                    && f.bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
                "install_fingerprint",
                "64 lower-case hex digits",
            )?;
        }
        Ok(())
    }
}

/// `POST /v1/devices/enroll` of a family device as the server reads it (zod
/// `familyEnrollRequest`, strict). The agent sends [`FamilyEnrollRequest`].
#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct FamilyEnrollBody {
    code: String,
    os: Os,
    os_version: String,
    device_public_key: String,
    #[serde(default)]
    device_name: Option<String>,
    #[serde(default)]
    agent_version: Option<String>,
}

impl Validate for FamilyEnrollBody {
    fn validate(&self) -> Result<(), ContractError> {
        check(
            (6..=32).contains(&chars(&self.code)),
            "code",
            "6 to 32 characters",
        )?;
        check(
            (1..=100).contains(&chars(&self.os_version)),
            "os_version",
            "1 to 100 characters",
        )?;
        let k = self.device_public_key.as_bytes();
        check(
            k.len() == 44
                && k[43] == b'='
                && k[..43]
                    .iter()
                    .all(|b| b.is_ascii_alphanumeric() || *b == b'+' || *b == b'/'),
            "device_public_key",
            "32 bytes of standard base64",
        )?;
        if let Some(n) = &self.device_name {
            check(
                (1..=200).contains(&chars(n)),
                "device_name",
                "1 to 200 characters",
            )?;
        }
        if let Some(v) = &self.agent_version {
            check(
                (1..=50).contains(&chars(v)),
                "agent_version",
                "1 to 50 characters",
            )?;
        }
        Ok(())
    }
}

/// The alerts list (`alert-list.v1`, OK-133): the parents read it now, the child's device with
/// OK-139 (`GET /v1/device/alerts`). Strict like zod: a teen's (category) item can't carry an
/// app, a domain, a browser, minutes or a state; unknown kinds are refused.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum AlertKindT {
    RequestOutcome,
    LimitReached,
    DeviceSilent,
    DeviceBack,
    ExtensionOff,
    UnsupportedBrowser,
    AdminAccount,
    ClockChanged,
    AgeNotice,
    DeviceReenrolled,
    /// OK-163b: FR-38 case (d), counted on the open alert within 24 h.
    RemovalAttempt,
}

/// A stored removal attempt kind (OK-163b): the device's kinds, and `other` for one this server
/// didn't know (CC-6). Detail tier only: a teen's alert names no app or setting.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum AttemptKindT {
    Uninstall,
    StopService,
    Extension,
    Permission,
    Vpn,
    DeviceAdmin,
    AdminUninstall,
    Other,
}

/// What came before a silence (OK-163b AC3, CC-8): an approval or a shown parent code.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum SilenceAfterT {
    RemovalApproval,
    RemovalCode,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum ProductCategoryT {
    Social,
    Video,
    Games,
    School,
    Creativity,
    Communication,
    Browsing,
    Other,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum LimitRuleKindT {
    AppLimit,
    DailyBudget,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum OutcomeT {
    Approve,
    NotNow,
    Expired,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum ClosedReasonT {
    DeviceBack,
    ExtensionBack,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum ExtensionOffStateT {
    Missing,
    InstalledDisabled,
    Uninstalled,
}

/// One alert, by tier (the fields both tiers share are repeated: `deny_unknown_fields` and
/// `flatten` don't mix).
#[derive(Debug, serde::Deserialize)]
#[serde(tag = "tier", rename_all = "snake_case", deny_unknown_fields)]
#[allow(dead_code)]
enum AlertItemT {
    Detail {
        id: uuid::Uuid,
        kind: AlertKindT,
        child_id: uuid::Uuid,
        #[serde(default)]
        device_id: Option<uuid::Uuid>,
        #[serde(default)]
        device_name: Option<String>,
        created_at: String,
        #[serde(default)]
        closed_at: Option<String>,
        #[serde(default)]
        closed_reason: Option<ClosedReasonT>,
        #[serde(default)]
        rule_kind: Option<LimitRuleKindT>,
        #[serde(default)]
        category: Option<ProductCategoryT>,
        #[serde(default)]
        request_id: Option<uuid::Uuid>,
        #[serde(default)]
        request_kind: Option<DeviceRequestKind>,
        #[serde(default)]
        decision: Option<OutcomeT>,
        #[serde(default)]
        by_name: Option<String>,
        #[serde(default)]
        skew_s: Option<i64>,
        #[serde(default)]
        notice: Option<String>,
        #[serde(default)]
        age: Option<u32>,
        #[serde(default)]
        count: Option<u32>,
        #[serde(default)]
        last_at: Option<String>,
        #[serde(default)]
        admin_removal: Option<bool>,
        #[serde(default)]
        after: Option<SilenceAfterT>,
        #[serde(default)]
        informational: Option<bool>,
        #[serde(default)]
        app: Option<String>,
        #[serde(default)]
        domain: Option<String>,
        #[serde(default)]
        browser: Option<String>,
        #[serde(default)]
        minutes: Option<u32>,
        #[serde(default)]
        state: Option<ExtensionOffStateT>,
        #[serde(default)]
        attempt: Option<AttemptKindT>,
    },
    Category {
        id: uuid::Uuid,
        kind: AlertKindT,
        child_id: uuid::Uuid,
        #[serde(default)]
        device_id: Option<uuid::Uuid>,
        #[serde(default)]
        device_name: Option<String>,
        created_at: String,
        #[serde(default)]
        closed_at: Option<String>,
        #[serde(default)]
        closed_reason: Option<ClosedReasonT>,
        #[serde(default)]
        rule_kind: Option<LimitRuleKindT>,
        #[serde(default)]
        category: Option<ProductCategoryT>,
        #[serde(default)]
        request_id: Option<uuid::Uuid>,
        #[serde(default)]
        request_kind: Option<DeviceRequestKind>,
        #[serde(default)]
        decision: Option<OutcomeT>,
        #[serde(default)]
        by_name: Option<String>,
        #[serde(default)]
        skew_s: Option<i64>,
        #[serde(default)]
        notice: Option<String>,
        #[serde(default)]
        age: Option<u32>,
        #[serde(default)]
        count: Option<u32>,
        #[serde(default)]
        last_at: Option<String>,
        #[serde(default)]
        admin_removal: Option<bool>,
        #[serde(default)]
        after: Option<SilenceAfterT>,
        #[serde(default)]
        informational: Option<bool>,
    },
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct AlertListT {
    items: Vec<AlertItemT>,
    #[serde(default)]
    next_before: Option<uuid::Uuid>,
}

impl Validate for AlertListT {
    fn validate(&self) -> Result<(), ContractError> {
        for (i, item) in self.items.iter().enumerate() {
            let (created, closed, count, last) = match item {
                AlertItemT::Detail {
                    created_at,
                    closed_at,
                    count,
                    last_at,
                    ..
                } => (created_at, closed_at, count, last_at),
                AlertItemT::Category {
                    created_at,
                    closed_at,
                    count,
                    last_at,
                    ..
                } => (created_at, closed_at, count, last_at),
            };
            // OK-163b: an attempt alert counts at least one attempt.
            check(
                count.is_none_or(|n| n >= 1),
                format!("items.{i}.count"),
                "at least 1",
            )?;
            if let Some(l) = last {
                check(
                    is_iso_datetime(l),
                    format!("items.{i}.last_at"),
                    "an RFC 3339 time",
                )?;
            }
            check(
                is_iso_datetime(created),
                format!("items.{i}.created_at"),
                "an RFC 3339 time",
            )?;
            if let Some(c) = closed {
                check(
                    is_iso_datetime(c),
                    format!("items.{i}.closed_at"),
                    "an RFC 3339 time",
                )?;
            }
        }
        Ok(())
    }
}

/// Who looked (`who-looked.v1`, OK-132): `GET /v1/device/views`, the parents' list for the
/// device's own child. A change lists field names only, never values.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum ViewSurfaceT {
    Day,
    Activity,
    Alerts,
    Location,
}

#[derive(Debug, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
#[allow(dead_code)]
enum WhoLookedItemT {
    View {
        viewer_name: String,
        surface: ViewSurfaceT,
        at: String,
    },
    Change {
        field_names: Vec<String>,
        at: String,
    },
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct WhoLookedListT {
    child_id: uuid::Uuid,
    items: Vec<WhoLookedItemT>,
}

impl Validate for WhoLookedListT {
    fn validate(&self) -> Result<(), ContractError> {
        for (i, item) in self.items.iter().enumerate() {
            match item {
                WhoLookedItemT::View {
                    viewer_name, at, ..
                } => {
                    check(
                        (1..=200).contains(&chars(viewer_name)),
                        format!("items.{i}.viewer_name"),
                        "1 to 200 characters",
                    )?;
                    check(
                        is_iso_datetime(at),
                        format!("items.{i}.at"),
                        "an RFC 3339 time",
                    )?;
                }
                WhoLookedItemT::Change { field_names, at } => {
                    check(
                        field_names.len() <= 20,
                        format!("items.{i}.field_names"),
                        "at most 20",
                    )?;
                    for (j, f) in field_names.iter().enumerate() {
                        check(
                            (1..=40).contains(&f.len())
                                && f.bytes().all(|b| b.is_ascii_lowercase() || b == b'_'),
                            format!("items.{i}.field_names.{j}"),
                            "a field name",
                        )?;
                    }
                    check(
                        is_iso_datetime(at),
                        format!("items.{i}.at"),
                        "an RFC 3339 time",
                    )?;
                }
            }
        }
        Ok(())
    }
}

/// A child's day (`child-day.v1`, OK-130) and activity (`activity.v1`, OK-136): the parents read
/// them, and the child's device the same DTO (OK-139, `GET /v1/device/day`, `/activity`). Strict
/// like zod: a teen's (category) variant has no app, site, title or blocked target at any depth.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum WeekdayT {
    Mon,
    Tue,
    Wed,
    Thu,
    Fri,
    Sat,
    Sun,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct ChildDeviceLineT {
    device_id: uuid::Uuid,
    name: String,
    os: String,
    online: bool,
    last_seen_at: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct DayBudgetT {
    weekday: WeekdayT,
    minutes: Option<u32>,
    bonus_minutes: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct CategoryMinutesT {
    category: ProductCategoryT,
    minutes: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
#[allow(dead_code)]
enum AppRuleNoteT {
    Limit { minutes: u32 },
    AlwaysAllowed,
    Blocked,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct DayAppT {
    app_id: String,
    name: String,
    category: ProductCategoryT,
    minutes: u32,
    rule_note: Option<AppRuleNoteT>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum AppLimitOnlyT {
    AppLimit,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct TeenLimitT {
    rule_kind: AppLimitOnlyT,
    category: ProductCategoryT,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct TeenDayRulesT {
    limits: Vec<TeenLimitT>,
    blocked_count: u32,
    always_allowed_count: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(tag = "tier", rename_all = "snake_case", deny_unknown_fields)]
#[allow(dead_code)]
enum ChildDayT {
    Detail {
        child_id: uuid::Uuid,
        date: String,
        screen_time: u32,
        budget: DayBudgetT,
        categories: Vec<CategoryMinutesT>,
        devices: Vec<ChildDeviceLineT>,
        apps: Vec<DayAppT>,
    },
    Category {
        child_id: uuid::Uuid,
        date: String,
        screen_time: u32,
        budget: DayBudgetT,
        categories: Vec<CategoryMinutesT>,
        devices: Vec<ChildDeviceLineT>,
        rules: TeenDayRulesT,
    },
}

fn check_devices(devices: &[ChildDeviceLineT]) -> Result<(), ContractError> {
    check(devices.len() <= 20, "devices", "at most 20")?;
    for (i, d) in devices.iter().enumerate() {
        check(
            (1..=200).contains(&chars(&d.name)),
            format!("devices.{i}.name"),
            "1 to 200 characters",
        )?;
        if let Some(t) = &d.last_seen_at {
            check(
                is_iso_datetime(t),
                format!("devices.{i}.last_seen_at"),
                "an RFC 3339 time",
            )?;
        }
    }
    Ok(())
}

impl Validate for ChildDayT {
    fn validate(&self) -> Result<(), ContractError> {
        let (date, budget, categories, devices) = match self {
            ChildDayT::Detail {
                date,
                budget,
                categories,
                devices,
                apps,
                ..
            } => {
                check(apps.len() <= 300, "apps", "at most 300")?;
                for (i, a) in apps.iter().enumerate() {
                    check(
                        (1..=200).contains(&chars(&a.name)),
                        format!("apps.{i}.name"),
                        "1 to 200 characters",
                    )?;
                    if let Some(AppRuleNoteT::Limit { minutes }) = a.rule_note {
                        check(
                            minutes <= 1440,
                            format!("apps.{i}.rule_note.minutes"),
                            "at most 1440",
                        )?;
                    }
                }
                (date, budget, categories, devices)
            }
            ChildDayT::Category {
                date,
                budget,
                categories,
                devices,
                rules,
                ..
            } => {
                check(rules.limits.len() <= 8, "rules.limits", "at most 8")?;
                (date, budget, categories, devices)
            }
        };
        check(is_iso_date(date), "date", "a calendar date")?;
        if let Some(m) = budget.minutes {
            check(m <= 1440, "budget.minutes", "at most 1440")?;
        }
        check(categories.len() <= 8, "categories", "at most 8")?;
        check_devices(devices)
    }
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum ActivityRangeT {
    Today,
    #[serde(rename = "7d")]
    SevenDays,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum FooterFactT {
    MessagesNeverShown,
    IosTotalsOnly,
    AndroidSitesWithoutMinutes,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct ActivitySiteT {
    domain: String,
    category: ProductCategoryT,
    minutes: Option<u32>,
    visits: u32,
    blocked: bool,
    attempts: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct ActivityAppT {
    app_id: String,
    name: String,
    category: ProductCategoryT,
    minutes: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct ActivityVideoT {
    title: String,
    category: ProductCategoryT,
    minutes: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct TeenBadgeT {
    age: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct RangeBudgetT {
    minutes: Option<u32>,
    bonus_minutes: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct CategoryShareT {
    category: ProductCategoryT,
    minutes: u32,
    pct: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(tag = "tier", rename_all = "snake_case", deny_unknown_fields)]
#[allow(dead_code)]
enum ActivityT {
    Detail {
        child_id: uuid::Uuid,
        range: ActivityRangeT,
        from: String,
        to: String,
        total: u32,
        footer_facts: Vec<FooterFactT>,
        sites: Vec<ActivitySiteT>,
        apps: Vec<ActivityAppT>,
        #[serde(default)]
        videos: Option<Vec<ActivityVideoT>>,
        devices: Vec<ChildDeviceLineT>,
    },
    Category {
        child_id: uuid::Uuid,
        range: ActivityRangeT,
        from: String,
        to: String,
        total: u32,
        footer_facts: Vec<FooterFactT>,
        badge: TeenBadgeT,
        teen_age: u32,
        budget: RangeBudgetT,
        categories: Vec<CategoryShareT>,
        blocked_count: u32,
    },
}

impl Validate for ActivityT {
    fn validate(&self) -> Result<(), ContractError> {
        let (from, to, facts) = match self {
            ActivityT::Detail {
                from,
                to,
                footer_facts,
                sites,
                apps,
                videos,
                devices,
                ..
            } => {
                check(sites.len() <= 1000, "sites", "at most 1000")?;
                for (i, s) in sites.iter().enumerate() {
                    check(
                        (1..=253).contains(&s.domain.len()),
                        format!("sites.{i}.domain"),
                        "1 to 253 characters",
                    )?;
                }
                check(apps.len() <= 600, "apps", "at most 600")?;
                for (i, v) in videos.iter().flatten().enumerate() {
                    check(
                        (1..=300).contains(&chars(&v.title)),
                        format!("videos.{i}.title"),
                        "1 to 300 characters",
                    )?;
                }
                check_devices(devices)?;
                (from, to, footer_facts)
            }
            ActivityT::Category {
                from,
                to,
                footer_facts,
                badge,
                teen_age,
                categories,
                ..
            } => {
                check(badge.age <= 17, "badge.age", "0 to 17")?;
                check((10..=17).contains(teen_age), "teen_age", "10 to 17")?;
                check(categories.len() <= 8, "categories", "at most 8")?;
                for (i, c) in categories.iter().enumerate() {
                    check(c.pct <= 100, format!("categories.{i}.pct"), "0 to 100")?;
                }
                (from, to, footer_facts)
            }
        };
        check(is_iso_date(from), "from", "a calendar date")?;
        check(is_iso_date(to), "to", "a calendar date")?;
        check(facts.len() <= 3, "footer_facts", "at most 3")
    }
}

/// "What my parent can see" (`transparency.v1`, OK-129): `GET /v1/device/transparency`, the
/// child's home screen. Rule facts (the parents' summary's), what each tier's parent sees, and
/// the protection line of each device from its effective state.
#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct DailyMinutesT {
    mon: Option<u32>,
    tue: Option<u32>,
    wed: Option<u32>,
    thu: Option<u32>,
    fri: Option<u32>,
    sat: Option<u32>,
    sun: Option<u32>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct RoutineFactT {
    name: String,
    days: Vec<String>,
    start: String,
    end: String,
    #[serde(default)]
    allow_apps: Option<Vec<String>>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct AppLimitFactT {
    app: String,
    minutes: u32,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum WebCategoryT {
    Adult,
    Malware,
    Phishing,
    Gambling,
    /// Minor 2 (OK-1001).
    Social,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum ResolverSourceT {
    Resolver,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum ListSourceT {
    OpenkinList,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct WebCoverageT {
    adult: ResolverSourceT,
    malware: ResolverSourceT,
    phishing: ResolverSourceT,
    gambling: ListSourceT,
    /// Minor 2 (OK-1001): absent from a document written before it.
    #[serde(default)]
    social: Option<ListSourceT>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum BrowserT {
    Chrome,
    Edge,
}

#[derive(Debug, serde::Deserialize)]
#[serde(tag = "group", rename_all = "snake_case", deny_unknown_fields)]
#[allow(dead_code)]
enum RuleFactGroupT {
    DailyBudget {
        minutes: DailyMinutesT,
    },
    Bedtime {
        routines: Vec<RoutineFactT>,
    },
    School {
        routines: Vec<RoutineFactT>,
    },
    Apps {
        blocked: Vec<String>,
        limits: Vec<AppLimitFactT>,
    },
    AppsAlways {
        apps: Vec<String>,
    },
    Websites {
        blocked_categories: Vec<WebCategoryT>,
        coverage: WebCoverageT,
        /// Minor 2 (OK-1001): list categories turned on whose list isn't in force yet.
        #[serde(default)]
        pending_categories: Option<Vec<WebCategoryT>>,
        browsers: Vec<BrowserT>,
        safe_search: bool,
        blocked_domains: Vec<String>,
        allowed_domains: Vec<String>,
    },
    Asking {
        allowed: bool,
    },
    Protected {
        always_open: bool,
    },
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct RuleFactsT {
    groups: Vec<RuleFactGroupT>,
    admin_account: bool,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum TierT {
    Detail,
    Category,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum ParentSeesT {
    TimeByApp,
    TimeByCategory,
    ScreenTime,
    Rules,
    Devices,
    Requests,
    Sites,
    YoutubeTitles,
    BlockedTargets,
    BlockedCount,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum NeverSeenT {
    AppsSitesVideos,
    Messages,
    Screens,
    Typing,
    Pages,
    Contacts,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum DeviceOsT {
    Windows,
    Macos,
    Linux,
    Android,
    Ios,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum EffectiveProtectionT {
    On,
    Waiting,
    Off,
    Unsupported,
}

#[derive(Debug, serde::Deserialize)]
#[allow(dead_code)]
enum ProtectionLineT {
    #[serde(rename = "child.protection.computer")]
    Computer,
    #[serde(rename = "child.protection.android")]
    Android,
    #[serde(rename = "child.protection.ios")]
    Ios,
    #[serde(rename = "child.protection.told")]
    Told,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct DeviceProtectionT {
    device_id: uuid::Uuid,
    name: String,
    os: DeviceOsT,
    effective: EffectiveProtectionT,
    line: ProtectionLineT,
    admin: bool,
    lines: Vec<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct AdultT {
    name: String,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct TransparencyT {
    child_id: uuid::Uuid,
    tier: TierT,
    teen: bool,
    adults: Vec<AdultT>,
    title: String,
    parent_sees: Vec<ParentSeesT>,
    never_seen: Vec<NeverSeenT>,
    can_see: Vec<String>,
    never_sees: Vec<String>,
    facts: RuleFactsT,
    summary: Vec<String>,
    devices: Vec<DeviceProtectionT>,
    rules: rd_agent_core::family_rules::FamilyRules,
}

impl Validate for TransparencyT {
    fn validate(&self) -> Result<(), ContractError> {
        check(
            (1..=300).contains(&chars(&self.title)),
            "title",
            "1 to 300 characters",
        )?;
        check(self.facts.groups.len() <= 8, "facts.groups", "at most 8")?;
        for (i, g) in self.facts.groups.iter().enumerate() {
            if let RuleFactGroupT::Protected { always_open } = g {
                check(
                    *always_open,
                    format!("facts.groups.{i}.always_open"),
                    "true",
                )?;
            }
        }
        for (i, d) in self.devices.iter().enumerate() {
            check(
                (1..=2).contains(&d.lines.len()),
                format!("devices.{i}.lines"),
                "one or two lines",
            )?;
        }
        Ok(())
    }
}

/// A signed site list (`signed-list.v1`, OK-1001, OK-208): the decoded payload the device holds.
#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct SignedListT {
    r#type: SignedListTypeT,
    schema: SignedListSchemaT,
    list: SignedListNameT,
    version: u64,
    issued_at: String,
    sha256: String,
    source: SignedListSourceT,
    domains: Vec<String>,
}

#[derive(Debug, serde::Deserialize)]
#[allow(dead_code)]
enum SignedListTypeT {
    #[serde(rename = "signed-list")]
    SignedList,
}

#[derive(Debug, serde::Deserialize)]
#[allow(dead_code)]
enum SignedListSchemaT {
    #[serde(rename = "signed-list.v1")]
    V1,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(dead_code)]
enum SignedListNameT {
    Gambling,
    Social,
}

#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct SignedListSourceT {
    name: String,
    license: String,
    url: String,
}

impl Validate for SignedListT {
    fn validate(&self) -> Result<(), ContractError> {
        check(self.version >= 1, "version", "at least 1")?;
        check(
            self.sha256.len() == 64
                && self
                    .sha256
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
            "sha256",
            "64 lowercase hex digits",
        )?;
        check(
            (1..=200_000).contains(&self.domains.len()),
            "domains",
            "1 to 200000 domains",
        )?;
        for (i, d) in self.domains.iter().enumerate() {
            check(
                registrable_domain(d),
                format!("domains.{i}"),
                "a lowercase ASCII domain",
            )?;
        }
        Ok(())
    }
}

/// `REGISTRABLE_DOMAIN` (contracts `targets.ts`): lowercase ASCII labels of 1 to 63 characters,
/// none starting or ending with `-`, at least two, and a last label of 2 to 63 letters or `xn--`.
fn registrable_domain(d: &str) -> bool {
    let labels: Vec<&str> = d.split('.').collect();
    let label_ok = |l: &&str| {
        (1..=63).contains(&l.len())
            && !l.starts_with('-')
            && !l.ends_with('-')
            && l.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    };
    let tld = labels.last().copied().unwrap_or("");
    let tld_ok = ((2..=63).contains(&tld.len()) && tld.bytes().all(|b| b.is_ascii_lowercase()))
        || (tld.starts_with("xn--") && (5..=63).contains(&tld.len()) && label_ok(&tld));
    (1..=253).contains(&d.len())
        && labels.len() >= 2
        && labels[..labels.len() - 1].iter().all(label_ok)
        && tld_ok
}

/// The Rust type registered for a request contract. `None`: no Rust type for this name.
fn check_case(rust: &str, body: &Value) -> Option<Result<(), String>> {
    Some(match rust {
        "heartbeat.v1" => strict::<FamilyHeartbeat>(body),
        "device-request.v1" => strict::<DeviceRequestBody>(body),
        "usage.v1" => strict::<UsageV1>(body),
        "request-answer.v1" => strict::<RequestAnswerBody>(body),
        "link-request.create" => strict::<LinkRequestBody>(body),
        "enroll.family" => strict::<FamilyEnrollBody>(body),
        "lifecycle-ack.v1" => strict::<LifecycleAck>(body),
        "acknowledgement.v1" => strict::<Acknowledgement>(body),
        "device-events.v1" => strict::<DeviceEventsRequest>(body),
        "device-leaving.v1" => strict::<DeviceLeaving>(body),
        // A server answer the agent reads (OK-160): unknown fields ignored, then validated.
        "device-request-list.v1" => strict::<DeviceRequestList>(body),
        "alert-list.v1" => strict::<AlertListT>(body),
        "who-looked.v1" => strict::<WhoLookedListT>(body),
        "transparency.v1" => strict::<TransparencyT>(body),
        "child-day.v1" => strict::<ChildDayT>(body),
        "activity.v1" => strict::<ActivityT>(body),
        "signed-list.v1" => strict::<SignedListT>(body),
        _ => return None,
    })
}

/// The Rust type registered for a response.
fn check_response(rust: &str, body: &Value) -> Option<Result<(), String>> {
    Some(match rust {
        "heartbeat.v1.response" => lenient::<HeartbeatResponse>(body),
        "device-request.v1.response" => lenient::<DeviceRequestCreated>(body),
        "usage.v1.response" => lenient::<UsageResponse>(body),
        "request-answer.v1.response" => lenient::<RequestItem>(body),
        "device-request-list.v1" => lenient::<DeviceRequestList>(body),
        "alert-list.v1" => lenient::<AlertListT>(body),
        "who-looked.v1" => lenient::<WhoLookedListT>(body),
        "transparency.v1" => lenient::<TransparencyT>(body),
        "child-day.v1" => lenient::<ChildDayT>(body),
        "activity.v1" => lenient::<ActivityT>(body),
        "signed-list.v1" => lenient::<SignedListT>(body),
        "link-request.create.response" => lenient::<LinkRequestCreated>(body),
        "enroll.family.response" => lenient::<FamilyEnrollResponse>(body),
        "lifecycle-ack.v1.response" => lenient::<LifecycleAckResponse>(body),
        "acknowledgement.v1.response" => lenient::<AcknowledgementResponse>(body),
        "device-events.v1.response" => lenient::<DeviceEventsResponse>(body),
        "device-leaving.v1.response" => lenient::<DeviceLeavingResponse>(body),
        _ => return None,
    })
}

/// A body the agent re-serialises reads back the same (no field lost or renamed).
fn round_trip(rust: &str, body: &Value) {
    fn rt<T: DeserializeOwned + serde::Serialize + PartialEq + std::fmt::Debug>(b: &Value) {
        let a: T = serde_json::from_value(b.clone()).expect("valid body");
        let json = serde_json::to_value(&a).expect("serialises");
        let again: T = serde_json::from_value(json).expect("reads back");
        assert_eq!(a, again);
    }
    match rust {
        "heartbeat.v1" => rt::<FamilyHeartbeat>(body),
        "device-request.v1" => rt::<DeviceRequestBody>(body),
        "usage.v1" => rt::<UsageV1>(body),
        "link-request.create" => rt::<LinkRequestCreate>(body),
        "enroll.family" => rt::<FamilyEnrollRequest>(body),
        "lifecycle-ack.v1" => rt::<LifecycleAck>(body),
        "acknowledgement.v1" => rt::<Acknowledgement>(body),
        "device-events.v1" => rt::<DeviceEventsRequest>(body),
        "device-leaving.v1" => rt::<DeviceLeaving>(body),
        _ => {}
    }
}

#[test]
fn every_fixture_is_registered_exactly_once() {
    let files: BTreeSet<String> = std::fs::read_dir(dir())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|f| f.ends_with(".v1.json"))
        .collect();
    let entries: Vec<String> = registry()
        .iter()
        .map(|c| c["fixture"].as_str().unwrap().to_owned())
        .collect();
    let registered: BTreeSet<String> = entries.iter().cloned().collect();
    assert_eq!(registered.len(), entries.len(), "one entry per fixture");
    let missing: Vec<&String> = files.difference(&registered).collect();
    assert!(
        missing.is_empty(),
        "fixtures without an entry in tests/fixtures/contracts.json (name the zod export and a \
         Rust type in contract_fixtures.rs): {missing:?}"
    );
    let gone: Vec<&String> = registered.difference(&files).collect();
    assert!(gone.is_empty(), "registered but missing: {gone:?}");
}

#[test]
fn every_wire_shape_fixture_has_a_rust_type() {
    for c in registry() {
        let fixture = c["fixture"].as_str().unwrap();
        match c["kind"].as_str().unwrap() {
            "cases" => {
                let rust = c["rust"].as_str().unwrap_or_default();
                assert!(
                    check_case(rust, &Value::Null).is_some(),
                    "{fixture}: no Rust type registered for {rust:?} (add it to check_case)"
                );
                let resp = c["rust_response"].as_str().unwrap_or_default();
                assert!(
                    check_response(resp, &Value::Null).is_some(),
                    "{fixture}: no Rust type registered for {resp:?} (add it to check_response)"
                );
            }
            "signed-envelope" => assert_eq!(c["rust"], "family-rules.v1", "{fixture}"),
            "vectors" => {}
            k => panic!("{fixture}: unknown kind {k}"),
        }
    }
}

#[test]
fn valid_bodies_are_accepted_and_invalid_ones_refused_by_the_rust_types() {
    let mut checked = 0;
    for c in registry().iter().filter(|c| c["kind"] == "cases") {
        let fixture = c["fixture"].as_str().unwrap();
        let rust = c["rust"].as_str().unwrap();
        let f = read(&dir().join(fixture));
        let valid = f["valid"].as_array().unwrap();
        let protected = f["protected"].as_array().cloned().unwrap_or_default();
        assert!(!valid.is_empty(), "{fixture}");
        for v in valid.iter().chain(protected.iter()) {
            let r = check_case(rust, &v["body"]).unwrap();
            assert!(r.is_ok(), "{fixture} / {}: refused: {r:?}", v["name"]);
            round_trip(rust, &v["body"]);
            checked += 1;
        }
        let invalid = f["invalid"].as_array().unwrap();
        assert!(!invalid.is_empty(), "{fixture}");
        for v in invalid {
            let r = check_case(rust, &v["body"]).unwrap();
            assert!(r.is_err(), "{fixture} / {}: accepted", v["name"]);
            checked += 1;
        }
        if let Some(resp) = f.get("response") {
            let name = c["rust_response"].as_str().unwrap();
            let r = check_response(name, resp).unwrap();
            assert!(r.is_ok(), "{fixture} response: {r:?}");
        }
    }
    assert!(checked >= 60, "{checked} cases");
}

#[test]
fn signed_envelopes_verify_and_a_changed_byte_does_not() {
    for c in registry().iter().filter(|c| c["kind"] == "signed-envelope") {
        let fixture = c["fixture"].as_str().unwrap();
        let f = read(&dir().join(fixture));
        let key_set: KeySet = serde_json::from_value(f["key_set"].clone()).unwrap();
        let env: SignedEnvelope = serde_json::from_value(f["envelope"].clone()).unwrap();
        let device = f["device_id"].as_str().unwrap();
        let now = rd_agent_core::ts::parse(f["now"].as_str().unwrap()).unwrap();
        let trusted = rd_agent_core::removal::TrustedClock::restore(
            rd_agent_core::removal::TrustedTime { high: now },
            std::time::Duration::ZERO,
        )
        .trusted_now(std::time::Duration::ZERO);
        // The payload deserialises into the agent's type.
        let payload = STANDARD.decode(&env.payload_b64).unwrap();
        let doc: FamilyRulesDocument =
            serde_json::from_slice(&payload).unwrap_or_else(|e| panic!("{fixture}: payload: {e}"));
        assert_eq!(doc.device_id, device, "{fixture}");
        // The verifier accepts it as signed…
        let mut store = FamilyRulesStore::new(
            key_set.clone(),
            device.to_owned(),
            Box::new(MemoryFloor::default()),
        );
        store
            .apply(&env, trusted)
            .unwrap_or_else(|e| panic!("{fixture}: refused: {e}"));
        // …and refuses it with one byte changed.
        let mut bytes = payload.clone();
        let mid = bytes.len() / 2;
        bytes[mid] ^= 0x01;
        let tampered = SignedEnvelope {
            payload_b64: STANDARD.encode(&bytes),
            ..env.clone()
        };
        let mut store =
            FamilyRulesStore::new(key_set, device.to_owned(), Box::new(MemoryFloor::default()));
        assert!(store.apply(&tampered, trusted).is_err(), "{fixture}");
    }
}

#[test]
fn shared_vectors_are_read_by_a_test_on_each_side() {
    for c in registry().iter().filter(|c| c["kind"] == "vectors") {
        let fixture = c["fixture"].as_str().unwrap();
        let rust = repo_root().join(c["rust_test"].as_str().unwrap());
        let src = std::fs::read_to_string(&rust).unwrap_or_else(|e| panic!("{fixture}: {e}"));
        assert!(
            src.contains(fixture),
            "{} does not read {fixture}",
            rust.display()
        );
        match c["ts_test"].as_str() {
            Some(ts) => {
                let src = std::fs::read_to_string(repo_root().join(ts))
                    .unwrap_or_else(|e| panic!("{fixture}: {ts}: {e}"));
                assert!(src.contains(fixture), "{ts} does not read {fixture}");
            }
            None => assert!(
                c["ts_reason"].as_str().is_some_and(|r| !r.is_empty()),
                "{fixture}: a device-only fixture says why"
            ),
        }
    }
}

#[test]
fn what_the_agent_builds_is_what_the_contract_takes() {
    // The OK-117 producer validates before sending; the fixture's first two bodies are its
    // two shapes, so a drift between producer and contract shows up on both sides.
    let f = read(&dir().join("usage.v1.json"));
    let detail: UsageV1 = serde_json::from_value(f["valid"][0]["body"].clone()).unwrap();
    assert!(detail.days[0].apps.is_some());
    let teen: UsageV1 = serde_json::from_value(f["valid"][1]["body"].clone()).unwrap();
    for d in &teen.days {
        assert!(d.apps.is_none() && d.sites.is_none() && d.videos.is_none());
    }
}

#[test]
fn what_the_agent_sends_to_link_and_enrol_is_what_the_contract_takes() {
    // The agent's own request types, read from each valid body and sent back out, are still
    // accepted by the strict contract types (no field renamed or dropped on the way).
    for (fixture, rust) in [
        ("link-request.v1.json", "link-request.create"),
        ("enroll.v1.json", "enroll.family"),
    ] {
        let f = read(&dir().join(fixture));
        for v in f["valid"].as_array().unwrap() {
            let sent = match rust {
                "link-request.create" => serde_json::to_value(
                    serde_json::from_value::<LinkRequestCreate>(v["body"].clone()).unwrap(),
                ),
                _ => serde_json::to_value(
                    serde_json::from_value::<FamilyEnrollRequest>(v["body"].clone()).unwrap(),
                ),
            }
            .unwrap();
            let r = check_case(rust, &sent).unwrap();
            assert!(r.is_ok(), "{fixture} / {}: {r:?}", v["name"]);
        }
    }
}

/// CCb-3 (arch §5.1 rule 2, strict per minor): every `device-request.v1` case declares the minor
/// its fields need by the agent's own table, which matches the contract's; a body using a minor-1
/// field below minor 1 is refused at `minor`; and what the agent's builders send declares it.
#[test]
fn ccb3_every_device_request_case_declares_the_minor_its_fields_need() {
    use rd_agent_core::api::DEVICE_REQUEST_V1_FIELD_MINORS;
    let ts = std::fs::read_to_string(repo_root().join("packages/contracts/src/device-requests.ts"))
        .unwrap();
    for (field, minor) in DEVICE_REQUEST_V1_FIELD_MINORS {
        assert!(
            ts.contains(&format!("{field}: {minor}")),
            "{field}: {minor} is in DEVICE_REQUEST_V1_FIELD_MINORS on the zod side too"
        );
    }
    let need = |b: &Value| {
        DEVICE_REQUEST_V1_FIELD_MINORS
            .iter()
            .filter(|(f, _)| b.get(*f).is_some())
            .map(|(_, m)| *m)
            .max()
            .unwrap_or(0)
    };
    let declared = |b: &Value| b["minor"].as_u64().unwrap_or(0) as u32;
    let f = read(&dir().join("device-request.v1.json"));
    for v in f["valid"].as_array().unwrap() {
        assert!(
            declared(&v["body"]) >= need(&v["body"]),
            "{}: declares too low a minor",
            v["name"]
        );
    }
    let mut about_minor = 0;
    for v in f["invalid"].as_array().unwrap() {
        if v["path"] == "minor" {
            about_minor += 1;
            let e = check_case("device-request.v1", &v["body"]).unwrap();
            assert!(
                e.as_ref().is_err_and(|e| e.contains("minor")),
                "{}: {e:?}",
                v["name"]
            );
        } else {
            assert!(declared(&v["body"]) >= need(&v["body"]), "{}", v["name"]);
        }
    }
    assert!(about_minor >= 2);
    // The agent's builders, as sent: minor 1 once the id (D2) or the date (D3) is on.
    let req = DeviceRequestV1 {
        client_request_id: Some(uuid::Uuid::new_v4()),
        local_date: Some("2026-11-02".into()),
        ..rd_agent_core::family_requests::more_time(15, None)
    }
    .declared();
    let sent = serde_json::to_value(&req).unwrap();
    assert_eq!(sent["minor"], 1);
    assert!(check_case("device-request.v1", &sent).unwrap().is_ok());
}
