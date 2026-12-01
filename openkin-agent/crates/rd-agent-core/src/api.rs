//! Wire types and a blocking client for the agent endpoints (system design §5.2).
//!
//! All JSON is `snake_case`; timestamps are RFC 3339 UTC. Response types are lenient
//! where the agent does not depend on a field (unknown fields are ignored, optional
//! fields default), so a server-side addition never breaks an agent in the field.
//! Nothing here logs request or response bodies.

/// The Openkin server this build connects to unless told otherwise: set with
/// `OPENKIN_DEFAULT_SERVER_URL` at build time. There is no built-in server yet (the production
/// domain isn't chosen), so without it the app asks for one.
pub fn default_server_url() -> Option<&'static str> {
    option_env!("OPENKIN_DEFAULT_SERVER_URL")
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

use std::collections::BTreeMap;
use std::sync::Arc;

use chrono::{DateTime, NaiveDate, Utc};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::events::Envelope;
use crate::platform::{HttpRequest, HttpResponse, HttpTransport, Method, Permissions};
use crate::policy::{PinnedKey, SignedPolicy};

/// Maximum serialized size of an ingestion batch (1 MiB).
pub const MAX_BATCH_BYTES: usize = 1024 * 1024;
/// Maximum events per ingestion batch.
pub const MAX_BATCH_EVENTS: usize = 500;

/// Operating system reported at enrollment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Os {
    /// Windows.
    Windows,
    /// macOS.
    Macos,
    /// Linux (simulated / development only).
    Linux,
}

impl Os {
    /// The OS this binary was compiled for.
    pub fn current() -> Self {
        if cfg!(target_os = "windows") {
            Os::Windows
        } else if cfg!(target_os = "macos") {
            Os::Macos
        } else {
            Os::Linux
        }
    }
}

/// `POST /v1/devices/enrollment-requests` request (G26).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EmailCodeRequest {
    /// The key from the deployment file.
    pub deployment_key: String,
    /// The person's work email.
    pub email: String,
}

/// `POST /v1/devices/link-requests` request (public): the app asks to be connected by
/// the person signing in on the web.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkRequestCreate {
    /// Human-readable device name.
    pub device_name: String,
    /// Operating system.
    pub os: Os,
    /// `SHA-256(OS machine id ‖ "openkin-device-v1")`, hex (OK-157 AC1). Required (Batch 2b
    /// gate, CR2c-6): a computer whose machine id can't be read can't connect. The server keeps
    /// only an HMAC of it.
    pub install_fingerprint: String,
}

/// `POST /v1/devices/link-requests` response (`201`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkRequestCreated {
    /// The request to poll.
    pub request_id: String,
    /// Short code (`ABCD-2345`) shown both here and on the web page, to check they match.
    pub user_code: String,
    /// Only this app knows it; it alone can collect the result.
    pub poll_secret: String,
    /// Where the person signs in and confirms.
    pub approve_url: String,
    /// When the request lapses.
    pub expires_at: DateTime<Utc>,
    /// How often to poll, in seconds.
    #[serde(default = "default_link_interval")]
    pub interval_seconds: u64,
}

fn default_link_interval() -> u64 {
    5
}

/// `POST /v1/devices/link-requests/{id}/token` request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkTokenRequest {
    /// The secret from [`LinkRequestCreated`].
    pub poll_secret: String,
}

/// `POST /v1/devices/link-requests/{id}/token` response (`200`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkTokenResponse {
    /// `pending` until the person confirms, then `approved` (once).
    pub status: String,
    /// The one-time enrollment code, with `approved`.
    #[serde(default)]
    pub enrollment_code: Option<String>,
}

/// `POST /v1/devices/enroll` request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnrollRequest {
    /// One-time enrollment code.
    pub enrollment_code: String,
    /// Human-readable device name.
    pub device_name: String,
    /// Operating system.
    pub os: Os,
    /// OS version string.
    pub os_version: String,
    /// Agent version.
    pub agent_version: String,
}

/// `POST /v1/devices/enroll` response (`201`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnrollResponse {
    /// New device id.
    pub device_id: String,
    /// User the device belongs to.
    pub user_id: String,
    /// Organization.
    pub organization_id: String,
    /// The device credential (returned once).
    pub device_credential: String,
    /// Policy signing key to pin.
    pub policy_signing_key: PinnedKey,
    /// The employee's own dashboard (servers before Stage 3 omit it).
    #[serde(default)]
    pub dashboard_url: Option<String>,
}

/// `POST /v1/devices/enroll` request of a family device (OK-111 AC1, OK-157 AC2): the code the
/// link flow gave and the device's own Ed25519 public key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FamilyEnrollRequest {
    /// One-time enrollment code from the link flow.
    pub code: String,
    /// Operating system.
    pub os: Os,
    /// OS version string.
    pub os_version: String,
    /// The raw 32-byte Ed25519 public key, base64.
    pub device_public_key: String,
    /// Device name (the link request's name when left out).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_name: Option<String>,
    /// Agent version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_version: Option<String>,
}

/// The removal secret, returned once at a family enrolment (OK-163a).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemovalSecret {
    /// The 32-byte secret, base64.
    pub secret_b64: String,
    /// Its version.
    pub version: i64,
}

impl std::fmt::Debug for RemovalSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RemovalSecret")
            .field("version", &self.version)
            .finish_non_exhaustive()
    }
}

/// `POST /v1/devices/enroll` response (`201`) for a family device: the key set to pin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FamilyEnrollResponse {
    /// New device id.
    pub device_id: String,
    /// The child the device belongs to.
    pub user_id: String,
    /// The family.
    pub organization_id: String,
    /// The device credential (returned once).
    pub device_credential: String,
    /// The signing keys to pin: `current` and `next` (REC-4). Empty for a business device
    /// (Track), which signs its calls but receives no family rules.
    #[serde(default)]
    pub signing_keys: Vec<crate::family_rules::PinnedSigningKey>,
    /// The removal secret (a child's device only).
    #[serde(default)]
    pub removal_secret: Option<RemovalSecret>,
    /// Track's single policy key (kept for the shared identity file).
    #[serde(default)]
    pub policy_signing_key: Option<PinnedKey>,
    /// The person's own dashboard (a business device).
    #[serde(default)]
    pub dashboard_url: Option<String>,
}

/// `POST /v1/device/heartbeat` request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HeartbeatRequest {
    /// Agent version.
    pub agent_version: String,
    /// Device wall clock.
    #[serde(with = "crate::ts")]
    pub client_time: DateTime<Utc>,
    /// Permission status.
    pub permissions: Permissions,
    /// Browsers whose Openkin extension was heard from lately (left out when none).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub browser_extensions: Vec<crate::browser::BrowserFamily>,
    /// Events waiting in the outbox.
    pub outbox_depth: u64,
    /// Highest policy revision applied.
    pub applied_policy_revision: i64,
}

/// The computer account the child uses (FR-82): an OS admin can always remove Openkin.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountType {
    /// A standard (non-admin) account.
    Standard,
    /// An OS administrator.
    Admin,
}

/// Removal protection as the device holds it (`heartbeat.protection`, RC14-3, CC-2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProtectionReport {
    /// `on`, `off` or `unsupported`.
    pub state: String,
    /// A short code (`[a-z0-9_]{1,40}`) when off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// Why a heartbeat is sent (`HEARTBEAT_TRIGGERS`): the server counts each in its own bucket.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HeartbeatTrigger {
    /// The regular 60-second heartbeat (2 a minute per credential).
    #[default]
    Interval,
    /// Out of cycle, at once, on a state change such as a newly applied revision (FR-57).
    StateChange,
}

/// The browser extension's installation state (`EXTENSION_INSTALL_STATES`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(missing_docs)]
pub enum ExtensionInstallState {
    InstalledEnabled,
    InstalledDisabled,
    Missing,
}

/// One browser's extension (`extensionStateV1`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExtensionState {
    /// From the browser's installation state.
    pub state: ExtensionInstallState,
    /// A liveness ping in the last 60 s while that browser runs.
    pub alive: bool,
}

/// Per browser (Chrome and Edge, FR-55); a browser not listed was not seen.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExtensionStates {
    /// Chrome.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chrome: Option<ExtensionState>,
    /// Edge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edge: Option<ExtensionState>,
}

fn whole_seconds<S: serde::Serializer>(v: &Option<f64>, s: S) -> Result<S::Ok, S::Error> {
    match v {
        Some(x) if x.fract() == 0.0 && x.abs() < 1e15 => s.serialize_i64(*x as i64),
        Some(x) => s.serialize_f64(*x),
        None => s.serialize_none(),
    }
}

/// The signed state a device acknowledges (`lifecycle-ack.v1`, OK-144a; architecture §6.6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AckedLifecycleState {
    /// Child or device removed, aged out, or an approved removal.
    Ended,
    /// A misuse suspension (FR-9).
    Released,
}

/// `POST /v1/device/lifecycle-ack` as `lifecycle-ack.v1` (OK-144a AC3, `lifecycleAckV1` in
/// `packages/contracts/src/family-lifecycle.ts`): the device verified a signed `ended` or
/// `released` and stopped. After it, the credential answers 401 `device_revoked` everywhere.
/// The agent sends it from OK-314; the type is here for the cross-language check (OK-118).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LifecycleAck {
    /// Always `lifecycle-ack.v1`.
    pub schema: String,
    /// The state the device verified.
    pub state: AckedLifecycleState,
    /// The revision of the signed document that carried it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<i64>,
}

impl crate::contract::Validate for LifecycleAck {
    fn validate(&self) -> Result<(), crate::contract::ContractError> {
        use crate::contract::check;
        check(
            self.schema == "lifecycle-ack.v1",
            "schema",
            "lifecycle-ack.v1",
        )?;
        check(self.revision.is_none_or(|r| r >= 0), "revision", "≥ 0")
    }
}

/// The answer to `lifecycle-ack.v1` (unknown fields ignored).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LifecycleAckResponse {
    /// Always true.
    pub acknowledged: bool,
    /// The state acknowledged.
    pub state: AckedLifecycleState,
}

/// `POST /v1/device/heartbeat` as `heartbeat.v1` (OK-156 AC1, OK-115b AC2; architecture §5.3):
/// the whole contract (`heartbeatV1` in `packages/contracts/src/heartbeat.ts`), strict like
/// the server, so the shared fixture round-trips (OK-118).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FamilyHeartbeat {
    /// Always `heartbeat.v1`.
    pub schema: String,
    /// The additive minor (default 0).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minor: Option<u32>,
    /// Agent version (`MAJOR.MINOR.PATCH[-suffix]`).
    pub client_version: String,
    /// `interval` or `state_change` (default `interval`).
    #[serde(default)]
    pub trigger: HeartbeatTrigger,
    /// The revision of the family rules in force; `null` before the first document.
    #[serde(deserialize_with = "crate::contract::required")]
    pub applied_policy_revision: Option<i64>,
    /// The stored revision floor; `null` before the first document.
    #[serde(deserialize_with = "crate::contract::required")]
    pub revision_floor: Option<i64>,
    /// Per browser the extension's state; empty until the extension (E2).
    pub extension_state: ExtensionStates,
    /// The computer account type; `null` on a platform without one.
    #[serde(deserialize_with = "crate::contract::required")]
    pub account_type: Option<AccountType>,
    /// Sent on a clean shutdown or sleep (FR-57).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub going_offline: bool,
    /// Family DNS resolver failures since the last heartbeat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolver_errors: Option<u32>,
    /// Removal protection as held (RC14-3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protection: Option<ProtectionReport>,
    /// Wall clock minus trusted time in seconds, when they disagree by more than 5 minutes.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        serialize_with = "whole_seconds"
    )]
    pub clock_skew_s: Option<f64>,
    /// Minor 1 (Batch 2b gate, CCc-1): what this client can show
    /// ([`DEVICE_CAPABILITIES`]). Only a client that declares `downgrade_notice` delivers the
    /// signed downgrade notice; this agent doesn't render it yet, so it sends none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub capabilities: Vec<String>,
}

/// The capabilities `heartbeat.v1` minor 1 knows (`DEVICE_CAPABILITIES` in
/// `packages/contracts/src/heartbeat.ts`).
pub const DEVICE_CAPABILITIES: [&str; 1] = ["downgrade_notice"];

impl crate::contract::Validate for FamilyHeartbeat {
    fn validate(&self) -> Result<(), crate::contract::ContractError> {
        use crate::contract::{check, is_client_version, is_short_code};
        check(self.schema == "heartbeat.v1", "schema", "heartbeat.v1")?;
        check(
            is_client_version(&self.client_version),
            "client_version",
            "MAJOR.MINOR.PATCH",
        )?;
        check(
            self.applied_policy_revision.is_none_or(|r| r >= 0),
            "applied_policy_revision",
            "≥ 0",
        )?;
        check(
            self.revision_floor.is_none_or(|r| r >= 0),
            "revision_floor",
            "≥ 0",
        )?;
        check(
            self.resolver_errors.is_none_or(|n| n <= 1_000_000),
            "resolver_errors",
            "at most 1000000",
        )?;
        if let Some(p) = &self.protection {
            check(
                matches!(p.state.as_str(), "on" | "off" | "unsupported"),
                "protection.state",
                "on, off or unsupported",
            )?;
            check(
                p.reason.as_deref().is_none_or(is_short_code),
                "protection.reason",
                "a short code",
            )?;
        }
        check(
            self.capabilities.len() <= 16
                && self
                    .capabilities
                    .iter()
                    .all(|c| DEVICE_CAPABILITIES.contains(&c.as_str())),
            "capabilities",
            "known capabilities",
        )?;
        check(
            self.clock_skew_s
                .is_none_or(|s| s.is_finite() && s.abs() <= 1e9),
            "clock_skew_s",
            "a finite number of seconds",
        )
    }
}

/// The kinds of `device-request.v1` this server takes so far (OK-122); more join additively.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeviceRequestKind {
    /// 15, 30 or 60 more minutes today.
    MoreTime,
    /// Unblock a site (a registrable domain, never a URL).
    UnblockSite,
    /// "Ask a parent" to remove Openkin (OK-163b, FR-87): a note only. Accepted when asking is
    /// off and beside another open request; one open per device; 24 hours.
    Removal,
}

/// `POST /v1/device/requests` (`device-request.v1`, OK-122; the agent's ask is OK-125).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeviceRequestV1 {
    /// Always `device-request.v1`.
    pub schema: String,
    /// The additive minor (default 0).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minor: Option<u32>,
    /// What is asked.
    pub kind: DeviceRequestKind,
    /// `more_time` only: 15, 30 or 60.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minutes: Option<u32>,
    /// `unblock_site` only: the host the block page saw.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// An optional note: at most 140 characters, one line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Made once per request and kept with the offline queue, so a resend after a lost 201 is
    /// the same request: the server de-duplicates it and returns the original 201 (D2,
    /// CR1b-6).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_request_id: Option<Uuid>,
    /// `more_time`: the child's local date when asked, `YYYY-MM-DD` (D3, CR1b-6). A queued
    /// request from an earlier day is not sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_date: Option<String>,
}

/// The highest minor of `device-request.v1` this agent sends.
pub const DEVICE_REQUEST_V1_MINOR: u32 = 1;

/// The fields `device-request.v1` added after minor 0, with the minor that added them (CCb-3;
/// `DEVICE_REQUEST_V1_FIELD_MINORS` in `packages/contracts/src/device-requests.ts`).
pub const DEVICE_REQUEST_V1_FIELD_MINORS: [(&str, u32); 2] =
    [("client_request_id", 1), ("local_date", 1)];

impl DeviceRequestV1 {
    /// The lowest minor whose shape has every field this request carries (CCb-3; arch §5.1
    /// rule 2: the server is strict per minor): see [`DEVICE_REQUEST_V1_FIELD_MINORS`].
    pub fn required_minor(&self) -> u32 {
        let has = |field: &str| match field {
            "client_request_id" => self.client_request_id.is_some(),
            "local_date" => self.local_date.is_some(),
            _ => false,
        };
        DEVICE_REQUEST_V1_FIELD_MINORS
            .iter()
            .filter(|(f, _)| has(f))
            .map(|(_, m)| *m)
            .max()
            .unwrap_or(0)
    }

    /// This request with [`Self::minor`] raised to what its fields need (never lowered; left
    /// out when that is 0). Every body the agent sends goes through it.
    pub fn declared(mut self) -> Self {
        let need = self.required_minor();
        if need > self.minor.unwrap_or(0) {
            self.minor = Some(need);
        }
        self
    }

    /// [`Self::local_date`] as a date (`None` when absent or not `YYYY-MM-DD`).
    pub fn asked_on(&self) -> Option<NaiveDate> {
        let d = self.local_date.as_deref()?;
        let shaped = d.len() == 10
            && d.bytes().enumerate().all(|(i, b)| {
                if i == 4 || i == 7 {
                    b == b'-'
                } else {
                    b.is_ascii_digit()
                }
            });
        shaped
            .then(|| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
            .flatten()
    }
}

impl crate::contract::Validate for DeviceRequestV1 {
    fn validate(&self) -> Result<(), crate::contract::ContractError> {
        use crate::contract::{chars, check, has_control, normalize_domain};
        check(
            self.schema == "device-request.v1",
            "schema",
            "device-request.v1",
        )?;
        if let Some(n) = &self.note {
            check(
                chars(n) <= 140 && !has_control(n),
                "note",
                "at most 140 characters, one line",
            )?;
        }
        if self.local_date.is_some() {
            check(
                self.asked_on().is_some(),
                "local_date",
                "a date, YYYY-MM-DD",
            )?;
        }
        // CCb-3: a body declares the minor its fields need (strict per minor, arch §5.1).
        check(
            self.minor.unwrap_or(0) >= self.required_minor(),
            "minor",
            "at least the minor that added each field (client_request_id, local_date: 1)",
        )?;
        match self.kind {
            DeviceRequestKind::MoreTime => {
                check(self.target.is_none(), "", "no target on a time request")?;
                check(
                    matches!(self.minutes, Some(15 | 30 | 60)),
                    "minutes",
                    "15, 30 or 60",
                )
            }
            DeviceRequestKind::Removal => {
                check(
                    self.minutes.is_none(),
                    "minutes",
                    "no minutes on a removal request",
                )?;
                check(
                    self.target.is_none(),
                    "target",
                    "no target on a removal request",
                )
            }
            DeviceRequestKind::UnblockSite => {
                check(self.minutes.is_none(), "", "no minutes on a site request")?;
                check(
                    self.target
                        .as_deref()
                        .is_some_and(|t| t.len() <= 253 && normalize_domain(t).is_some()),
                    "target",
                    "a registrable domain",
                )
            }
        }
    }
}

/// The 201 answer to a `device-request.v1` (unknown fields ignored).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceRequestCreated {
    /// The request's id.
    pub id: Uuid,
    /// Its kind (a later kind is kept as text).
    pub kind: String,
    /// `open`.
    pub status: String,
    /// `more_time`.
    #[serde(default)]
    pub minutes: Option<u32>,
    /// `unblock_site` (canonical).
    #[serde(default)]
    pub target: Option<String>,
    /// When it was made.
    #[serde(with = "crate::ts")]
    pub created_at: DateTime<Utc>,
    /// The child's next local midnight, or 30 minutes later if that is later.
    #[serde(with = "crate::ts")]
    pub expires_at: DateTime<Utc>,
}

/// Every kind a request can have (FR-34; `REQUEST_KINDS` in `device-requests.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RequestKind {
    /// More time today.
    MoreTime,
    /// Unblock a site.
    UnblockSite,
    /// Unblock an app (FR-35b).
    UnblockApp,
    /// A rule change (FR-35b).
    RuleChange,
    /// Allow removing Openkin (OK-163b).
    Removal,
}

/// A request's status (`REQUEST_STATUSES`): open past its expiry is already `expired`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RequestStatus {
    /// Waiting for an answer.
    Open,
    /// "Talk about it" (FR-36): still open.
    Talking,
    /// A parent said yes.
    Approved,
    /// A parent said not now.
    NotNow,
    /// Nobody answered in time ("Not answered").
    Expired,
}

/// A parent's decision (`REQUEST_DECISIONS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RequestDecision {
    /// Yes (+minutes for more time; a grant for an unblock).
    Approve,
    /// Not now.
    NotNow,
}

/// What the parent answered: `minutes` only for an approved `more_time`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RequestAnswerInfo {
    /// The decision.
    pub decision: RequestDecision,
    /// The parent's +15, +30 or +60 (the signed `bonus` carries the day's total).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minutes: Option<u32>,
}

/// One request as the parents and the child's device see it (`RequestDTO`, OK-123, OK-160):
/// `GET /v1/device/requests` items, `GET /v1/device/requests/:id`. Unknown fields ignored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RequestItem {
    /// The request's id.
    pub id: Uuid,
    /// The child (the device's own).
    pub child_id: Uuid,
    /// What was asked.
    pub kind: RequestKind,
    /// `more_time`: the minutes asked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minutes: Option<u32>,
    /// `unblock_site`: the canonical domain.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// The child's own note.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// The effective status.
    pub status: RequestStatus,
    /// When it was asked.
    #[serde(with = "crate::ts")]
    pub created_at: DateTime<Utc>,
    /// When it expires (or expired).
    #[serde(with = "crate::ts")]
    pub expires_at: DateTime<Utc>,
    /// `approved` and `not_now` only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answer: Option<RequestAnswerInfo>,
    /// The answering parent's note to the child.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note_from_parent: Option<String>,
    /// The answering parent's display name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answered_by_name: Option<String>,
    /// When it was answered (an unparseable time is refused by [`Validate`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answered_at: Option<String>,
}

/// `GET /v1/device/transparency` 200 (`transparency.v1`, OK-129, FR-2/FR-7): the child's home
/// screen, "What my parent can see", in the child's language. Lenient: what the agent only
/// passes on to the screen (`facts`, `rules`) stays raw JSON.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Transparency {
    /// "What Ana can see".
    pub title: String,
    /// The child is a teen (a teen's parents see less).
    pub teen: bool,
    /// `detail` or `category`.
    pub tier: String,
    /// The child's adults (names only, never an email).
    pub adults: Vec<TransparencyAdult>,
    /// What the parents can see, one sentence each.
    pub can_see: Vec<String>,
    /// What they never see, one sentence each.
    pub never_sees: Vec<String>,
    /// One-line summaries of the rules.
    #[serde(default)]
    pub summary: Vec<String>,
    /// The protection line of each of the child's devices.
    #[serde(default)]
    pub devices: Vec<TransparencyDevice>,
    /// The rule facts (the parents' summary's), as sent.
    #[serde(default)]
    pub facts: serde_json::Value,
    /// The rules, as sent.
    #[serde(default)]
    pub rules: serde_json::Value,
}

/// One adult in [`Transparency`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransparencyAdult {
    /// Display name.
    pub name: String,
}

/// One device's protection line in [`Transparency`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransparencyDevice {
    /// The device.
    pub device_id: String,
    /// Its name ("MacBook").
    pub name: String,
    /// `macos`, `windows`, …
    pub os: String,
    /// The effective protection state (`on`, `waiting`, …).
    pub effective: String,
    /// The protection line's key (`child.protection.computer`, …).
    pub line: String,
    /// The child's account is an administrator.
    pub admin: bool,
    /// The protection lines, in the child's language.
    #[serde(default)]
    pub lines: Vec<String>,
}

/// `GET /v1/device/requests` 200 (OK-160): today's requests of the device's child, newest
/// first. The response has an `ETag`; send it back as `If-None-Match` for a 304.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceRequestList {
    /// Newest first.
    pub items: Vec<RequestItem>,
}

impl crate::contract::Validate for DeviceRequestList {
    fn validate(&self) -> Result<(), crate::contract::ContractError> {
        for (i, item) in self.items.iter().enumerate() {
            if let Some(at) = &item.answered_at {
                crate::contract::check(
                    crate::ts::parse(at).is_some(),
                    format!("items.{i}.answered_at"),
                    "an RFC 3339 time",
                )?;
            }
        }
        Ok(())
    }
}

/// `GET /v1/device/sync` answer (200); a 304 means nothing changed during the hold.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceSyncResponse {
    /// The family's policy revision.
    pub policy_revision: i64,
    /// This child's inbox (answers, alerts) has something new.
    #[serde(default)]
    pub inbox: bool,
}

/// `POST /v1/device/heartbeat` response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct HeartbeatResponse {
    /// Server clock.
    #[serde(with = "crate::ts::option")]
    pub server_time: Option<DateTime<Utc>>,
    /// Current organization policy revision.
    pub policy_revision: i64,
    /// `active` or `revoked`.
    pub credential_status: String,
    /// Licence state of the organization (optional; malformed values become `None`).
    #[serde(
        deserialize_with = "lenient_license",
        skip_serializing_if = "Option::is_none"
    )]
    pub license: Option<LicenseInfo>,
    /// The person's language and formats (`fr-CA`…); `None` lets the computer decide.
    pub locale: Option<String>,
    /// CCb-6 (OK-139): minutes the child used today on their other devices; `None` from an
    /// older server (then the tray says "left on this computer"). A malformed value is `None`.
    #[serde(
        deserialize_with = "lenient_used_elsewhere",
        skip_serializing_if = "Option::is_none"
    )]
    pub used_elsewhere: Option<UsedElsewhere>,
    /// OK-1001: the current version of each signed site list; `None` from an older server or
    /// when malformed. A list held at an older version is fetched again (OK-208).
    #[serde(
        deserialize_with = "lenient_signed_lists",
        skip_serializing_if = "Option::is_none"
    )]
    pub signed_lists: Option<BTreeMap<String, i64>>,
}

fn lenient_signed_lists<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<BTreeMap<String, i64>>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(v.and_then(|v| serde_json::from_value(v).ok()))
}

/// The heartbeat `used_elsewhere` object (CCb-6): today's minutes on the child's other devices.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsedElsewhere {
    /// The child's local date (`YYYY-MM-DD`, the profile timezone).
    pub local_date: String,
    /// Minutes used on the other devices that day.
    pub minutes: u32,
    /// The newest upload counted; `None` when nothing was counted.
    #[serde(with = "crate::ts::option", default)]
    pub as_of: Option<DateTime<Utc>>,
}

fn lenient_used_elsewhere<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<UsedElsewhere>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(v.and_then(|v| serde_json::from_value(v).ok()))
}

/// `POST /v1/device/acknowledgements` (OK-142b): the child read the downgrade notice whose
/// `version` the signed rules carried. Never shortens the 7 days.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Acknowledgement {
    /// `downgrade`.
    pub kind: AcknowledgementKind,
    /// The notice's version (a policy revision, at least 1).
    pub version: u32,
}

/// One device event of `POST /v1/device/events` (`device-events.v1`; OK-163a, OK-163b, code
/// counsel v1.2 CC-6). Only `removal_attempt` so far: a blocked or detected attempt to remove or
/// turn off Openkin, its kind and time only (never an app, a setting or a screen's text).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum DeviceEvent {
    /// FR-38 case (d): the parent is alerted at once; repeats within 24 h are counted.
    RemovalAttempt {
        /// `uninstall`, `stop_service`, `extension`, `permission`, `vpn`, `device_admin`,
        /// `admin_uninstall`, or a newer short code (the server stores it as `other`).
        kind: String,
        /// When it happened (RFC 3339): at most 7 days old, at most 5 minutes ahead.
        at: String,
        /// Made once per event and kept on every retry: a resend is a `duplicate`, counted once.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        event_id: Option<Uuid>,
    },
}

/// The kinds of `removal_attempt` architecture §16.1 names (a newer one is still sent).
pub const REMOVAL_ATTEMPT_KINDS: [&str; 7] = [
    "uninstall",
    "stop_service",
    "extension",
    "permission",
    "vpn",
    "device_admin",
    "admin_uninstall",
];

/// `POST /v1/device/events`: 1 to 50 events.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeviceEventsRequest {
    /// The events, oldest first.
    pub events: Vec<DeviceEvent>,
}

impl crate::contract::Validate for DeviceEventsRequest {
    fn validate(&self) -> Result<(), crate::contract::ContractError> {
        use crate::contract::check;
        check(
            (1..=50).contains(&self.events.len()),
            "events",
            "1 to 50 events",
        )?;
        for (i, e) in self.events.iter().enumerate() {
            let DeviceEvent::RemovalAttempt { kind, at, .. } = e;
            let mut b = kind.bytes();
            check(
                kind.len() <= 40
                    && b.next().is_some_and(|c| c.is_ascii_lowercase())
                    && b.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_'),
                format!("events.{i}.kind"),
                "a short code",
            )?;
            check(
                crate::contract::is_iso_datetime(at),
                format!("events.{i}.at"),
                "an RFC 3339 time",
            )?;
        }
        Ok(())
    }
}

/// What became of one event: stored (and alerted), or a resend of one already stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeviceEventResult {
    /// Stored, and alerted (or counted on the open alert).
    Accepted,
    /// The same `event_id` was already stored: nothing more happened.
    Duplicate,
}

/// One event's result, in the order sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceEventOutcome {
    /// What became of it.
    pub result: DeviceEventResult,
    /// Its `event_id`, when it had one.
    #[serde(default)]
    pub event_id: Option<Uuid>,
}

/// The answer to `POST /v1/device/events` (unknown fields ignored).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceEventsResponse {
    /// How many were stored.
    pub accepted: u32,
    /// A result per event (an older server sends none).
    #[serde(default)]
    pub results: Vec<DeviceEventOutcome>,
}

/// What a device may acknowledge.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AcknowledgementKind {
    /// A held downgrade (OK-142b).
    Downgrade,
}

impl crate::contract::Validate for Acknowledgement {
    fn validate(&self) -> Result<(), crate::contract::ContractError> {
        crate::contract::check(
            self.version >= 1,
            "version",
            "a policy revision (at least 1)",
        )
    }
}

/// `POST /v1/device/leaving` (Batch 2b gate, CCc-3): this family device, signed with its own
/// device key, says this computer is leaving for another family's link request. Only this proof
/// (or its own family's word) ends it there when that request's enrolment completes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeviceLeaving {
    /// The link request this computer just opened.
    pub link_request_id: Uuid,
}

impl crate::contract::Validate for DeviceLeaving {
    fn validate(&self) -> Result<(), crate::contract::ContractError> {
        Ok(())
    }
}

/// The answer to `POST /v1/device/leaving`: `recorded`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceLeavingResponse {
    /// `recorded`.
    pub status: String,
}

/// The answer to an acknowledgement: when it was first recorded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AcknowledgementResponse {
    /// `downgrade`.
    pub kind: AcknowledgementKind,
    /// The version acknowledged.
    pub version: u32,
    /// When it was first recorded.
    #[serde(with = "crate::ts::option", default)]
    pub acknowledged_at: Option<DateTime<Utc>>,
}

/// Licence status reported in heartbeats.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum LicenseStatus {
    /// Paid and current.
    Active,
    /// Lapsed but within the grace period.
    Grace,
    /// Lapsed past grace.
    Inactive,
    /// A status this agent does not know.
    #[default]
    #[serde(other)]
    Unknown,
}

/// The heartbeat `license` object: `{status, grace_ends_at?}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct LicenseInfo {
    /// Licence status.
    pub status: LicenseStatus,
    /// End of the grace period, when in grace.
    #[serde(with = "crate::ts::option", skip_serializing_if = "Option::is_none")]
    pub grace_ends_at: Option<DateTime<Utc>>,
}

fn lenient_license<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<LicenseInfo>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(v.and_then(|v| serde_json::from_value(v).ok()))
}

/// Why the server refuses service to this user/organization (`403`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LicenseBlock {
    /// `subscription_inactive`: the organization's licence lapsed past grace.
    SubscriptionInactive,
    /// `seat_unavailable`: this user has no licensed seat.
    SeatUnavailable,
}

impl LicenseBlock {
    /// Maps a server error code.
    pub fn from_code(code: &str) -> Option<Self> {
        match code {
            "subscription_inactive" => Some(Self::SubscriptionInactive),
            "seat_unavailable" => Some(Self::SeatUnavailable),
            _ => None,
        }
    }

    /// The server error code.
    pub fn code(self) -> &'static str {
        match self {
            Self::SubscriptionInactive => "subscription_inactive",
            Self::SeatUnavailable => "seat_unavailable",
        }
    }

    /// Text shown to the employee.
    pub fn message(self) -> &'static str {
        self.message_in(crate::i18n::Lang::En)
    }

    /// The same, in `lang`.
    pub fn message_in(self, lang: crate::i18n::Lang) -> &'static str {
        let m = lang.messages();
        match self {
            Self::SubscriptionInactive => m.license_inactive,
            Self::SeatUnavailable => m.license_no_seat,
        }
    }
}

/// A task in a [`DeviceProject`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceTask {
    /// Task id.
    pub id: String,
    /// Display name.
    pub name: String,
}

/// A project the device's user can book time to (`GET /v1/device/projects`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceProject {
    /// Project id.
    pub id: String,
    /// Display name.
    pub name: String,
    /// Open tasks (may be empty or omitted).
    #[serde(default)]
    pub tasks: Vec<DeviceTask>,
}

/// Accepts both `[...]` and `{"projects": [...]}`.
#[derive(Deserialize)]
#[serde(untagged)]
enum DeviceProjectList {
    Bare(Vec<DeviceProject>),
    Wrapped { projects: Vec<DeviceProject> },
}

/// Time worked so far today (`GET /v1/device/work-limits`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkedToday {
    /// The person's local date (in [`WorkLimits::timezone`]).
    pub date: NaiveDate,
    /// Seconds worked on that date, the running session left out when asked.
    pub worked_seconds: u64,
}

/// Time worked so far this week (`GET /v1/device/work-limits`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkedWeek {
    /// Monday of the ISO week.
    pub period_start: NaiveDate,
    /// Seconds worked in the week, the running session left out when asked.
    pub worked_seconds: u64,
}

/// `GET /v1/device/work-limits` with `enabled: true` (Stage 4 F4): the person's daily
/// and weekly limits and the time worked so far. Sessions count on the local day they
/// start on. Read only by the agent, for local warnings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkLimits {
    /// Server time of the figures.
    #[serde(with = "crate::ts")]
    pub as_of: DateTime<Utc>,
    /// IANA time zone the dates are in.
    pub timezone: String,
    /// Daily limit (`None` = no daily limit).
    #[serde(default)]
    pub daily_minutes: Option<u32>,
    /// Weekly limit (`None` = no weekly limit).
    #[serde(default)]
    pub weekly_minutes: Option<u32>,
    /// Today so far.
    pub today: WorkedToday,
    /// This week so far.
    pub week: WorkedWeek,
}

/// Today's shift (`GET /v1/device/schedule-today`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScheduledShift {
    /// Shift start.
    #[serde(with = "crate::ts")]
    pub start_at: DateTime<Utc>,
    /// Shift end.
    #[serde(with = "crate::ts")]
    pub end_at: DateTime<Utc>,
}

/// Why today is not a working day.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DayOff {
    /// An organization holiday.
    Holiday,
    /// Today's shift was cancelled.
    Cancelled,
    /// Approved full-day leave.
    Leave,
    /// A reason this agent does not know (still a day off).
    #[serde(other)]
    Other,
}

/// `GET /v1/device/schedule-today` (Stage 4 F3): the person's working hours today, so
/// reminders stay inside them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScheduleToday {
    /// The person's local date.
    pub date: NaiveDate,
    /// IANA time zone of `date`.
    pub timezone: String,
    /// `false`: no schedule (the agent uses the hours the person set).
    pub scheduled: bool,
    /// Today's shift; `None` with `scheduled` means not a working day.
    #[serde(default)]
    pub shift: Option<ScheduledShift>,
    /// A holiday, cancelled shift or full-day leave: no reminders.
    #[serde(default)]
    pub day_off: Option<DayOff>,
}

/// `POST /v1/ingestion/event-batches` request.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EventBatchRequest {
    /// Random batch id (UUIDv4).
    pub batch_id: Uuid,
    /// Device clock at send time (server derives the clock offset from it).
    #[serde(with = "crate::ts")]
    pub sent_at: DateTime<Utc>,
    /// 1..=500 envelopes, oldest first.
    pub events: Vec<Envelope>,
}

/// Per-event ingestion status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EventStatus {
    /// Stored.
    Accepted,
    /// Already stored earlier (idempotent replay).
    Duplicate,
    /// Invalid; will never be accepted.
    Rejected,
    /// A status this agent does not know; the event is kept and retried.
    #[serde(other)]
    Unknown,
}

/// One entry of the ingestion `results` array.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EventResult {
    /// Event id.
    pub event_id: Uuid,
    /// Status.
    pub status: EventStatus,
    /// Reason code for `rejected`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// `POST /v1/ingestion/event-batches` response (`200`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EventBatchResponse {
    /// Server clock.
    #[serde(default, with = "crate::ts::option")]
    pub server_time: Option<DateTime<Utc>>,
    /// Per-event results.
    #[serde(default)]
    pub results: Vec<EventResult>,
}

/// Screenshot image content type.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ImageContentType {
    /// `image/webp`
    #[serde(rename = "image/webp")]
    Webp,
    /// `image/jpeg`
    #[serde(rename = "image/jpeg")]
    Jpeg,
}

impl ImageContentType {
    /// MIME string.
    pub fn as_str(self) -> &'static str {
        match self {
            ImageContentType::Webp => "image/webp",
            ImageContentType::Jpeg => "image/jpeg",
        }
    }
}

/// `POST /v1/screenshots/upload-intents` request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UploadIntentRequest {
    /// Active session.
    pub session_id: Uuid,
    /// Image type that will be uploaded.
    pub content_type: ImageContentType,
}

/// `POST /v1/screenshots/upload-intents` response (`201`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UploadIntentResponse {
    /// Screenshot id.
    pub screenshot_id: String,
    /// Presigned PUT URL.
    pub upload_url: String,
    /// Headers that must accompany the PUT.
    #[serde(default)]
    pub upload_headers: BTreeMap<String, String>,
    /// URL expiry.
    #[serde(default, with = "crate::ts::option")]
    pub expires_at: Option<DateTime<Utc>>,
    /// The policy blurs this screenshot (the server's word; the agent also blurs when its
    /// own policy says so).
    #[serde(default)]
    pub blur: bool,
}

/// `POST /v1/screenshots/complete` request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CompleteRequest {
    /// Screenshot id from the intent.
    pub screenshot_id: String,
    /// Capture time.
    #[serde(with = "crate::ts")]
    pub captured_at: DateTime<Utc>,
    /// Lower-case hex SHA-256 of the uploaded bytes.
    pub sha256: String,
    /// Uploaded byte count.
    pub bytes: u64,
    /// Image width.
    pub width: u32,
    /// Image height.
    pub height: u32,
    /// The image was blurred before it was encoded.
    pub blurred: bool,
}

/// `POST /v1/screenshots/complete` response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct CompleteResponse {
    /// `verifying`.
    pub status: String,
}

/// API failure.
#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum ApiError {
    /// No HTTP response (network down, DNS, TLS, timeout).
    #[error("network error: {0}")]
    Transport(String),
    /// `401 device_revoked`.
    #[error("device credential revoked")]
    DeviceRevoked,
    /// The client has no device credential.
    #[error("device is not enrolled")]
    NotEnrolled,
    /// `403 subscription_inactive` / `403 seat_unavailable`.
    #[error("{}", .0.message())]
    LicenseUnavailable(LicenseBlock),
    /// Any other non-2xx status.
    #[error("HTTP {status}{}", code.as_deref().map(|c| format!(" ({c})")).unwrap_or_default())]
    Http {
        /// Status code.
        status: u16,
        /// Error code from the body, if present.
        code: Option<String>,
    },
    /// A 2xx response whose body could not be decoded.
    #[error("could not decode response: {0}")]
    Decode(String),
}

impl ApiError {
    /// `true` for errors worth retrying with backoff.
    pub fn is_retryable(&self) -> bool {
        match self {
            ApiError::Transport(_) | ApiError::Decode(_) => true,
            ApiError::Http { status, .. } => *status >= 500 || *status == 429 || *status == 408,
            ApiError::DeviceRevoked | ApiError::NotEnrolled | ApiError::LicenseUnavailable(_) => {
                false
            }
        }
    }

    /// The server error code, if any.
    pub fn code(&self) -> Option<&str> {
        match self {
            ApiError::Http { code, .. } => code.as_deref(),
            ApiError::DeviceRevoked => Some("device_revoked"),
            ApiError::LicenseUnavailable(b) => Some(b.code()),
            _ => None,
        }
    }
}

/// Extracts `error.code` (standard error envelope) or a top-level `code`.
pub fn error_code(body: &[u8]) -> Option<String> {
    let v: serde_json::Value = serde_json::from_slice(body).ok()?;
    v.get("error")
        .and_then(|e| e.get("code"))
        .or_else(|| v.get("code"))
        .and_then(|c| c.as_str())
        .map(|s| s.chars().take(100).collect())
}

/// A refused signature is signed again only when what the refusal taught moved the offset by
/// at least this much (otherwise the clock was not the problem).
const SIGNATURE_RETRY_MIN_SHIFT_S: i64 = 2;

/// The server's clock in an error answer (D1: a signature refusal is `{error, server_time}`;
/// also read from `error.details.server_time`).
fn server_time_of(body: &[u8]) -> Option<DateTime<Utc>> {
    let v: serde_json::Value = serde_json::from_slice(body).ok()?;
    v.get("server_time")
        .or_else(|| v.get("error")?.get("details")?.get("server_time"))
        .and_then(|t| t.as_str())
        .and_then(crate::ts::parse)
}

fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Normalises a server URL: trims whitespace and trailing `/`, strips a `/v1` suffix.
pub fn normalize_base_url(url: &str) -> String {
    let mut u = url.trim().trim_end_matches('/').to_owned();
    if u.ends_with("/v1") {
        u.truncate(u.len() - 3);
    }
    u
}

/// Blocking client for the agent endpoints.
#[derive(Clone)]
pub struct ApiClient {
    base: String,
    transport: Arc<dyn HttpTransport>,
    credential: Option<String>,
    signer: Option<Arc<crate::device_key::DeviceSigner>>,
    /// The wall clock signatures are dated with (`Utc::now()` when unset).
    wall: Option<Arc<dyn crate::clock::Clock>>,
    /// Where the server's clock is learned to (else the signer's).
    server_clock: Option<Arc<crate::device_key::ServerClock>>,
}

impl std::fmt::Debug for ApiClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ApiClient")
            .field("base", &self.base)
            .field(
                "credential",
                &self.credential.as_ref().map(|_| "<redacted>"),
            )
            .finish()
    }
}

impl ApiClient {
    /// Creates a client for `base_url` (e.g. `https://track.example.com`).
    pub fn new(base_url: &str, transport: Arc<dyn HttpTransport>) -> Self {
        Self {
            base: normalize_base_url(base_url),
            transport,
            credential: None,
            signer: None,
            wall: None,
            server_clock: None,
        }
    }

    /// Signs every authenticated call with the device key (`x-ok-sig`, OK-157 AC4).
    pub fn with_signer(mut self, signer: Arc<crate::device_key::DeviceSigner>) -> Self {
        self.signer = Some(signer);
        self
    }

    /// Dates signatures with `clock`'s wall clock (the agent's clock; tests use a fake one).
    pub fn with_clock(mut self, clock: Arc<dyn crate::clock::Clock>) -> Self {
        self.wall = Some(clock);
        self
    }

    /// Learns the server's clock into `clock` from every response (D1). Without it, a client
    /// with a signer learns into the signer's.
    pub fn with_server_clock(mut self, clock: Arc<crate::device_key::ServerClock>) -> Self {
        self.server_clock = Some(clock);
        self
    }

    /// Where the server's clock is learned to, if anywhere.
    pub fn server_clock(&self) -> Option<&Arc<crate::device_key::ServerClock>> {
        self.server_clock
            .as_ref()
            .or_else(|| self.signer.as_ref().map(|s| s.server_clock()))
    }

    fn wall_now(&self) -> DateTime<Utc> {
        self.wall.as_ref().map_or_else(Utc::now, |c| c.wall())
    }

    /// The request signer, if any.
    pub fn signer(&self) -> Option<&Arc<crate::device_key::DeviceSigner>> {
        self.signer.as_ref()
    }

    /// Sets the device credential used as `Authorization: Device <credential>`.
    pub fn with_credential(mut self, credential: impl Into<String>) -> Self {
        self.credential = Some(credential.into());
        self
    }

    /// The normalised base URL.
    pub fn base_url(&self) -> &str {
        &self.base
    }

    fn url(&self, path: &str) -> String {
        format!("{}/v1{}", self.base, path)
    }

    fn call<T: DeserializeOwned>(
        &self,
        method: Method,
        url: String,
        body: Option<Vec<u8>>,
        authenticated: bool,
    ) -> Result<T, ApiError> {
        let resp = self.exchange(method, url, body, authenticated, &[])?;
        Self::decode(&resp)
    }

    fn decode<T: DeserializeOwned>(resp: &HttpResponse) -> Result<T, ApiError> {
        let body = if resp.body.is_empty() {
            b"{}".as_slice()
        } else {
            &resp.body
        };
        serde_json::from_slice(body).map_err(|e| ApiError::Decode(e.to_string()))
    }

    /// One call: a 2xx response as it came (headers included), anything else as an error.
    fn exchange(
        &self,
        method: Method,
        url: String,
        body: Option<Vec<u8>>,
        authenticated: bool,
        extra_headers: &[(&str, &str)],
    ) -> Result<HttpResponse, ApiError> {
        let resp = self.exchange_raw(method, url, body, authenticated, extra_headers)?;
        Self::check(resp)
    }

    /// A 2xx response as it came, anything else as an error.
    fn check(resp: HttpResponse) -> Result<HttpResponse, ApiError> {
        if (200..300).contains(&resp.status) {
            return Ok(resp);
        }
        let code = error_code(&resp.body);
        if resp.status == 401 && code.as_deref() == Some("device_revoked") {
            return Err(ApiError::DeviceRevoked);
        }
        if resp.status == 403 {
            if let Some(block) = code.as_deref().and_then(LicenseBlock::from_code) {
                return Err(ApiError::LicenseUnavailable(block));
            }
        }
        Err(ApiError::Http {
            status: resp.status,
            code,
        })
    }

    /// One call, signed when authenticated (and signed again once after a refusal that taught
    /// the server's clock, D1): the response whatever its status.
    fn exchange_raw(
        &self,
        method: Method,
        url: String,
        body: Option<Vec<u8>>,
        authenticated: bool,
        extra_headers: &[(&str, &str)],
    ) -> Result<HttpResponse, ApiError> {
        let mut headers = vec![
            ("accept".to_owned(), "application/json".to_owned()),
            (
                "user-agent".to_owned(),
                format!("rd-agent/{}", crate::AGENT_VERSION),
            ),
        ];
        if body.is_some() {
            headers.push(("content-type".to_owned(), "application/json".to_owned()));
        }
        for (k, v) in extra_headers {
            headers.push(((*k).to_owned(), (*v).to_owned()));
        }
        if authenticated {
            let cred = self.credential.as_ref().ok_or(ApiError::NotEnrolled)?;
            headers.push(("authorization".to_owned(), format!("Device {cred}")));
        }
        let signer = self.signer.as_ref().filter(|_| authenticated);
        let req = HttpRequest {
            method,
            url,
            headers,
            body,
        };
        // The offset this request is signed with (its answer's `Date` may change it).
        let used = signer.map(|s| s.offset_s());
        let resp = self.send_signed(&req, signer)?;
        // D1: a signature refused because this computer's clock is off is signed again, once,
        // with the server's clock the refusal taught (its `server_time`, or its `Date`).
        if let (Some(signer), Some(used)) = (signer, used) {
            if resp.status == 401 && error_code(&resp.body).as_deref() != Some("device_revoked") {
                if let Some(server) = server_time_of(&resp.body) {
                    signer.observe_server_time(server, self.wall_now());
                }
                if (signer.offset_s() - used).abs() >= SIGNATURE_RETRY_MIN_SHIFT_S {
                    log::info!(
                        "the request signature was refused: this computer's clock is {} s off the server's; signing again",
                        signer.offset_s()
                    );
                    return self.send_signed(&req, Some(signer));
                }
            }
        }
        Ok(resp)
    }

    /// Sends `req`, signed now by `signer` when given, and learns the server's clock from the
    /// answer's `Date`, whatever its status (D1).
    fn send_signed(
        &self,
        req: &HttpRequest,
        signer: Option<&Arc<crate::device_key::DeviceSigner>>,
    ) -> Result<HttpResponse, ApiError> {
        let mut req = req.clone();
        if let Some(signer) = signer {
            req.headers.push((
                crate::device_key::SIGNATURE_HEADER.to_owned(),
                signer.header(
                    req.method.as_str(),
                    &req.url,
                    req.body.as_deref(),
                    self.wall_now(),
                ),
            ));
        }
        let resp = self
            .transport
            .send(req)
            .map_err(|e| ApiError::Transport(e.0))?;
        if let (Some(clock), Some(date)) = (self.server_clock(), resp.header("date")) {
            clock.observe_http_date(date, self.wall_now());
        }
        Ok(resp)
    }

    fn json<T: Serialize>(v: &T) -> Result<Vec<u8>, ApiError> {
        serde_json::to_vec(v).map_err(|e| ApiError::Decode(e.to_string()))
    }

    /// `POST /v1/devices/enroll` (public).
    pub fn enroll(&self, req: &EnrollRequest) -> Result<EnrollResponse, ApiError> {
        self.call(
            Method::Post,
            self.url("/devices/enroll"),
            Some(Self::json(req)?),
            false,
        )
    }

    /// `POST /v1/devices/enroll` (public) with a device key (OK-157).
    pub fn enroll_family(
        &self,
        req: &FamilyEnrollRequest,
    ) -> Result<FamilyEnrollResponse, ApiError> {
        self.call(
            Method::Post,
            self.url("/devices/enroll"),
            Some(Self::json(req)?),
            false,
        )
    }

    /// `POST /v1/devices/enrollment-requests` (public, G26): on a computer IT deployed, asks
    /// the server to email the person a one-time code. The answer is the same whether or not
    /// the email belongs to someone who can connect.
    pub fn request_email_code(&self, req: &EmailCodeRequest) -> Result<(), ApiError> {
        let _: serde_json::Value = self.call(
            Method::Post,
            self.url("/devices/enrollment-requests"),
            Some(Self::json(req)?),
            false,
        )?;
        Ok(())
    }

    /// `POST /v1/devices/link-requests` (public): starts signing in from the browser.
    pub fn create_link_request(
        &self,
        req: &LinkRequestCreate,
    ) -> Result<LinkRequestCreated, ApiError> {
        self.call(
            Method::Post,
            self.url("/devices/link-requests"),
            Some(Self::json(req)?),
            false,
        )
    }

    /// `POST /v1/devices/link-requests/{id}/token` (public, authorised by the poll secret):
    /// `pending` until the person confirms in the browser, then the enrollment code once.
    /// `410 link_denied` / `410 link_expired` / `404 not_found` end the request.
    pub fn poll_link_token(
        &self,
        request_id: &str,
        req: &LinkTokenRequest,
    ) -> Result<LinkTokenResponse, ApiError> {
        self.call(
            Method::Post,
            self.url(&format!(
                "/devices/link-requests/{}/token",
                percent_encode(request_id)
            )),
            Some(Self::json(req)?),
            false,
        )
    }

    /// `POST /v1/device/heartbeat`.
    pub fn heartbeat(&self, req: &HeartbeatRequest) -> Result<HeartbeatResponse, ApiError> {
        self.call(
            Method::Post,
            self.url("/device/heartbeat"),
            Some(Self::json(req)?),
            true,
        )
    }

    /// `POST /v1/device/heartbeat` with any body shape (family mode sends `heartbeat.v1`, or the
    /// Track shape).
    pub fn post_heartbeat<T: Serialize>(&self, body: &T) -> Result<HeartbeatResponse, ApiError> {
        self.call(
            Method::Post,
            self.url("/device/heartbeat"),
            Some(Self::json(body)?),
            true,
        )
    }

    /// `POST /v1/device/leaving` (CCc-3): signed with this device's key.
    pub fn device_leaving(&self, req: &DeviceLeaving) -> Result<DeviceLeavingResponse, ApiError> {
        self.call(
            Method::Post,
            self.url("/device/leaving"),
            Some(Self::json(req)?),
            true,
        )
    }

    /// `POST /v1/device/usage` (`usage.v1`, OK-117).
    pub fn post_usage(
        &self,
        body: &crate::family_usage::UsageV1,
    ) -> Result<crate::family_usage::UsageResponse, ApiError> {
        self.call(
            Method::Post,
            self.url("/device/usage"),
            Some(Self::json(body)?),
            true,
        )
    }

    /// `GET /v1/device/lists/:name?version=` (OK-1001): the signed list, or `None` when the
    /// version `held` is current (304). Verified by the caller ([`crate::signed_lists`]).
    pub fn signed_list(
        &self,
        name: &str,
        held: Option<i64>,
    ) -> Result<Option<crate::family_rules::SignedEnvelope>, ApiError> {
        let mut path = format!("/device/lists/{name}");
        if let Some(v) = held {
            path.push_str(&format!("?version={v}"));
        }
        let resp = self.exchange_raw(Method::Get, self.url(&path), None, true, &[])?;
        if resp.status == 304 {
            return Ok(None);
        }
        Self::decode(&Self::check(resp)?).map(Some)
    }

    /// `GET /v1/device/family-rules`: the signed envelope (verified by the caller).
    pub fn family_rules(&self) -> Result<crate::family_rules::SignedEnvelope, ApiError> {
        self.call(Method::Get, self.url("/device/family-rules"), None, true)
    }

    /// `GET /v1/device/transparency` (OK-129): what the child's parents can see, signed by the
    /// device like every device call.
    pub fn transparency(&self) -> Result<Transparency, ApiError> {
        self.call(Method::Get, self.url("/device/transparency"), None, true)
    }

    /// `POST /v1/device/requests` (`device-request.v1`, OK-122): ask for more time or to unblock
    /// a site. 409 `request_open`, 429 `rate_limited`, 403 `requests_disabled` and 422
    /// `protected_resource` come back as [`ApiError::Http`] with their code.
    ///
    /// The body declares the minor its fields need ([`DeviceRequestV1::declared`]: minor 1 with
    /// `client_request_id` or `local_date`, CCb-3). A server that reads a lower minor answers
    /// 400 `unsupported_minor {max_minor}`: that is the answer (servers deploy first, arch §5.1
    /// rule 4), never a resend with fewer fields.
    pub fn create_device_request(
        &self,
        req: &DeviceRequestV1,
    ) -> Result<DeviceRequestCreated, ApiError> {
        let body = req.clone().declared();
        let resp = self.exchange(
            Method::Post,
            self.url("/device/requests"),
            Some(Self::json(&body)?),
            true,
            &[],
        )?;
        Self::decode(&resp)
    }

    /// `GET /v1/device/requests` (OK-160) with the last `ETag` as `If-None-Match`: `None` on
    /// 304 (nothing changed), else the list and its new `ETag`.
    pub fn device_requests(
        &self,
        etag: Option<&str>,
    ) -> Result<Option<(DeviceRequestList, Option<String>)>, ApiError> {
        let inm: Vec<(&str, &str)> = etag.map(|e| ("if-none-match", e)).into_iter().collect();
        match self.exchange(Method::Get, self.url("/device/requests"), None, true, &inm) {
            Ok(resp) => {
                let list = Self::decode(&resp)?;
                Ok(Some((list, resp.header("etag").map(str::to_owned))))
            }
            Err(ApiError::Http { status: 304, .. }) => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// `GET /v1/device/sync?revision=` (long-poll ≤ 25 s): `Some` on a change, `None` on 304.
    pub fn device_sync(&self, revision: i64) -> Result<Option<DeviceSyncResponse>, ApiError> {
        let url = self.url(&format!("/device/sync?revision={}", revision.max(0)));
        match self.call::<serde_json::Value>(Method::Get, url, None, true) {
            Ok(v) if v.as_object().is_some_and(|o| o.is_empty()) => Ok(None),
            Ok(v) => serde_json::from_value(v)
                .map(Some)
                .map_err(|e| ApiError::Decode(e.to_string())),
            Err(ApiError::Http { status: 304, .. }) => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// `GET /v1/device/policy[?project_id=…]`.
    pub fn policy(&self, project_id: Option<&str>) -> Result<SignedPolicy, ApiError> {
        let mut url = self.url("/device/policy");
        if let Some(p) = project_id {
            url.push_str("?project_id=");
            url.push_str(&percent_encode(p));
        }
        self.call(Method::Get, url, None, true)
    }

    /// `GET /v1/device/projects` — the projects (and their open tasks) this device's
    /// user can book time to, for the tray's pickers. A `404` means an older server
    /// that does not offer it
    /// and the tray falls back to "No project".
    pub fn projects(&self) -> Result<Vec<DeviceProject>, ApiError> {
        let list: DeviceProjectList =
            self.call(Method::Get, self.url("/device/projects"), None, true)?;
        Ok(match list {
            DeviceProjectList::Bare(v) | DeviceProjectList::Wrapped { projects: v } => v,
        })
    }

    /// `GET /v1/device/work-limits[?exclude_session_id=…]` — `None` when the plan has
    /// no work limits (`enabled: false`). `exclude` is the running session, which the
    /// agent counts itself.
    pub fn work_limits(&self, exclude: Option<Uuid>) -> Result<Option<WorkLimits>, ApiError> {
        let mut url = self.url("/device/work-limits");
        if let Some(id) = exclude {
            url.push_str("?exclude_session_id=");
            url.push_str(&id.to_string());
        }
        let v: serde_json::Value = self.call(Method::Get, url, None, true)?;
        if v.get("enabled").and_then(serde_json::Value::as_bool) != Some(true) {
            return Ok(None);
        }
        serde_json::from_value(v)
            .map(Some)
            .map_err(|e| ApiError::Decode(e.to_string()))
    }

    /// `GET /v1/device/schedule-today`.
    pub fn schedule_today(&self) -> Result<ScheduleToday, ApiError> {
        self.call(Method::Get, self.url("/device/schedule-today"), None, true)
    }

    /// Serializes a batch request.
    pub fn encode_batch(req: &EventBatchRequest) -> Result<Vec<u8>, ApiError> {
        Self::json(req)
    }

    /// `POST /v1/ingestion/event-batches` with a pre-serialized body.
    pub fn send_batch_bytes(&self, body: Vec<u8>) -> Result<EventBatchResponse, ApiError> {
        self.call(
            Method::Post,
            self.url("/ingestion/event-batches"),
            Some(body),
            true,
        )
    }

    /// `POST /v1/screenshots/upload-intents`.
    pub fn upload_intent(
        &self,
        req: &UploadIntentRequest,
    ) -> Result<UploadIntentResponse, ApiError> {
        self.call(
            Method::Post,
            self.url("/screenshots/upload-intents"),
            Some(Self::json(req)?),
            true,
        )
    }

    /// `PUT` the image to the presigned URL (no device credential is sent there).
    pub fn upload_object(
        &self,
        intent: &UploadIntentResponse,
        content_type: ImageContentType,
        bytes: Vec<u8>,
    ) -> Result<(), ApiError> {
        let mut headers: Vec<(String, String)> = intent
            .upload_headers
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        if !headers
            .iter()
            .any(|(k, _)| k.eq_ignore_ascii_case("content-type"))
        {
            headers.push(("content-type".to_owned(), content_type.as_str().to_owned()));
        }
        let resp = self
            .transport
            .send(HttpRequest {
                method: Method::Put,
                url: intent.upload_url.clone(),
                headers,
                body: Some(bytes),
            })
            .map_err(|e| ApiError::Transport(e.0))?;
        if (200..300).contains(&resp.status) {
            Ok(())
        } else {
            Err(ApiError::Http {
                status: resp.status,
                code: None,
            })
        }
    }

    /// `POST /v1/screenshots/complete`.
    pub fn complete_screenshot(&self, req: &CompleteRequest) -> Result<CompleteResponse, ApiError> {
        self.call(
            Method::Post,
            self.url("/screenshots/complete"),
            Some(Self::json(req)?),
            true,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::FakeTransport;
    use chrono::TimeZone;
    use serde_json::json;

    #[test]
    fn transparency_reads_every_fixture_case() {
        let cases: serde_json::Value =
            serde_json::from_str(include_str!("../tests/fixtures/transparency.v1.json")).unwrap();
        for case in cases["valid"].as_array().unwrap() {
            let t: Transparency = serde_json::from_value(case["body"].clone()).unwrap();
            assert!(!t.title.is_empty() && !t.adults.is_empty() && !t.devices.is_empty());
            assert!(t.facts.is_object());
        }
        let first: Transparency =
            serde_json::from_value(cases["valid"][0]["body"].clone()).unwrap();
        assert_eq!(first.title, "Ce qu’Ana et Marc Moreno peuvent voir");
        assert_eq!((first.tier.as_str(), first.teen), ("detail", false));
        assert_eq!(first.adults[1].name, "Marc Moreno");
        assert_eq!(first.never_sees.len(), 1);
        let d = &first.devices[0];
        assert_eq!(
            (d.effective.as_str(), d.line.as_str(), d.admin),
            ("on", "child.protection.computer", false)
        );
    }

    #[test]
    fn heartbeat_answer_reads_signed_lists_and_ignores_a_malformed_one() {
        let r: HeartbeatResponse = serde_json::from_value(json!({
            "policy_revision": 4, "signed_lists": {"gambling": 2, "social": 6}
        }))
        .unwrap();
        let lists = r.signed_lists.expect("signed_lists");
        assert_eq!((lists["gambling"], lists["social"]), (2, 6));
        for bad in [json!({"social": "six"}), json!(["social"])] {
            let r: HeartbeatResponse =
                serde_json::from_value(json!({"policy_revision": 4, "signed_lists": bad})).unwrap();
            assert_eq!(r.signed_lists, None);
        }
        let old: HeartbeatResponse = serde_json::from_value(json!({"policy_revision": 4})).unwrap();
        assert_eq!(old.signed_lists, None);
    }

    #[test]
    fn heartbeat_answer_reads_used_elsewhere_and_ignores_a_malformed_one() {
        let r: HeartbeatResponse = serde_json::from_value(json!({
            "policy_revision": 4, "server_time": "2026-11-02T20:00:00.000Z",
            "used_elsewhere": {"local_date": "2026-11-02", "minutes": 95, "as_of": "2026-11-02T19:58:00.000Z"}
        }))
        .unwrap();
        let u = r.used_elsewhere.expect("used_elsewhere");
        assert_eq!((u.local_date.as_str(), u.minutes), ("2026-11-02", 95));
        assert!(u.as_of.is_some());
        let none: HeartbeatResponse =
            serde_json::from_value(json!({"policy_revision": 4})).unwrap();
        assert_eq!(none.used_elsewhere, None);
        let bad: HeartbeatResponse = serde_json::from_value(
            json!({"policy_revision": 4, "used_elsewhere": {"minutes": -1}}),
        )
        .unwrap();
        assert_eq!(bad.used_elsewhere, None);
    }

    #[test]
    fn connects_to_the_server_the_build_names_and_none_otherwise() {
        match option_env!("OPENKIN_DEFAULT_SERVER_URL") {
            Some(s) if !s.trim().is_empty() => assert_eq!(default_server_url(), Some(s.trim())),
            _ => assert_eq!(default_server_url(), None),
        }
    }

    #[test]
    fn enroll_request_and_response_shapes() {
        let t = FakeTransport::new();
        t.push(
            201,
            json!({"device_id": "d1", "user_id": "u1", "organization_id": "o1",
                   "device_credential": "secret",
                   "policy_signing_key": {"key_id": "k1", "public_key_b64": "AAAA"},
                   "extra": true}),
        );
        let api = ApiClient::new("https://x.test/v1/", t.clone());
        let resp = api
            .enroll(&EnrollRequest {
                enrollment_code: "ABCDEFGHJK".into(),
                device_name: "laptop".into(),
                os: Os::Macos,
                os_version: "15.1".into(),
                agent_version: "0.1.0".into(),
            })
            .unwrap();
        assert_eq!(resp.device_credential, "secret");
        let req = t.requests().remove(0);
        assert_eq!(req.url, "https://x.test/v1/devices/enroll");
        assert!(!req.headers.iter().any(|(k, _)| k == "authorization"));
        let body: serde_json::Value = serde_json::from_slice(&req.body.unwrap()).unwrap();
        assert_eq!(
            body,
            json!({"enrollment_code": "ABCDEFGHJK", "device_name": "laptop", "os": "macos",
                   "os_version": "15.1", "agent_version": "0.1.0"})
        );
    }

    #[test]
    fn link_requests_are_public_and_lenient() {
        let t = FakeTransport::new();
        let api = ApiClient::new("https://x.test", t.clone()).with_credential("never-sent");
        t.push(
            201,
            json!({"request_id": "r/1", "user_code": "ABCD-2345", "poll_secret": "s3cret",
                   "approve_url": "https://x.test/connect/r1", "expires_at": "2026-10-31T10:10:00Z",
                   "interval_seconds": 3, "extra": 1}),
        );
        let created = api
            .create_link_request(&LinkRequestCreate {
                device_name: "laptop".into(),
                os: Os::Windows,
                install_fingerprint: "0".repeat(64),
            })
            .unwrap();
        assert_eq!(created.user_code, "ABCD-2345");
        assert_eq!(created.interval_seconds, 3);
        assert_eq!(
            created.expires_at,
            Utc.with_ymd_and_hms(2026, 10, 31, 10, 10, 0).unwrap()
        );
        let req = t.requests().remove(0);
        assert_eq!(req.url, "https://x.test/v1/devices/link-requests");
        assert!(!req.headers.iter().any(|(k, _)| k == "authorization"));
        let body: serde_json::Value = serde_json::from_slice(&req.body.unwrap()).unwrap();
        assert_eq!(
            body,
            json!({"device_name": "laptop", "os": "windows", "install_fingerprint": "0".repeat(64)})
        );

        // The interval defaults when the server leaves it out.
        t.push(
            201,
            json!({"request_id": "r", "user_code": "A", "poll_secret": "s",
                   "approve_url": "u", "expires_at": "2026-10-31T10:10:00Z"}),
        );
        let c = api
            .create_link_request(&LinkRequestCreate {
                device_name: "x".into(),
                os: Os::Linux,
                install_fingerprint: "0".repeat(64),
            })
            .unwrap();
        assert_eq!(c.interval_seconds, 5);

        let secret = LinkTokenRequest {
            poll_secret: "s3cret".into(),
        };
        t.push(200, json!({"status": "pending"}));
        t.push(
            200,
            json!({"status": "approved", "enrollment_code": "ABCDEFGHJK"}),
        );
        t.push(
            410,
            json!({"error": {"code": "link_denied", "message": "x"}}),
        );
        t.push(429, json!({"error": {"code": "rate_limited"}}));
        let p = api.poll_link_token("r/1", &secret).unwrap();
        assert_eq!(p.status, "pending");
        assert_eq!(p.enrollment_code, None);
        let a = api.poll_link_token("r/1", &secret).unwrap();
        assert_eq!(a.enrollment_code.as_deref(), Some("ABCDEFGHJK"));
        let e = api.poll_link_token("r/1", &secret).unwrap_err();
        assert_eq!(e.code(), Some("link_denied"));
        let e = api.poll_link_token("r/1", &secret).unwrap_err();
        assert!(matches!(e, ApiError::Http { status: 429, .. }));
        let reqs = t.requests();
        let poll = &reqs[reqs.len() - 1];
        assert_eq!(
            poll.url,
            "https://x.test/v1/devices/link-requests/r%2F1/token"
        );
        assert!(!poll.headers.iter().any(|(k, _)| k == "authorization"));
        let body: serde_json::Value = serde_json::from_slice(poll.body.as_ref().unwrap()).unwrap();
        assert_eq!(body, json!({"poll_secret": "s3cret"}));
    }

    #[test]
    fn authenticated_calls_send_device_credential_and_map_errors() {
        let t = FakeTransport::new();
        let api = ApiClient::new("http://h", t.clone()).with_credential("c");
        t.push(
            200,
            json!({"server_time": "2026-10-28T09:00:00Z", "policy_revision": 3, "credential_status": "active"}),
        );
        let hb = api
            .heartbeat(&HeartbeatRequest {
                agent_version: "0.1.0".into(),
                client_time: Utc.with_ymd_and_hms(2026, 10, 28, 9, 0, 0).unwrap(),
                permissions: Permissions::default(),
                browser_extensions: vec![crate::browser::BrowserFamily::Firefox],
                outbox_depth: 4,
                applied_policy_revision: 2,
            })
            .unwrap();
        assert_eq!(hb.policy_revision, 3);
        let req = &t.requests()[0];
        assert!(req
            .headers
            .contains(&("authorization".into(), "Device c".into())));
        let body: serde_json::Value = serde_json::from_slice(req.body.as_ref().unwrap()).unwrap();
        assert_eq!(
            body["permissions"],
            json!({"input_monitoring": "unknown", "screen_recording": "unknown", "accessibility": "unknown"})
        );
        assert_eq!(body["client_time"], "2026-10-28T09:00:00Z");
        assert_eq!(body["browser_extensions"], json!(["firefox"]));

        t.push(
            401,
            json!({"error": {"code": "device_revoked", "message": "x"}}),
        );
        assert_eq!(
            api.policy(Some("a b")).unwrap_err(),
            ApiError::DeviceRevoked
        );
        assert!(t.requests()[1]
            .url
            .ends_with("/v1/device/policy?project_id=a%20b"));

        t.push(403, json!({"code": "screenshots_disabled"}));
        let e = api
            .upload_intent(&UploadIntentRequest {
                session_id: Uuid::nil(),
                content_type: ImageContentType::Jpeg,
            })
            .unwrap_err();
        assert_eq!(e.code(), Some("screenshots_disabled"));
        assert!(!e.is_retryable());

        t.push(
            200,
            json!({"projects": [{"id": "p1", "name": "Client A", "tasks": [{"id": "t1", "name": "QA pass"}], "extra": 1}]}),
        );
        let projects = api.projects().unwrap();
        assert_eq!(projects[0].tasks[0].name, "QA pass");
        assert!(t
            .requests()
            .last()
            .unwrap()
            .url
            .ends_with("/v1/device/projects"));
        t.push(200, json!([{"id": "p2", "name": "Internal"}]));
        assert!(api.projects().unwrap()[0].tasks.is_empty());

        t.push_raw(200, b"not json".to_vec());
        assert!(matches!(api.policy(None), Err(ApiError::Decode(_))));
        t.push_raw(503, vec![]);
        assert!(api.policy(None).unwrap_err().is_retryable());
        t.fail_next("connection refused");
        assert!(matches!(api.policy(None), Err(ApiError::Transport(_))));

        let unenrolled = ApiClient::new("http://h", t);
        assert_eq!(unenrolled.policy(None).unwrap_err(), ApiError::NotEnrolled);
    }

    #[test]
    fn license_errors_and_heartbeat_license_field() {
        let t = FakeTransport::new();
        let api = ApiClient::new("http://h", t.clone()).with_credential("c");
        t.push(
            403,
            json!({"error": {"code": "subscription_inactive", "message": "m", "request_id": "r"}}),
        );
        assert_eq!(
            api.policy(None).unwrap_err(),
            ApiError::LicenseUnavailable(LicenseBlock::SubscriptionInactive)
        );
        t.push(
            403,
            json!({"error": {"code": "seat_unavailable", "message": "m"}}),
        );
        let e = api.send_batch_bytes(b"{}".to_vec()).unwrap_err();
        assert_eq!(
            e,
            ApiError::LicenseUnavailable(LicenseBlock::SeatUnavailable)
        );
        assert!(!e.is_retryable());
        assert_eq!(e.code(), Some("seat_unavailable"));
        // Other 403s stay generic.
        t.push(403, json!({"error": {"code": "forbidden"}}));
        assert!(matches!(
            api.policy(None),
            Err(ApiError::Http { status: 403, .. })
        ));

        let parse = |v: serde_json::Value| serde_json::from_value::<HeartbeatResponse>(v).unwrap();
        let r = parse(json!({"policy_revision": 1, "credential_status": "active",
                             "license": {"status": "grace", "grace_ends_at": "2026-11-01T00:00:00Z"}}));
        let lic = r.license.unwrap();
        assert_eq!(lic.status, LicenseStatus::Grace);
        assert_eq!(lic.grace_ends_at, crate::ts::parse("2026-11-01T00:00:00Z"));
        assert_eq!(parse(json!({"policy_revision": 1})).license, None);
        assert_eq!(parse(json!({"license": null})).license, None);
        assert_eq!(parse(json!({"license": "weird"})).license, None);
        assert_eq!(
            parse(json!({"license": {"status": "platinum", "grace_ends_at": "soon"}})).license,
            Some(LicenseInfo {
                status: LicenseStatus::Unknown,
                grace_ends_at: None
            })
        );
        assert_eq!(
            parse(json!({"license": {"status": "inactive"}}))
                .license
                .unwrap()
                .status,
            LicenseStatus::Inactive
        );
    }

    #[test]
    fn work_limits_endpoint() {
        let t = FakeTransport::new();
        let api = ApiClient::new("http://h", t.clone()).with_credential("c");
        t.push(
            200,
            json!({"enabled": true, "as_of": "2026-10-28T15:00:00.000Z", "timezone": "Europe/Riga",
                   "daily_minutes": 480, "weekly_minutes": null,
                   "today": {"date": "2026-10-28", "worked_seconds": 1800},
                   "week": {"period_start": "2026-10-26", "worked_seconds": 5400}, "extra": 1}),
        );
        let session = Uuid::parse_str("6f1c2e7a-3b4d-4e5f-8a9b-0c1d2e3f4a5b").unwrap();
        let l = api.work_limits(Some(session)).unwrap().unwrap();
        assert_eq!(l.daily_minutes, Some(480));
        assert_eq!(l.weekly_minutes, None);
        assert_eq!(l.today.date, NaiveDate::from_ymd_opt(2026, 10, 28).unwrap());
        assert_eq!(l.week.worked_seconds, 5400);
        assert_eq!(l.timezone, "Europe/Riga");
        let req = t.requests().remove(0);
        assert_eq!(req.method, Method::Get);
        assert!(req.url.ends_with(
            "/v1/device/work-limits?exclude_session_id=6f1c2e7a-3b4d-4e5f-8a9b-0c1d2e3f4a5b"
        ));
        assert!(req
            .headers
            .contains(&("authorization".into(), "Device c".into())));

        // Plans without work limits.
        t.push(200, json!({"enabled": false}));
        assert_eq!(api.work_limits(None).unwrap(), None);
        assert!(t.requests()[1].url.ends_with("/v1/device/work-limits"));
        // `enabled: true` without the figures is a decode error (the last good copy stays).
        t.push(200, json!({"enabled": true, "timezone": "UTC"}));
        assert!(matches!(api.work_limits(None), Err(ApiError::Decode(_))));

        t.push(
            401,
            json!({"error": {"code": "device_revoked", "message": "x"}}),
        );
        assert_eq!(api.work_limits(None).unwrap_err(), ApiError::DeviceRevoked);
        t.push(401, json!({"error": {"code": "unauthorized"}}));
        assert!(matches!(
            api.work_limits(None),
            Err(ApiError::Http { status: 401, .. })
        ));
        t.fail_next("connection refused");
        assert!(matches!(api.work_limits(None), Err(ApiError::Transport(_))));
        let unenrolled = ApiClient::new("http://h", t);
        assert_eq!(
            unenrolled.work_limits(None).unwrap_err(),
            ApiError::NotEnrolled
        );
    }

    #[test]
    fn schedule_today_endpoint() {
        let t = FakeTransport::new();
        let api = ApiClient::new("http://h", t.clone()).with_credential("c");
        t.push(
            200,
            json!({"date": "2026-10-28", "timezone": "UTC", "scheduled": true,
                   "shift": {"start_at": "2026-10-28T09:00:00.000Z", "end_at": "2026-10-28T17:00:00.000Z"},
                   "day_off": null}),
        );
        let s = api.schedule_today().unwrap();
        assert!(s.scheduled);
        let shift = s.shift.unwrap();
        assert_eq!(
            shift.start_at,
            crate::ts::parse("2026-10-28T09:00:00Z").unwrap()
        );
        assert_eq!(
            shift.end_at,
            crate::ts::parse("2026-10-28T17:00:00Z").unwrap()
        );
        assert_eq!(s.day_off, None);
        assert!(t.requests()[0].url.ends_with("/v1/device/schedule-today"));

        t.push(
            200,
            json!({"date": "2026-10-28", "timezone": "UTC", "scheduled": true, "shift": null, "day_off": "holiday"}),
        );
        assert_eq!(api.schedule_today().unwrap().day_off, Some(DayOff::Holiday));
        t.push(
            200,
            json!({"date": "2026-10-28", "timezone": "UTC", "scheduled": false, "day_off": "sabbatical"}),
        );
        let s = api.schedule_today().unwrap();
        assert_eq!(s.shift, None);
        assert_eq!(
            s.day_off,
            Some(DayOff::Other),
            "unknown reasons are still a day off"
        );

        t.push(
            401,
            json!({"error": {"code": "device_revoked", "message": "x"}}),
        );
        assert_eq!(api.schedule_today().unwrap_err(), ApiError::DeviceRevoked);
        t.push(404, json!({"error": {"code": "not_found"}}));
        assert!(matches!(
            api.schedule_today(),
            Err(ApiError::Http { status: 404, .. })
        ));
        t.fail_next("offline");
        assert!(matches!(api.schedule_today(), Err(ApiError::Transport(_))));
    }

    #[test]
    fn batch_response_handles_unknown_status() {
        let v = json!({"server_time": "2026-10-28T09:00:00Z", "results": [
            {"event_id": "00000000-0000-0000-0000-000000000000", "status": "accepted"},
            {"event_id": "00000000-0000-0000-0000-000000000001", "status": "rejected", "reason": "unknown_session"},
            {"event_id": "00000000-0000-0000-0000-000000000002", "status": "deferred"}
        ]});
        let r: EventBatchResponse = serde_json::from_value(v).unwrap();
        assert_eq!(r.results[1].reason.as_deref(), Some("unknown_session"));
        assert_eq!(r.results[2].status, EventStatus::Unknown);
    }

    #[test]
    fn upload_uses_presigned_url_without_credential() {
        let t = FakeTransport::new();
        let api = ApiClient::new("http://h", t.clone()).with_credential("c");
        t.push_raw(200, vec![]);
        let intent = UploadIntentResponse {
            screenshot_id: "s".into(),
            upload_url: "http://minio/bucket/key?sig=1".into(),
            upload_headers: [("x-amz-meta-a".to_string(), "1".to_string())].into(),
            expires_at: None,
            blur: false,
        };
        api.upload_object(&intent, ImageContentType::Jpeg, vec![1, 2, 3])
            .unwrap();
        let req = &t.requests()[0];
        assert_eq!(req.method, Method::Put);
        assert_eq!(req.url, "http://minio/bucket/key?sig=1");
        assert!(!req.headers.iter().any(|(k, _)| k == "authorization"));
        assert!(req
            .headers
            .contains(&("content-type".into(), "image/jpeg".into())));
    }

    #[test]
    fn base_url_normalization() {
        assert_eq!(normalize_base_url(" https://a.test/v1/ "), "https://a.test");
        assert_eq!(
            normalize_base_url("http://localhost:3000"),
            "http://localhost:3000"
        );
    }
    // ---------------------------------------------------------------- OK-157

    #[test]
    fn ok157_ac1_link_creation_sends_the_install_fingerprint() {
        let t = FakeTransport::new();
        let api = ApiClient::new("https://x.test", t.clone());
        t.push(
            201,
            json!({"request_id": "r", "user_code": "A", "poll_secret": "s",
                   "approve_url": "u", "expires_at": "2026-10-31T10:10:00Z"}),
        );
        let fp = "2440ea3dd3461e24f7a7fdfec3a3dff2fff8d43c0ed729a999834e8c14b924b4";
        api.create_link_request(&LinkRequestCreate {
            device_name: "Maya's laptop".into(),
            os: Os::Macos,
            install_fingerprint: fp.into(),
        })
        .unwrap();
        let body: serde_json::Value =
            serde_json::from_slice(t.requests()[0].body.as_ref().unwrap()).unwrap();
        assert_eq!(
            body,
            json!({"device_name": "Maya's laptop", "os": "macos", "install_fingerprint": fp})
        );
    }

    #[test]
    fn ok157_ac2_family_enrolment_sends_the_public_key_and_reads_the_key_set() {
        let t = FakeTransport::new();
        t.push(
            201,
            json!({"device_id": "d1", "user_id": "c1", "organization_id": "o1",
                   "device_credential": "cred",
                   "policy_signing_key": {"key_id": "k1", "public_key_b64": "AAAA"},
                   "dashboard_url": "https://x.test/me",
                   "removal_secret": {"secret_b64": "c2VjcmV0", "version": 1},
                   "signing_keys": [
                       {"key_id": "k1", "public_key": "AQ==", "status": "current"},
                       {"key_id": "k2", "public_key": "Ag==", "status": "next"}]}),
        );
        let api = ApiClient::new("https://x.test", t.clone());
        let resp = api
            .enroll_family(&FamilyEnrollRequest {
                code: "ABCD-EFGH-JKLM".into(),
                os: Os::Linux,
                os_version: "Debian 13".into(),
                device_public_key: "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=".into(),
                device_name: Some("laptop".into()),
                agent_version: Some("0.1.0".into()),
            })
            .unwrap();
        assert_eq!(resp.device_credential, "cred");
        assert_eq!(resp.signing_keys.len(), 2);
        assert_eq!(
            resp.signing_keys[1].status,
            crate::family_rules::KeyStatus::Next
        );
        assert_eq!(resp.removal_secret.as_ref().map(|r| r.version), Some(1));
        let req = t.requests().remove(0);
        assert_eq!(req.url, "https://x.test/v1/devices/enroll");
        assert!(!req
            .headers
            .iter()
            .any(|(k, _)| k == "authorization" || k == "x-ok-sig"));
        let body: serde_json::Value = serde_json::from_slice(&req.body.unwrap()).unwrap();
        assert_eq!(
            body,
            json!({"code": "ABCD-EFGH-JKLM", "os": "linux", "os_version": "Debian 13",
                   "device_public_key": "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=",
                   "device_name": "laptop", "agent_version": "0.1.0"})
        );

        // A business organisation's approval: no key set (a Track device that signs its calls).
        t.push(
            201,
            json!({"device_id": "d1", "user_id": "c1", "organization_id": "o1",
                   "device_credential": "cred",
                   "policy_signing_key": {"key_id": "k1", "public_key_b64": "AAAA"}}),
        );
        let r = api.enroll_family(&FamilyEnrollRequest {
            code: "ABCD-EFGH-JKLM".into(),
            os: Os::Linux,
            os_version: "x".into(),
            device_public_key: "k".into(),
            device_name: None,
            agent_version: None,
        });
        let r = r.unwrap();
        assert!(r.signing_keys.is_empty());
        assert_eq!(r.policy_signing_key.unwrap().key_id, "k1");
    }

    #[test]
    fn ok157_ac4_every_device_call_carries_a_signature_by_the_device_key() {
        use crate::device_key::{body_sha256, signature_base, DeviceKey, DeviceSigner};
        use base64::Engine;
        use ed25519_dalek::Verifier;
        let key = DeviceKey::generate();
        let vk = ed25519_dalek::VerifyingKey::from_bytes(
            &base64::engine::general_purpose::STANDARD
                .decode(key.public_key_b64())
                .unwrap()
                .try_into()
                .unwrap(),
        )
        .unwrap();
        let t = FakeTransport::new();
        let api = ApiClient::new("http://127.0.0.1:4100", t.clone())
            .with_credential("c")
            .with_signer(Arc::new(DeviceSigner::new(key)));
        t.push(200, json!({"projects": []}));
        api.projects().unwrap();
        t.push(200, json!({"results": []}));
        api.send_batch_bytes(br#"{"a":1}"#.to_vec()).unwrap();
        t.push(200, json!({}));
        let _ = api.policy(Some("a b"));
        for (req, path, body) in [
            (&t.requests()[0], "/v1/device/projects", None),
            (
                &t.requests()[1],
                "/v1/ingestion/event-batches",
                Some(br#"{"a":1}"#.as_slice()),
            ),
            (&t.requests()[2], "/v1/device/policy?project_id=a%20b", None),
        ] {
            let h = req
                .headers
                .iter()
                .find(|(k, _)| k == "x-ok-sig")
                .map(|(_, v)| v.clone())
                .expect("signed");
            let (ts, sig) = h.split_once(",s=").unwrap();
            let ts: i64 = ts.strip_prefix("t=").unwrap().parse().unwrap();
            assert!((ts - Utc::now().timestamp()).abs() < 5);
            let base = signature_base(req.method.as_str(), path, &body_sha256(body), ts);
            let sig = ed25519_dalek::Signature::from_slice(
                &base64::engine::general_purpose::STANDARD
                    .decode(sig)
                    .unwrap(),
            )
            .unwrap();
            vk.verify(base.as_bytes(), &sig).expect("verifies");
            assert!(req
                .headers
                .contains(&("authorization".into(), "Device c".into())));
        }
        // Public calls are never signed.
        t.push(200, json!({"status": "pending"}));
        api.poll_link_token(
            "r",
            &LinkTokenRequest {
                poll_secret: "s".into(),
            },
        )
        .unwrap();
        assert!(!t.requests()[3].headers.iter().any(|(k, _)| k == "x-ok-sig"));
    }

    // ----- D1 (CR2b-1): the signature clock -------------------------------------------------

    /// The `t=` of a request's `x-ok-sig`.
    fn sig_t(req: &HttpRequest) -> i64 {
        let h = req
            .headers
            .iter()
            .find(|(k, _)| k == "x-ok-sig")
            .map(|(_, v)| v.clone())
            .expect("signed");
        h.split_once(",s=").unwrap().0[2..].parse().unwrap()
    }

    fn http_date(t: DateTime<Utc>) -> String {
        t.format("%a, %d %b %Y %H:%M:%S GMT").to_string()
    }

    /// The server is 2 hours ahead of this computer's wall clock.
    fn skewed() -> (crate::clock::FakeClock, DateTime<Utc>) {
        let server = Utc.with_ymd_and_hms(2026, 11, 2, 12, 0, 0).unwrap();
        (
            crate::clock::FakeClock::new(server - chrono::TimeDelta::hours(2)),
            server,
        )
    }

    #[test]
    fn d1_the_offset_is_learned_from_the_date_of_any_response_public_refused_or_not() {
        let (clock, server) = skewed();
        let sc = Arc::new(crate::device_key::ServerClock::in_memory());
        let t = FakeTransport::new();
        let api = ApiClient::new("http://s.test", t.clone())
            .with_clock(Arc::new(clock.clone()))
            .with_server_clock(sc.clone());
        // The link request (public) teaches it.
        t.push_with_headers(
            201,
            serde_json::to_vec(&json!({"request_id": "r", "user_code": "ABCD-EFGH",
                "poll_secret": "p", "approve_url": "http://s.test/connect", "expires_at": "2026-11-02T12:05:00Z"}))
            .unwrap(),
            &[("date", &http_date(server))],
        );
        api.create_link_request(&LinkRequestCreate {
            device_name: "laptop".into(),
            os: Os::Linux,
            install_fingerprint: "0".repeat(64),
        })
        .unwrap();
        assert_eq!(sc.offset_s(), 7200);
        // An error answer teaches it too (the server moved on by 30 s meanwhile).
        t.push_with_headers(
            404,
            serde_json::to_vec(&json!({"error": {"code": "not_found"}})).unwrap(),
            &[("Date", &http_date(server + chrono::TimeDelta::seconds(30)))],
        );
        assert!(api
            .poll_link_token(
                "r",
                &LinkTokenRequest {
                    poll_secret: "p".into()
                }
            )
            .is_err());
        assert_eq!(sc.offset_s(), 7230);
        // A response without a (parsable) Date leaves it.
        t.push_with_headers(404, b"{}".to_vec(), &[("date", "yesterday")]);
        let _ = api.poll_link_token(
            "r",
            &LinkTokenRequest {
                poll_secret: "p".into(),
            },
        );
        assert_eq!(sc.offset_s(), 7230);
    }

    #[test]
    fn d1_a_signature_refused_with_server_time_is_signed_again_once_with_the_servers_clock() {
        use crate::device_key::{DeviceKey, DeviceSigner};
        let (clock, server) = skewed();
        let t = FakeTransport::new();
        let signer = Arc::new(DeviceSigner::new(DeviceKey::generate()));
        let api = ApiClient::new("http://s.test", t.clone())
            .with_credential("c")
            .with_clock(Arc::new(clock.clone()))
            .with_signer(signer.clone());
        // No Date header: the refusal's own `server_time` is what teaches the offset.
        t.push(
            401,
            json!({"error": {"code": "unauthenticated", "message": "Request signature missing or invalid"},
                   "server_time": crate::ts::format(&server)}),
        );
        t.push(
            200,
            json!({"server_time": crate::ts::format(&server), "policy_revision": 1, "credential_status": "active"}),
        );
        let r = api.post_heartbeat(&json!({"schema": "heartbeat.v1"}));
        assert!(r.is_ok(), "{r:?}");
        let reqs = t.requests();
        assert_eq!(reqs.len(), 2, "refused, then sent once more");
        assert_eq!(
            sig_t(&reqs[0]),
            (server - chrono::TimeDelta::hours(2)).timestamp()
        );
        assert_eq!(sig_t(&reqs[1]), server.timestamp());
        assert_eq!(reqs[0].body, reqs[1].body);
        assert_eq!(signer.offset_s(), 7200);

        // Refused although the time was right: not sent again (the key is wrong, not the clock).
        t.push(
            401,
            json!({"error": {"code": "unauthenticated"}, "server_time": crate::ts::format(&server)}),
        );
        let r = api.post_heartbeat(&json!({}));
        assert_eq!(
            r.unwrap_err(),
            ApiError::Http {
                status: 401,
                code: Some("unauthenticated".into())
            }
        );
        assert_eq!(t.requests().len(), 3);

        // Refused twice with the clock moving each time: one more try only, never a loop.
        clock.jump_wall(chrono::TimeDelta::hours(-3));
        for later in [600, 1200] {
            t.push(
                401,
                json!({"error": {"code": "unauthenticated"},
                       "server_time": crate::ts::format(&(server + chrono::TimeDelta::seconds(later)))}),
            );
        }
        assert!(api.post_heartbeat(&json!({})).is_err());
        assert_eq!(t.requests().len(), 5);

        // `device_revoked` is never retried.
        t.push(
            401,
            json!({"error": {"code": "device_revoked"}, "server_time": "2030-01-01T00:00:00Z"}),
        );
        assert_eq!(
            api.post_heartbeat(&json!({})).unwrap_err(),
            ApiError::DeviceRevoked
        );
        assert_eq!(t.requests().len(), 6);
    }

    #[test]
    fn d1_a_refusal_that_carries_only_a_date_is_signed_again_too() {
        use crate::device_key::{DeviceKey, DeviceSigner};
        let (clock, server) = skewed();
        let t = FakeTransport::new();
        let api = ApiClient::new("http://s.test", t.clone())
            .with_credential("c")
            .with_clock(Arc::new(clock))
            .with_signer(Arc::new(DeviceSigner::new(DeviceKey::generate())));
        // A server from before D1: `{error}` only, but every answer has a `Date`.
        t.push_with_headers(
            401,
            serde_json::to_vec(&json!({"error": {"code": "unauthenticated"}})).unwrap(),
            &[("date", &http_date(server))],
        );
        t.push(
            200,
            json!({"server_time": crate::ts::format(&server), "policy_revision": 1}),
        );
        assert!(api.post_heartbeat(&json!({})).is_ok());
        let reqs = t.requests();
        assert_eq!(reqs.len(), 2);
        assert_eq!(sig_t(&reqs[1]), server.timestamp());
    }

    /// CCb-3: the agent declares minor 1 with the minor-1 fields and never reads an error's
    /// English text: a 400 that names those keys is the answer, never a resend without them.
    #[test]
    fn ccb3_a_refusal_naming_the_new_keys_is_the_answer_never_a_resend() {
        let t = FakeTransport::new();
        let api = ApiClient::new("http://s.test", t.clone()).with_credential("c");
        let req = DeviceRequestV1 {
            client_request_id: Some(Uuid::new_v4()),
            local_date: Some("2026-11-02".into()),
            ..crate::family_requests::more_time(15, None)
        };
        t.push(
            400,
            json!({"error": {"code": "validation_failed", "message": "Request validation failed",
                "details": [{"path": "", "message": "Unrecognized keys: \"client_request_id\", \"local_date\""}]}}),
        );
        let e = api.create_device_request(&req).unwrap_err();
        assert!(
            matches!(&e, ApiError::Http { status: 400, code } if code.as_deref() == Some("validation_failed")),
            "{e:?}"
        );
        let reqs = t.requests();
        assert_eq!(reqs.len(), 1, "no resend");
        let body: serde_json::Value =
            serde_json::from_slice(reqs[0].body.as_deref().unwrap()).unwrap();
        assert_eq!(body["minor"], 1, "the minor its fields need: {body}");
        assert!(body.get("client_request_id").is_some() && body.get("local_date").is_some());
        // A request without them declares nothing (minor 0).
        t.push(
            201,
            json!({"id": "11111111-2222-4333-8444-555555555555", "kind": "more_time",
                "status": "open", "minutes": 15, "created_at": "2026-11-02T12:00:00.000Z",
                "expires_at": "2026-11-03T05:00:00.000Z"}),
        );
        api.create_device_request(&crate::family_requests::more_time(15, None))
            .unwrap();
        let body: serde_json::Value =
            serde_json::from_slice(t.requests()[1].body.as_deref().unwrap()).unwrap();
        assert!(body.get("minor").is_none(), "{body}");
    }

    #[test]
    fn d1_the_offset_survives_a_restart() {
        use crate::clock::Clock;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("server-clock.json");
        let (clock, server) = skewed();
        let sc = crate::device_key::ServerClock::open(&path);
        assert_eq!(sc.offset_s(), 0);
        sc.observe(server, clock.wall());
        let again = crate::device_key::ServerClock::open(&path);
        assert_eq!(again.offset_s(), 7200);
        // A second of jitter is not written; a real change is.
        again.observe(server, clock.wall() + chrono::TimeDelta::seconds(1));
        assert_eq!(crate::device_key::ServerClock::open(&path).offset_s(), 7200);
        again.observe(server, clock.wall() + chrono::TimeDelta::seconds(60));
        assert_eq!(crate::device_key::ServerClock::open(&path).offset_s(), 7140);
        // An unreadable file starts at 0.
        std::fs::write(&path, b"nonsense").unwrap();
        assert_eq!(crate::device_key::ServerClock::open(&path).offset_s(), 0);
    }
}
