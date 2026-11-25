//! The family rules document (`family-rules.v1`, ADR-0008, OK-115a).
//!
//! A child's device receives its rules as an Ed25519-signed envelope
//! `{payload_b64, signature_b64, key_id}` from `GET /v1/device/family-rules`. This module
//! verifies it against the **pinned key set** (current and next key, REC-4), checks the
//! payload's `type`, `schema`, `device_id` and `not_after`, enforces the revision floor
//! (ordered by `(revision, issued_at)`: lower is refused, the same revision re-issued later is
//! a refresh), bounds `not_after`, and keeps the last good document
//! when anything is wrong. Nothing is parsed before the signature checks out.
//!
//! Unlike Track's [`crate::policy::PolicyDocument`], this document has no `user_id`,
//! `project_id` or `settings`.

use std::collections::BTreeMap;
use std::path::PathBuf;

use chrono::{DateTime, Utc};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::policy::decode_b64;
use crate::removal::TrustedNow;

/// The payload `type` of a family rules document (domain separation from Track's policy).
pub const FAMILY_RULES_TYPE: &str = "family-rules";
/// The schema major version this agent understands; minor versions are additive.
pub const FAMILY_RULES_SCHEMA: &str = "family-rules.v1";
/// The payload `type` of a key rotation message.
pub const KEY_ROTATION_TYPE: &str = "key-rotation";
/// The longest a document may be valid (`not_after - issued_at`), and how long a retired key's
/// documents are trusted after `retired_at` (ADR-0008, R2-6; CR1-3).
pub const MAX_VALIDITY_DAYS: i64 = 8;

/// Why a document (or a rotation) was refused. The last good document stays in force.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum FamilyRulesError {
    /// `payload_b64` or `signature_b64` is not valid base64.
    #[error("invalid base64 in the signed envelope")]
    Base64,
    /// The signature is not 64 bytes.
    #[error("malformed signature")]
    MalformedSignature,
    /// A pinned key is not a valid Ed25519 public key.
    #[error("invalid pinned public key")]
    BadPublicKey,
    /// `key_id` is not in the pinned key set.
    #[error("unknown signing key id {0:?}")]
    UnknownKey(String),
    /// The signature does not verify.
    #[error("signature verification failed")]
    InvalidSignature,
    /// The verified payload is not a valid document.
    #[error("invalid family rules document: {0}")]
    Invalid(String),
    /// The payload `type` is not `family-rules` (or `key-rotation` for a rotation).
    #[error("wrong payload type {0:?}")]
    WrongType(String),
    /// The schema's major version is not one this agent understands.
    #[error("unsupported schema {0:?}")]
    UnsupportedSchema(String),
    /// The document was issued to another device.
    #[error("document is for another device")]
    WrongDevice,
    /// `now` is past the document's `not_after`.
    #[error("document expired")]
    Expired,
    /// Signed by a retired key after it was retired.
    #[error("signed by a retired key")]
    RetiredKey,
    /// The revision is below the stored floor.
    #[error("revision {received} is below the floor {floor}")]
    Rollback {
        /// The stored floor.
        floor: i64,
        /// The received revision.
        received: i64,
    },
    /// Same revision and `issued_at` as the floor, but not the same bytes.
    #[error("revision {0} replayed with different content")]
    ReplayMismatch(i64),
    /// Same revision as the floor, issued before the document the floor records.
    #[error("revision {0} issued before the one in force")]
    OlderIssue(i64),
    /// `not_after - issued_at` exceeds [`MAX_VALIDITY_DAYS`].
    #[error("document validity exceeds the allowed maximum")]
    ValidityTooLong,
    /// The revision floor could not be stored.
    #[error("could not store the revision floor: {0}")]
    Floor(String),
}

/// The wire envelope (same shape as Track's signed policy).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignedEnvelope {
    /// Base64 of the exact UTF-8 JSON payload bytes.
    pub payload_b64: String,
    /// Base64 Ed25519 signature over those bytes.
    pub signature_b64: String,
    /// Which pinned key signed it.
    pub key_id: String,
}

/// A pinned key's role in the set.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyStatus {
    /// Signs documents now.
    Current,
    /// Pinned ahead of a rotation; documents it signs are accepted.
    Next,
    /// Was current; documents it signed before `retired_at` are accepted until they expire.
    Retired,
}

/// One pinned signing key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PinnedSigningKey {
    /// Key identifier (the envelope's `key_id`).
    pub key_id: String,
    /// Base64 of the 32-byte Ed25519 public key.
    pub public_key: String,
    /// Its role.
    pub status: KeyStatus,
    /// When a rotation retired it.
    #[serde(
        default,
        with = "crate::ts::option",
        skip_serializing_if = "Option::is_none"
    )]
    pub retired_at: Option<DateTime<Utc>>,
}

/// The key set pinned at enrollment (`signing_keys`), updated only by signed rotations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeySet {
    /// The keys.
    pub keys: Vec<PinnedSigningKey>,
}

/// One weekday's budget per day (`null` = no limit that day).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DailyBudget {
    /// Monday.
    pub mon: Option<u32>,
    /// Tuesday.
    pub tue: Option<u32>,
    /// Wednesday.
    pub wed: Option<u32>,
    /// Thursday.
    pub thu: Option<u32>,
    /// Friday.
    pub fri: Option<u32>,
    /// Saturday.
    pub sat: Option<u32>,
    /// Sunday.
    pub sun: Option<u32>,
}

/// A routine: on these days between `start` and `end`, only `allow_apps` may be used.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Routine {
    /// Identifier.
    pub id: String,
    /// `bedtime`, `school`, `homework` or `custom`.
    pub kind: String,
    /// The parent's name for it.
    pub name: String,
    /// Weekdays (`mon`…`sun`).
    pub days: Vec<String>,
    /// `HH:MM`.
    pub start: String,
    /// `HH:MM` (crosses midnight when ≤ start).
    pub end: String,
    /// Apps allowed during the routine.
    #[serde(default)]
    pub allow_apps: Vec<String>,
}

/// Minutes a day for one app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppLimit {
    /// App id.
    pub app: String,
    /// Minutes a day.
    pub minutes: u32,
}

/// A web category a document written before minor 1 doesn't name is blocked (OK-128).
fn blocked_by_default() -> bool {
    true
}

/// Web rules.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebRules {
    /// Adult sites, blocked by the family resolver. Before minor 1 it stood for the four
    /// minor-1 categories (adult, malware, phishing, gambling), never social media (minor 2);
    /// an agent that doesn't know those still blocks them with it.
    pub block_adult: bool,
    /// SafeSearch and YouTube Restricted Mode.
    pub safe_search: bool,
    /// Never allowed.
    pub blocked_domains: Vec<String>,
    /// Always allowed (grants included).
    pub allowed_domains: Vec<String>,
    /// Malware sites, blocked by the family resolver (minor 1, OK-128).
    #[serde(default = "blocked_by_default")]
    pub block_malware: bool,
    /// Phishing sites, blocked by the family resolver (minor 1, OK-128).
    #[serde(default = "blocked_by_default")]
    pub block_phishing: bool,
    /// Gambling sites, from Openkin's signed `gambling` list (minor 1, OK-128; ADR-0005 R1-13).
    #[serde(default = "blocked_by_default")]
    pub block_gambling: bool,
    /// Social media sites, from Openkin's signed `social` list (minor 2, OK-1001). Unlike the
    /// minor-1 categories, a document that doesn't name it doesn't block it.
    #[serde(default)]
    pub block_social: bool,
}

/// The resolved rules (grants unioned on the server).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FamilyRules {
    /// Screen time a day across all devices.
    pub daily_budget: DailyBudget,
    /// Routines.
    pub routines: Vec<Routine>,
    /// Never allowed.
    pub blocked_apps: Vec<String>,
    /// Allowed even in a routine or past the budget.
    #[serde(default)]
    pub always_allowed_apps: Vec<String>,
    /// Per-app limits.
    pub app_limits: Vec<AppLimit>,
    /// Web rules.
    pub web: WebRules,
    /// Everything but calls is paused until then.
    #[serde(default, with = "crate::ts::option")]
    pub pause_until: Option<DateTime<Utc>>,
    /// The child may ask for more time.
    pub allow_requests: bool,
}

/// Lifecycle of the device's enrollment (§6.6): a device stops only on a verified `ended`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Lifecycle {
    /// `active`, `ending`, `ended`, `paused` or `released` (misuse suspension, OK-163a).
    pub state: String,
    /// When an `ending` state ends.
    #[serde(
        default,
        with = "crate::ts::option",
        skip_serializing_if = "Option::is_none"
    )]
    pub ends_at: Option<DateTime<Utc>>,
    /// A reason code.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// An account holder, by name only (FR-1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Adult {
    /// Display name.
    pub name: String,
}

/// Who the rules are for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChildInfo {
    /// `detail` or `category`.
    pub tier: String,
    /// The child's language (`fr-CA`, `en-CA`, …).
    pub language: String,
    /// IANA timezone.
    pub timezone: String,
    /// The account holders, names only.
    pub adults: Vec<Adult>,
}

/// The family DNS resolver to use.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Resolver {
    /// From the agent's built-in list.
    pub endpoint_id: String,
}

/// Today's bonus.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bonus {
    /// The child's local date.
    pub local_date: String,
    /// Minutes.
    pub minutes: u32,
}

/// The verified payload of a `family-rules.v1` envelope. Unknown fields are ignored (additive
/// within a major version).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FamilyRulesDocument {
    /// Always `family-rules`.
    #[serde(rename = "type")]
    pub doc_type: String,
    /// `family-rules.v1` (a later minor may add `.n`).
    pub schema: String,
    /// The device it was issued to.
    pub device_id: String,
    /// The family's policy revision.
    pub revision: i64,
    /// When it was signed.
    #[serde(with = "crate::ts")]
    pub issued_at: DateTime<Utc>,
    /// Past this, the document is stale.
    #[serde(with = "crate::ts")]
    pub not_after: DateTime<Utc>,
    /// The server clock at issue (clock-change detection).
    #[serde(with = "crate::ts")]
    pub server_time: DateTime<Utc>,
    /// Enrollment lifecycle.
    pub lifecycle: Lifecycle,
    /// The rules to enforce. Absent only from a **lifecycle-only** document (CR2v-3, CR2v-6):
    /// what an `ended`, `released` or `paused` device receives — the lifecycle, the removal
    /// protection and `protection_until`, and nothing else. The last rules then stay in force
    /// ([`FamilyRulesStore::rules_in_force`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rules: Option<FamilyRules>,
    /// Never blocked, counted or reported (FR-77).
    #[serde(default)]
    pub protected_domains: Vec<String>,
    /// Never blocked, counted or reported (FR-77).
    #[serde(default)]
    pub protected_apps: Vec<String>,
    /// The category map version to hold.
    #[serde(default)]
    pub category_map_version: i64,
    /// Signed list versions to hold.
    #[serde(default)]
    pub signed_lists: BTreeMap<String, i64>,
    /// DNS resolver.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolver: Option<Resolver>,
    /// The child.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub child: Option<ChildInfo>,
    /// What the child's app shows (shape grows with OK-129).
    #[serde(default)]
    pub facts: serde_json::Value,
    /// Today's bonus.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bonus: Option<Bonus>,
    /// Removal protection on this device: `on` or `off` (OK-163a; absent before it).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub removal_protection: Option<String>,
    /// An open parent approval for this device (≤ `issued_at` + 10 min).
    #[serde(
        default,
        with = "crate::ts::option",
        skip_serializing_if = "Option::is_none"
    )]
    pub removal_allowed_until: Option<DateTime<Utc>>,
    /// When that approval was given: the window is bounded by it (CR1v-5).
    #[serde(
        default,
        with = "crate::ts::option",
        skip_serializing_if = "Option::is_none"
    )]
    pub removal_allowed_issued_at: Option<DateTime<Utc>>,
    /// Which removal secret the parent codes use.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub removal_secret_version: Option<i64>,
    /// The first day of the month of the child's 18th birthday.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protection_until: Option<chrono::NaiveDate>,
    /// A notice to show the child (OK-142a): a parent withdrew a change that would have made
    /// their settings less private. Shown, never hidden; absent before it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notice: Option<RulesNotice>,
}

/// A profile notice carried by the signed rules (OK-142a, OK-142b): `downgrade` (held; show it
/// and offer "I've read this"), `downgrade_cancelled`, `downgrade_applied` (a later minor may add
/// kinds; unknown ones are still shown generically). By id only, never a value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RulesNotice {
    /// The kind of notice.
    pub kind: String,
    /// The change it is about, by id only.
    pub change_id: String,
    /// `downgrade`: the revision that first carried it, named by the acknowledgement.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<u32>,
    /// `downgrade_applied`: when it applied (RFC 3339).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub applied_at: Option<String>,
    /// OK-143: the catalogue key the device words (`notice.downgrade_applied`: "Your settings
    /// changed on <date>…"); absent from an older server's document.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message_key: Option<String>,
}

impl FamilyRulesDocument {
    /// A lifecycle-only document: no rules, lists or budgets (an ended, released or paused device).
    pub fn is_lifecycle_only(&self) -> bool {
        self.rules.is_none()
    }
}

/// The lifecycle states a lifecycle-only document may carry.
const LIFECYCLE_ONLY_STATES: [&str; 3] = ["ended", "released", "paused"];

/// The floor: the newest document accepted, as `(revision, issued_at)` plus the SHA-256 of its
/// payload bytes. Documents are ordered by `(revision, issued_at)` (CR1-4, CR2-2, counsel F1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Floor {
    /// The family's policy revision.
    pub revision: i64,
    /// When that document was signed.
    #[serde(with = "crate::ts")]
    pub issued_at: DateTime<Utc>,
    /// Hex SHA-256 of the payload bytes (an equal pair must be the same document).
    pub digest: String,
}

/// Where the revision floor lives: a store a standard child account cannot write (the
/// service's own data directory). The floor only ever goes up.
pub trait RevisionFloorStore: Send {
    /// The stored floor, `None` if there is none yet. An error (a file that exists but can't
    /// be read or parsed) makes [`FamilyRulesStore::apply`] fail closed.
    fn load(&self) -> Result<Option<Floor>, String>;
    /// Stores a new floor.
    fn store(&mut self, floor: &Floor) -> Result<(), String>;
}

/// In-memory floor (tests).
#[derive(Debug, Default, Clone)]
pub struct MemoryFloor(pub Option<Floor>);

impl RevisionFloorStore for MemoryFloor {
    fn load(&self) -> Result<Option<Floor>, String> {
        Ok(self.0.clone())
    }
    fn store(&mut self, floor: &Floor) -> Result<(), String> {
        self.0 = Some(floor.clone());
        Ok(())
    }
}

/// A floor kept in one small JSON file in the service's data directory, replaced atomically
/// (write, `fsync`, rename, `fsync` the directory).
#[derive(Debug, Clone)]
pub struct FileFloor {
    path: PathBuf,
}

impl FileFloor {
    /// A floor at `path` (created on the first store).
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }
}

impl RevisionFloorStore for FileFloor {
    fn load(&self) -> Result<Option<Floor>, String> {
        match std::fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|e| format!("unreadable floor: {e}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }
    fn store(&mut self, floor: &Floor) -> Result<(), String> {
        let bytes = serde_json::to_vec(floor).map_err(|e| e.to_string())?;
        write_atomic(&self.path, &bytes)
    }
}

/// Replaces the file at `path` atomically: write a sibling, `fsync`, rename, `fsync` the
/// directory (the floor here, the trusted time in [`crate::removal`]).
pub(crate) fn write_atomic(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let tmp = path.with_extension("tmp");
    let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    f.write_all(bytes).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    if let Some(dir) = path.parent() {
        // Best effort: not every platform can open a directory to sync it.
        if let Ok(d) = std::fs::File::open(dir) {
            let _ = d.sync_all();
        }
    }
    Ok(())
}

fn digest(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

impl PinnedSigningKey {
    fn verifying_key(&self) -> Result<VerifyingKey, FamilyRulesError> {
        let bytes = decode_b64(&self.public_key).ok_or(FamilyRulesError::BadPublicKey)?;
        let arr: [u8; 32] = bytes
            .try_into()
            .map_err(|_| FamilyRulesError::BadPublicKey)?;
        VerifyingKey::from_bytes(&arr).map_err(|_| FamilyRulesError::BadPublicKey)
    }
}

impl KeySet {
    /// The pinned key named `key_id`.
    pub fn find(&self, key_id: &str) -> Option<&PinnedSigningKey> {
        self.keys.iter().find(|k| k.key_id == key_id)
    }

    /// Verifies the signature over the exact payload bytes with the key the envelope names.
    /// Returns the key and the verified bytes; nothing is parsed before this succeeds.
    pub fn verify<'a>(
        &'a self,
        env: &SignedEnvelope,
    ) -> Result<(&'a PinnedSigningKey, Vec<u8>), FamilyRulesError> {
        let key = self
            .find(&env.key_id)
            .ok_or_else(|| FamilyRulesError::UnknownKey(env.key_id.clone()))?;
        let payload = decode_b64(&env.payload_b64).ok_or(FamilyRulesError::Base64)?;
        let sig = decode_b64(&env.signature_b64).ok_or(FamilyRulesError::Base64)?;
        let sig = Signature::from_slice(&sig).map_err(|_| FamilyRulesError::MalformedSignature)?;
        key.verifying_key()?
            .verify_strict(&payload, &sig)
            .map_err(|_| FamilyRulesError::InvalidSignature)?;
        Ok((key, payload))
    }
}

/// `family-rules.v1` or a later minor (`family-rules.v1.3`); any other major is refused.
fn schema_supported(schema: &str) -> bool {
    schema == FAMILY_RULES_SCHEMA
        || schema
            .strip_prefix(FAMILY_RULES_SCHEMA)
            .and_then(|rest| rest.strip_prefix('.'))
            .is_some_and(|minor| !minor.is_empty() && minor.bytes().all(|b| b.is_ascii_digit()))
}

/// Just the fields checked before the whole document is parsed.
#[derive(Deserialize)]
struct Header {
    #[serde(rename = "type")]
    doc_type: String,
    #[serde(default)]
    schema: String,
}

/// Verifies an envelope as a family rules document for `device_id` at `now`, without the
/// revision floor (see [`FamilyRulesStore::apply`]).
pub fn verify_family_rules(
    keys: &KeySet,
    device_id: &str,
    env: &SignedEnvelope,
    now: DateTime<Utc>,
) -> Result<(FamilyRulesDocument, Vec<u8>), FamilyRulesError> {
    let (key, bytes) = keys.verify(env)?;
    let header: Header =
        serde_json::from_slice(&bytes).map_err(|e| FamilyRulesError::Invalid(e.to_string()))?;
    if header.doc_type != FAMILY_RULES_TYPE {
        return Err(FamilyRulesError::WrongType(header.doc_type));
    }
    if !schema_supported(&header.schema) {
        return Err(FamilyRulesError::UnsupportedSchema(header.schema));
    }
    let doc: FamilyRulesDocument =
        serde_json::from_slice(&bytes).map_err(|e| FamilyRulesError::Invalid(e.to_string()))?;
    if doc.device_id != device_id {
        return Err(FamilyRulesError::WrongDevice);
    }
    // Only a device that stops (or pauses) may be sent no rules; an active one always has them.
    if doc.is_lifecycle_only()
        != (doc.child.is_none() && doc.resolver.is_none() && doc.bonus.is_none())
        || (doc.is_lifecycle_only()
            && !LIFECYCLE_ONLY_STATES.contains(&doc.lifecycle.state.as_str()))
    {
        return Err(FamilyRulesError::Invalid(
            "a document without rules must end, release or pause the device".into(),
        ));
    }
    let window = chrono::TimeDelta::days(MAX_VALIDITY_DAYS);
    if doc.not_after - doc.issued_at > window {
        return Err(FamilyRulesError::ValidityTooLong);
    }
    if now > doc.not_after {
        return Err(FamilyRulesError::Expired);
    }
    if key.status == KeyStatus::Retired
        && key
            .retired_at
            .is_none_or(|retired| doc.issued_at > retired || now > retired + window)
    {
        return Err(FamilyRulesError::RetiredKey);
    }
    Ok((doc, bytes))
}

/// A key rotation (in the heartbeat response), signed by the current key.
#[derive(Debug, Deserialize)]
struct KeyRotation {
    #[serde(rename = "type")]
    doc_type: String,
    current: String,
    #[serde(default)]
    next: Option<NewKey>,
}

#[derive(Debug, Deserialize)]
struct NewKey {
    key_id: String,
    public_key: String,
}

/// Verifies, stores and serves the family rules document (OK-115a). On any error the last
/// good document stays in force.
pub struct FamilyRulesStore {
    keys: KeySet,
    device_id: String,
    floor: Box<dyn RevisionFloorStore>,
    current: Option<(FamilyRulesDocument, SignedEnvelope)>,
    /// The rules of the newest verified document that carried rules.
    rules: Option<FamilyRules>,
}

impl std::fmt::Debug for FamilyRulesStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FamilyRulesStore")
            .field(
                "keys",
                &self.keys.keys.iter().map(|k| &k.key_id).collect::<Vec<_>>(),
            )
            .field("revision", &self.current.as_ref().map(|(d, _)| d.revision))
            .finish()
    }
}

impl FamilyRulesStore {
    /// A store for this device with its pinned key set and its revision floor.
    pub fn new(
        keys: KeySet,
        device_id: impl Into<String>,
        floor: Box<dyn RevisionFloorStore>,
    ) -> Self {
        Self {
            keys,
            device_id: device_id.into(),
            floor,
            current: None,
            rules: None,
        }
    }

    /// Verifies an envelope and, if it is not older than the floor, makes it the document in
    /// force and raises the floor. Documents are ordered by `(revision, issued_at)`: a lower
    /// revision is a rollback; the same revision with a later `issued_at` is a refresh (a new
    /// `not_after`, or inputs that changed without a revision bump); the same pair must be the
    /// same bytes (a replay of the document in force, or a re-fetch after a lost cache).
    ///
    /// `not_after` is checked on **trusted** time (code counsel v1.2 CC-5, Batch 1 counsel F7),
    /// never on the wall clock: [`TrustedNow`] is read from a [`crate::removal::TrustedClock`].
    /// The runtime goes through [`crate::removal_guard::RemovalGuard`], which also keeps the
    /// call order (verify → trusted time → latch → protection state).
    pub fn apply(
        &mut self,
        env: &SignedEnvelope,
        now: TrustedNow,
    ) -> Result<&FamilyRulesDocument, FamilyRulesError> {
        let (doc, bytes) = verify_family_rules(&self.keys, &self.device_id, env, now.get())?;
        let floor = self.floor.load().map_err(FamilyRulesError::Floor)?;
        let next = Floor {
            revision: doc.revision,
            issued_at: doc.issued_at,
            digest: digest(&bytes),
        };
        match &floor {
            Some(f) if doc.revision < f.revision => {
                return Err(FamilyRulesError::Rollback {
                    floor: f.revision,
                    received: doc.revision,
                })
            }
            Some(f) if doc.revision == f.revision && doc.issued_at < f.issued_at => {
                return Err(FamilyRulesError::OlderIssue(doc.revision))
            }
            Some(f) if doc.revision == f.revision && doc.issued_at == f.issued_at => {
                if f.digest != next.digest {
                    return Err(FamilyRulesError::ReplayMismatch(doc.revision));
                }
            }
            _ => self.floor.store(&next).map_err(FamilyRulesError::Floor)?,
        }
        if let Some(rules) = &doc.rules {
            self.rules = Some(rules.clone());
        }
        self.current = Some((doc, env.clone()));
        Ok(self.current.as_ref().map(|(d, _)| d).expect("just stored"))
    }

    /// The rules to enforce: those of the newest verified document that carried rules. A
    /// lifecycle-only `paused` document leaves them in force (arch §6.6). After a restart on a
    /// lifecycle-only document they are `None` until the service restores its last full
    /// envelope (the runtime's cache, OK-115b).
    pub fn rules_in_force(&self) -> Option<&FamilyRules> {
        self.rules.as_ref()
    }

    /// Restores the envelope the service cached on disk at startup. It must still verify for
    /// this device and be exactly the floor's document (same digest); past `not_after` it is
    /// kept anyway (the device is then stale: it keeps the last restrictions, ADR-0008).
    pub fn restore(
        &mut self,
        env: &SignedEnvelope,
    ) -> Result<&FamilyRulesDocument, FamilyRulesError> {
        let (doc, bytes) =
            verify_family_rules(&self.keys, &self.device_id, env, DateTime::<Utc>::MIN_UTC)?;
        let floor = self.floor.load().map_err(FamilyRulesError::Floor)?;
        if floor.as_ref().is_none_or(|f| f.digest != digest(&bytes)) {
            return Err(FamilyRulesError::Rollback {
                floor: floor.map_or(0, |f| f.revision),
                received: doc.revision,
            });
        }
        if let Some(rules) = &doc.rules {
            self.rules = Some(rules.clone());
        }
        self.current = Some((doc, env.clone()));
        Ok(self.current.as_ref().map(|(d, _)| d).expect("just stored"))
    }

    /// `true` when the document in force is past its `not_after` (or there is none).
    pub fn is_stale(&self, now: DateTime<Utc>) -> bool {
        self.current().is_none_or(|d| now > d.not_after)
    }

    /// Applies a key rotation signed by the current key: the named key becomes current, the
    /// old current is retired (its documents hold until they expire), and a new next key is pinned.
    pub fn rotate(
        &mut self,
        env: &SignedEnvelope,
        now: DateTime<Utc>,
    ) -> Result<(), FamilyRulesError> {
        let (key, bytes) = self.keys.verify(env)?;
        if key.status != KeyStatus::Current {
            return Err(FamilyRulesError::InvalidSignature);
        }
        let r: KeyRotation =
            serde_json::from_slice(&bytes).map_err(|e| FamilyRulesError::Invalid(e.to_string()))?;
        if r.doc_type != KEY_ROTATION_TYPE {
            return Err(FamilyRulesError::WrongType(r.doc_type));
        }
        if self.keys.find(&r.current).is_none() {
            return Err(FamilyRulesError::UnknownKey(r.current));
        }
        if let Some(n) = &r.next {
            // A next key that is already pinned would replace (and drop) a key in the set.
            if self.keys.find(&n.key_id).is_some() || n.key_id == r.current {
                return Err(FamilyRulesError::Invalid(
                    "next key is already pinned".into(),
                ));
            }
            let candidate = PinnedSigningKey {
                key_id: n.key_id.clone(),
                public_key: n.public_key.clone(),
                status: KeyStatus::Next,
                retired_at: None,
            };
            candidate.verifying_key()?;
        }
        for k in &mut self.keys.keys {
            if k.key_id == r.current {
                k.status = KeyStatus::Current;
                k.retired_at = None;
            } else if k.status == KeyStatus::Current {
                k.status = KeyStatus::Retired;
                k.retired_at = Some(now);
            }
        }
        if let Some(n) = r.next {
            self.keys.keys.push(PinnedSigningKey {
                key_id: n.key_id,
                public_key: n.public_key,
                status: KeyStatus::Next,
                retired_at: None,
            });
        }
        Ok(())
    }

    /// The pinned key set (persisted by the caller after a rotation).
    pub fn key_set(&self) -> &KeySet {
        &self.keys
    }

    /// The document in force.
    pub fn current(&self) -> Option<&FamilyRulesDocument> {
        self.current.as_ref().map(|(d, _)| d)
    }

    /// The envelope in force (what the service caches on disk).
    pub fn current_envelope(&self) -> Option<&SignedEnvelope> {
        self.current.as_ref().map(|(_, e)| e)
    }

    /// The revision floor (reported in the heartbeat as `revision_floor`).
    pub fn revision_floor(&self) -> i64 {
        self.floor.load().ok().flatten().map_or(0, |f| f.revision)
    }

    /// The revision in force, for the next heartbeat's `applied_policy_revision`.
    pub fn applied_policy_revision(&self) -> i64 {
        self.current().map_or(0, |d| d.revision)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use chrono::TimeZone;
    use ed25519_dalek::{Signer, SigningKey};
    use serde_json::{json, Value};

    const DEVICE: &str = "6f1c2c1e-0000-4000-8000-000000000001";

    fn key(byte: u8) -> SigningKey {
        SigningKey::from_bytes(&[byte; 32])
    }

    fn pinned(id: &str, byte: u8, status: KeyStatus) -> PinnedSigningKey {
        PinnedSigningKey {
            key_id: id.into(),
            public_key: STANDARD.encode(key(byte).verifying_key().to_bytes()),
            status,
            retired_at: None,
        }
    }

    fn key_set() -> KeySet {
        KeySet {
            keys: vec![
                pinned("k1", 1, KeyStatus::Current),
                pinned("k2", 2, KeyStatus::Next),
            ],
        }
    }

    fn at(day: u32, hour: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 11, day, hour, 0, 0)
            .single()
            .unwrap()
    }

    fn payload(revision: i64, issued: DateTime<Utc>) -> Value {
        json!({
            "type": "family-rules",
            "schema": "family-rules.v1",
            "organization_id": "00000000-0000-4000-8000-0000000000aa",
            "child_id": "00000000-0000-4000-8000-0000000000bb",
            "device_id": DEVICE,
            "revision": revision,
            "issued_at": crate::ts::format(&issued),
            "not_after": crate::ts::format(&(issued + chrono::TimeDelta::days(8))),
            "server_time": crate::ts::format(&issued),
            "lifecycle": { "state": "active" },
            "rules": {
                "daily_budget": { "mon": 60, "tue": 60, "wed": 60, "thu": 60, "fri": 90, "sat": 180, "sun": 120 },
                "routines": [{ "id": "bedtime", "kind": "bedtime", "name": "Coucher", "days": ["mon"], "start": "21:00", "end": "07:00", "allow_apps": [] }],
                "blocked_apps": [],
                "always_allowed_apps": [],
                "app_limits": [],
                "web": { "block_adult": true, "safe_search": true, "blocked_domains": [], "allowed_domains": ["khanacademy.org"] },
                "pause_until": null,
                "allow_requests": true
            },
            "protected_domains": ["kidshelpphone.ca"],
            "protected_apps": [],
            "category_map_version": 1,
            "signed_lists": {},
            "resolver": { "endpoint_id": "family-default" },
            "child": { "tier": "detail", "language": "fr-CA", "timezone": "America/Toronto", "adults": [{ "name": "Ana" }] },
            "facts": { "budget": {} },
            "bonus": { "local_date": "2026-11-02", "minutes": 0 }
        })
    }

    fn sign_with(k: &SigningKey, key_id: &str, p: &Value) -> SignedEnvelope {
        let bytes = serde_json::to_vec(p).unwrap();
        SignedEnvelope {
            payload_b64: STANDARD.encode(&bytes),
            signature_b64: STANDARD.encode(k.sign(&bytes).to_bytes()),
            key_id: key_id.into(),
        }
    }

    fn signed(revision: i64, issued: DateTime<Utc>) -> SignedEnvelope {
        sign_with(&key(1), "k1", &payload(revision, issued))
    }

    /// Trusted time reading `t` (a clock anchored there): what `apply` checks `not_after` against.
    fn tn(t: DateTime<Utc>) -> TrustedNow {
        crate::removal::TrustedClock::restore(
            crate::removal::TrustedTime { high: t },
            std::time::Duration::ZERO,
        )
        .trusted_now(std::time::Duration::ZERO)
    }

    fn store() -> FamilyRulesStore {
        FamilyRulesStore::new(key_set(), DEVICE, Box::new(MemoryFloor::default()))
    }

    // ── AC1 ──
    #[test]
    fn parses_family_rules_v1_without_user_project_or_settings() {
        let p = payload(41, at(2, 12));
        for absent in ["user_id", "project_id", "settings"] {
            assert!(p.get(absent).is_none());
        }
        let doc: FamilyRulesDocument = serde_json::from_value(p.clone()).unwrap();
        assert_eq!(doc.revision, 41);
        assert_eq!(
            doc.rules.as_ref().unwrap().web.allowed_domains,
            vec!["khanacademy.org"]
        );
        assert_eq!(doc.child.as_ref().unwrap().adults[0].name, "Ana");
        // Track's policy document cannot read it.
        assert!(serde_json::from_value::<crate::policy::PolicyDocument>(p).is_err());
    }

    #[test]
    fn ignores_fields_a_later_minor_version_adds() {
        let mut p = payload(41, at(2, 12));
        p["schema"] = json!("family-rules.v1.3");
        p["something_new"] = json!({ "x": 1 });
        let mut s = store();
        assert!(s
            .apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
            .is_ok());
    }

    // ── OK-142a: the downgrade notice ──
    #[test]
    fn reads_the_withdrawn_downgrade_notice_and_none_when_absent() {
        let mut p = payload(41, at(2, 12));
        p["notice"] = json!({ "kind": "downgrade_cancelled", "change_id": "6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b" });
        let mut s = store();
        let doc = s
            .apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
            .unwrap()
            .clone();
        assert_eq!(
            doc.notice,
            Some(RulesNotice {
                kind: "downgrade_cancelled".into(),
                change_id: "6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b".into(),
                version: None,
                applied_at: None,
                message_key: None,
            })
        );
        let old: FamilyRulesDocument = serde_json::from_value(payload(42, at(2, 12))).unwrap();
        assert_eq!(old.notice, None);
    }

    // ── OK-142b: the open downgrade (with its version) and the applied one ──
    #[test]
    fn reads_the_open_and_the_applied_downgrade_notices() {
        let mut p = payload(41, at(2, 12));
        p["notice"] = json!({ "kind": "downgrade", "version": 41, "change_id": "6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b" });
        let mut s = store();
        let doc = s
            .apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
            .unwrap()
            .clone();
        let n = doc.notice.expect("notice");
        assert_eq!(
            (n.kind.as_str(), n.version, n.applied_at),
            ("downgrade", Some(41), None)
        );
        let mut p = payload(42, at(2, 14));
        p["notice"] = json!({ "kind": "downgrade_applied", "change_id": "6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b", "applied_at": "2026-11-10T20:00:00.000Z" });
        let doc: FamilyRulesDocument = serde_json::from_value(p).unwrap();
        let n = doc.notice.expect("notice");
        assert_eq!(n.kind, "downgrade_applied");
        assert_eq!(n.applied_at.as_deref(), Some("2026-11-10T20:00:00.000Z"));
    }

    // ── OK-143: the notice names its catalogue key ("Your settings changed on <date>…") ──
    #[test]
    fn ok143_the_applied_notice_carries_its_catalogue_key() {
        let mut p = payload(42, at(2, 14));
        p["notice"] = json!({ "kind": "downgrade_applied", "change_id": "6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b", "applied_at": "2026-11-10T20:00:00.000Z", "message_key": "notice.downgrade_applied" });
        let doc: FamilyRulesDocument = serde_json::from_value(p).unwrap();
        let n = doc.notice.expect("notice");
        assert_eq!(n.message_key.as_deref(), Some("notice.downgrade_applied"));
        // An older server's notice has none: the device words the kind itself.
        let mut p = payload(43, at(2, 14));
        p["notice"] = json!({ "kind": "downgrade_cancelled", "change_id": "6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b" });
        let doc: FamilyRulesDocument = serde_json::from_value(p).unwrap();
        assert_eq!(doc.notice.expect("notice").message_key, None);
    }

    // ── OK-128: the web categories (minor 1) ──
    #[test]
    fn reads_the_web_categories_of_minor_1_and_blocks_them_when_absent() {
        let mut p = payload(41, at(2, 12));
        p["minor"] = json!(1);
        p["rules"]["web"]["block_malware"] = json!(true);
        p["rules"]["web"]["block_phishing"] = json!(false);
        p["rules"]["web"]["block_gambling"] = json!(false);
        let mut s = store();
        let doc = s
            .apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
            .unwrap()
            .clone();
        let web = &doc.rules.as_ref().unwrap().web;
        assert!(web.block_adult && web.block_malware);
        assert!(!web.block_phishing && !web.block_gambling);
        // A minor-0 document names none of them: every category stays blocked.
        let old: FamilyRulesDocument = serde_json::from_value(payload(42, at(2, 12))).unwrap();
        let web = &old.rules.as_ref().unwrap().web;
        assert!(web.block_malware && web.block_phishing && web.block_gambling);
    }

    // ── OK-1001: the social media category (minor 2) ──
    #[test]
    fn reads_block_social_of_minor_2_and_leaves_social_open_when_absent() {
        let mut p = payload(41, at(2, 12));
        p["minor"] = json!(2);
        p["rules"]["web"]["block_social"] = json!(true);
        let mut s = store();
        let doc = s
            .apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
            .unwrap()
            .clone();
        assert!(doc.rules.as_ref().unwrap().web.block_social);
        // A minor-0 or minor-1 document doesn't name it: social media stays open.
        let old: FamilyRulesDocument = serde_json::from_value(payload(42, at(2, 12))).unwrap();
        assert!(!old.rules.as_ref().unwrap().web.block_social);
    }

    // ── OK-163a: the removal-protection fields and `released` ──
    #[test]
    fn accepts_the_removal_fields_and_the_released_state() {
        let mut p = payload(41, at(2, 12));
        p["lifecycle"] = json!({ "state": "released" });
        p["removal_protection"] = json!("on");
        p["removal_allowed_until"] = json!("2026-11-02T12:10:00Z");
        p["removal_secret_version"] = json!(1);
        p["protection_until"] = json!("2032-05-01");
        let mut s = store();
        let doc = s
            .apply(&sign_with(&key(1), "k1", &p), tn(at(2, 12)))
            .unwrap()
            .clone();
        assert_eq!(doc.lifecycle.state, "released");
        assert_eq!(doc.removal_protection.as_deref(), Some("on"));
        assert_eq!(
            doc.removal_allowed_until,
            Some(
                Utc.with_ymd_and_hms(2026, 11, 2, 12, 10, 0)
                    .single()
                    .unwrap()
            )
        );
        assert_eq!(doc.removal_secret_version, Some(1));
        assert_eq!(
            doc.protection_until,
            chrono::NaiveDate::from_ymd_opt(2032, 5, 1)
        );
        // A document without them (an older server) still verifies: all absent.
        let mut s = store();
        let old = s.apply(&signed(42, at(2, 12)), tn(at(2, 13))).unwrap();
        assert_eq!(old.removal_protection, None);
        assert_eq!(old.protection_until, None);
    }

    /// A lifecycle-only document (CR2v-3, CR2v-6): what an ended, released or paused device gets.
    fn lifecycle_only(revision: i64, issued: DateTime<Utc>, state: &str) -> Value {
        json!({
            "type": "family-rules",
            "schema": "family-rules.v1",
            "minor": 0,
            "device_id": DEVICE,
            "revision": revision,
            "issued_at": crate::ts::format(&issued),
            "not_after": crate::ts::format(&(issued + chrono::TimeDelta::days(8))),
            "server_time": crate::ts::format(&issued),
            "lifecycle": { "state": state, "reason": "child_removed" },
            "removal_protection": "off",
            "protection_until": "2032-05-01"
        })
    }

    #[test]
    fn a_lifecycle_only_ended_document_verifies_and_releases_protection() {
        let mut s = store();
        s.apply(&signed(41, at(2, 12)), tn(at(2, 12))).unwrap();
        let p = lifecycle_only(42, at(2, 13), "ended");
        let doc = s
            .apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
            .unwrap()
            .clone();
        assert!(doc.is_lifecycle_only());
        assert_eq!(doc.lifecycle.state, "ended");
        assert_eq!(
            crate::removal::protection_state(&doc, at(2, 13)),
            crate::removal::ProtectionState::Off(crate::removal::OffReason::Ended)
        );
    }

    #[test]
    fn a_lifecycle_only_paused_document_keeps_the_last_rules_and_protection() {
        let mut s = store();
        let mut full = payload(41, at(2, 12));
        full["removal_protection"] = json!("on");
        full["protection_until"] = json!("2032-05-01");
        s.apply(&sign_with(&key(1), "k1", &full), tn(at(2, 12)))
            .unwrap();
        let mut p = lifecycle_only(42, at(2, 13), "paused");
        p["removal_protection"] = json!("on");
        let doc = s
            .apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
            .unwrap()
            .clone();
        assert_eq!(doc.lifecycle.state, "paused");
        assert_eq!(
            crate::removal::protection_state(&doc, at(2, 13)),
            crate::removal::ProtectionState::On
        );
        let rules = s.rules_in_force().expect("the last rules stay in force");
        assert_eq!(rules.web.allowed_domains, vec!["khanacademy.org"]);
    }

    #[test]
    fn a_document_without_rules_is_refused_unless_it_ends_releases_or_pauses() {
        for state in ["active", "ending"] {
            let mut s = store();
            let p = lifecycle_only(42, at(2, 13), state);
            assert!(
                matches!(
                    s.apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13))),
                    Err(FamilyRulesError::Invalid(_))
                ),
                "{state}"
            );
        }
    }

    #[test]
    fn carries_the_approvals_own_issued_at() {
        let mut p = payload(41, at(2, 12));
        p["removal_allowed_until"] = json!("2026-11-02T12:10:00Z");
        p["removal_allowed_issued_at"] = json!("2026-11-02T12:00:00Z");
        let mut s = store();
        let doc = s
            .apply(&sign_with(&key(1), "k1", &p), tn(at(2, 12)))
            .unwrap();
        assert_eq!(doc.removal_allowed_issued_at, Some(at(2, 12)));
    }

    // ── AC2 ──
    #[test]
    fn rejects_an_unknown_key_id_and_keeps_the_last_good_document() {
        let mut s = store();
        s.apply(&signed(41, at(2, 12)), tn(at(2, 13))).unwrap();
        let forged = sign_with(&key(9), "k9", &payload(42, at(2, 12)));
        assert_eq!(
            s.apply(&forged, tn(at(2, 13))).unwrap_err(),
            FamilyRulesError::UnknownKey("k9".into())
        );
        // Signed by an unpinned key under a pinned id.
        let imposter = sign_with(&key(9), "k1", &payload(42, at(2, 12)));
        assert_eq!(
            s.apply(&imposter, tn(at(2, 13))).unwrap_err(),
            FamilyRulesError::InvalidSignature
        );
        assert_eq!(s.current().unwrap().revision, 41);
    }

    #[test]
    fn rejects_an_altered_byte() {
        let mut s = store();
        let mut env = signed(42, at(2, 12));
        let mut bytes = STANDARD.decode(&env.payload_b64).unwrap();
        let i = bytes.len() / 2;
        bytes[i] ^= 0x01;
        env.payload_b64 = STANDARD.encode(&bytes);
        assert_eq!(
            s.apply(&env, tn(at(2, 13))).unwrap_err(),
            FamilyRulesError::InvalidSignature
        );
        assert!(s.current().is_none());
    }

    #[test]
    fn rejects_another_type() {
        let mut p = payload(42, at(2, 12));
        p["type"] = json!("policy");
        let mut s = store();
        assert_eq!(
            s.apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
                .unwrap_err(),
            FamilyRulesError::WrongType("policy".into())
        );
    }

    #[test]
    fn rejects_an_unknown_major_schema() {
        let mut p = payload(42, at(2, 12));
        p["schema"] = json!("family-rules.v2");
        let mut s = store();
        assert_eq!(
            s.apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
                .unwrap_err(),
            FamilyRulesError::UnsupportedSchema("family-rules.v2".into())
        );
        p["schema"] = json!("family-rules.v10");
        assert!(matches!(
            s.apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13))),
            Err(FamilyRulesError::UnsupportedSchema(_))
        ));
    }

    #[test]
    fn rejects_another_device() {
        let mut p = payload(42, at(2, 12));
        p["device_id"] = json!("someone-else");
        let mut s = store();
        assert_eq!(
            s.apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
                .unwrap_err(),
            FamilyRulesError::WrongDevice
        );
    }

    #[test]
    fn rejects_a_document_past_not_after() {
        let mut s = store();
        let env = signed(42, at(2, 12));
        assert_eq!(
            s.apply(&env, tn(at(10, 13))).unwrap_err(),
            FamilyRulesError::Expired
        );
        assert!(s.apply(&env, tn(at(10, 11))).is_ok());
    }

    // ── AC3 rotation ──
    #[test]
    fn accepts_a_document_signed_by_the_pinned_next_key() {
        let mut s = store();
        let env = sign_with(&key(2), "k2", &payload(42, at(2, 12)));
        assert_eq!(s.apply(&env, tn(at(2, 13))).unwrap().revision, 42);
    }

    fn rotation(current: &str, next: Option<(&str, u8)>, issued: DateTime<Utc>) -> SignedEnvelope {
        let mut p = json!({ "type": "key-rotation", "schema": "key-rotation.v1", "issued_at": crate::ts::format(&issued), "current": current });
        if let Some((id, byte)) = next {
            p["next"] = json!({ "key_id": id, "public_key": STANDARD.encode(key(byte).verifying_key().to_bytes()) });
        }
        sign_with(&key(1), "k1", &p)
    }

    #[test]
    fn after_a_rotation_the_old_key_signs_nothing_new_but_its_documents_hold_until_not_after() {
        let mut s = store();
        let old = signed(41, at(2, 12));
        s.apply(&old, tn(at(2, 13))).unwrap();
        // Rotation (signed by the current key): k2 becomes current, k3 is the new next.
        s.rotate(&rotation("k2", Some(("k3", 3)), at(3, 9)), at(3, 9))
            .unwrap();
        let ks = s.key_set();
        assert_eq!(
            ks.keys.iter().find(|k| k.key_id == "k1").unwrap().status,
            KeyStatus::Retired
        );
        assert_eq!(
            ks.keys.iter().find(|k| k.key_id == "k2").unwrap().status,
            KeyStatus::Current
        );
        assert_eq!(
            ks.keys.iter().find(|k| k.key_id == "k3").unwrap().status,
            KeyStatus::Next
        );
        // A document the old key signed before the rotation: accepted until its not_after…
        let mut fresh = store_with(s.key_set().clone());
        assert!(fresh.apply(&old, tn(at(9, 12))).is_ok());
        let mut fresh = store_with(s.key_set().clone());
        assert_eq!(
            fresh.apply(&old, tn(at(10, 13))).unwrap_err(),
            FamilyRulesError::Expired
        );
        // …but one it signs after the rotation is refused.
        let late = signed(43, at(4, 12));
        assert_eq!(
            s.apply(&late, tn(at(4, 13))).unwrap_err(),
            FamilyRulesError::RetiredKey
        );
        // The new current key and the new next key are accepted.
        assert!(s
            .apply(
                &sign_with(&key(2), "k2", &payload(43, at(4, 12))),
                tn(at(4, 13))
            )
            .is_ok());
        assert!(s
            .apply(
                &sign_with(&key(3), "k3", &payload(44, at(4, 12))),
                tn(at(4, 13))
            )
            .is_ok());
    }

    #[test]
    fn refuses_a_rotation_not_signed_by_the_current_key() {
        let mut s = store();
        let mut p = json!({ "type": "key-rotation", "schema": "key-rotation.v1", "issued_at": crate::ts::format(&at(3, 9)), "current": "k2" });
        let by_next = sign_with(&key(2), "k2", &p);
        assert!(s.rotate(&by_next, at(3, 9)).is_err());
        p["type"] = json!("family-rules");
        assert!(s.rotate(&sign_with(&key(1), "k1", &p), at(3, 9)).is_err());
        assert_eq!(s.key_set(), &key_set());
    }

    fn store_with(ks: KeySet) -> FamilyRulesStore {
        FamilyRulesStore::new(ks, DEVICE, Box::new(MemoryFloor::default()))
    }

    // ── AC4 floor ──
    #[test]
    fn rejects_a_revision_below_the_floor() {
        let mut s = store();
        s.apply(&signed(42, at(2, 12)), tn(at(2, 13))).unwrap();
        assert_eq!(
            s.apply(&signed(41, at(2, 14)), tn(at(2, 15))).unwrap_err(),
            FamilyRulesError::Rollback {
                floor: 42,
                received: 41
            }
        );
        assert_eq!(s.current().unwrap().revision, 42);
    }

    #[test]
    fn accepts_an_identical_replay_of_the_document_in_force() {
        let mut s = store();
        let env = signed(42, at(2, 12));
        s.apply(&env, tn(at(2, 13))).unwrap();
        assert!(s.apply(&env, tn(at(2, 14))).is_ok());
    }

    // ── CR1-4 / CR2-2 / counsel F1: documents are ordered by (revision, issued_at) ──
    #[test]
    fn accepts_the_same_revision_with_a_later_issued_at_and_extends_not_after() {
        let mut s = store();
        s.apply(&signed(42, at(2, 12)), tn(at(2, 13))).unwrap();
        let refreshed = signed(42, at(3, 12));
        assert_eq!(
            s.apply(&refreshed, tn(at(3, 13))).unwrap().issued_at,
            at(3, 12)
        );
        assert_eq!(s.current_envelope().unwrap(), &refreshed);
        // Fresh until 11 Nov 12:00, not 10 Nov.
        assert!(!s.is_stale(at(10, 20)));
        assert_eq!(s.revision_floor(), 42);
    }

    #[test]
    fn refuses_the_same_revision_with_an_older_issued_at() {
        let mut s = store();
        s.apply(&signed(42, at(3, 12)), tn(at(3, 13))).unwrap();
        assert_eq!(
            s.apply(&signed(42, at(2, 12)), tn(at(3, 14))).unwrap_err(),
            FamilyRulesError::OlderIssue(42)
        );
        assert_eq!(s.current().unwrap().issued_at, at(3, 12));
    }

    #[test]
    fn refuses_other_bytes_with_the_same_revision_and_issued_at() {
        let mut s = store();
        s.apply(&signed(42, at(2, 12)), tn(at(2, 13))).unwrap();
        let mut p = payload(42, at(2, 12));
        p["rules"]["allow_requests"] = json!(false);
        assert_eq!(
            s.apply(&sign_with(&key(1), "k1", &p), tn(at(2, 14)))
                .unwrap_err(),
            FamilyRulesError::ReplayMismatch(42)
        );
    }

    #[test]
    fn a_quiet_family_stays_fresh_across_nine_days_of_refreshes() {
        let mut s = store();
        for day in 2..=11 {
            s.apply(&signed(42, at(day, 12)), tn(at(day, 13))).unwrap();
            assert!(!s.is_stale(at(day, 13)), "day {day}");
        }
        assert!(!s.is_stale(at(12, 12)));
    }

    #[test]
    fn recovers_from_a_lost_cache_by_fetching() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("revision-floor");
        let first = signed(42, at(2, 12));
        let mut s = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        s.apply(&first, tn(at(2, 13))).unwrap();
        // The cache file is gone; the floor survives. The same document fetched again (same
        // digest) or a fresh one at the floor's revision restores the rules.
        let mut again = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        assert!(again.current().is_none());
        assert_eq!(again.apply(&first, tn(at(2, 14))).unwrap().revision, 42);
        let mut third = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        assert_eq!(
            third
                .apply(&signed(42, at(2, 15)), tn(at(2, 16)))
                .unwrap()
                .revision,
            42
        );
        // …but never an older one.
        let mut fourth = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        assert_eq!(
            fourth.apply(&first, tn(at(2, 17))).unwrap_err(),
            FamilyRulesError::OlderIssue(42)
        );
    }

    #[test]
    fn a_floor_file_that_cannot_be_read_fails_closed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("revision-floor");
        std::fs::write(&path, "not a floor").unwrap();
        let mut s = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        assert!(matches!(
            s.apply(&signed(1, at(2, 12)), tn(at(2, 13))),
            Err(FamilyRulesError::Floor(_))
        ));
        assert!(s.current().is_none());
    }

    // ── CR1-3: not_after is bounded; a retired key has a window ──
    #[test]
    fn rejects_a_document_valid_for_longer_than_eight_days() {
        let mut s = store();
        let mut p = payload(42, at(2, 12));
        p["not_after"] = json!("2099-01-01T00:00:00.000Z");
        assert_eq!(
            s.apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
                .unwrap_err(),
            FamilyRulesError::ValidityTooLong
        );
        p["not_after"] = json!(crate::ts::format(
            &(at(2, 12) + chrono::TimeDelta::days(8) + chrono::TimeDelta::seconds(1))
        ));
        assert_eq!(
            s.apply(&sign_with(&key(1), "k1", &p), tn(at(2, 13)))
                .unwrap_err(),
            FamilyRulesError::ValidityTooLong
        );
        // Exactly eight days (what the server issues) is accepted.
        assert!(s.apply(&signed(42, at(2, 12)), tn(at(2, 13))).is_ok());
    }

    #[test]
    fn a_retired_key_is_trusted_only_inside_its_window() {
        let mut ks = key_set();
        ks.keys[0].status = KeyStatus::Retired;
        ks.keys[0].retired_at = Some(at(3, 0));
        ks.keys[1].status = KeyStatus::Current;
        // Issued before retirement: accepted while now <= retired_at + 8 days.
        let mut s = store_with(ks.clone());
        assert!(s.apply(&signed(41, at(2, 23)), tn(at(3, 1))).is_ok());
        // A document issued after retirement, or presented after the window: refused.
        let mut s = store_with(ks.clone());
        assert_eq!(
            s.apply(&signed(41, at(3, 1)), tn(at(3, 2))).unwrap_err(),
            FamilyRulesError::RetiredKey
        );
        // A compromised retired key back-dating a document with a far not_after: refused, so
        // nothing it signed outlives retired_at + 8 days.
        let mut s = store_with(ks);
        let mut p = payload(41, at(2, 23));
        p["not_after"] = json!("2099-01-01T00:00:00.000Z");
        assert_eq!(
            s.apply(&sign_with(&key(1), "k1", &p), tn(at(20, 0)))
                .unwrap_err(),
            FamilyRulesError::ValidityTooLong
        );
        assert_eq!(
            s.apply(&signed(41, at(2, 23)), tn(at(11, 1))).unwrap_err(),
            FamilyRulesError::Expired
        );
    }

    #[test]
    fn refuses_a_rotation_whose_next_key_is_already_pinned() {
        let mut s = store();
        // `next` naming the current key would drop it from the set.
        assert!(s
            .rotate(&rotation("k2", Some(("k1", 1)), at(3, 9)), at(3, 9))
            .is_err());
        assert!(s
            .rotate(&rotation("k2", Some(("k2", 2)), at(3, 9)), at(3, 9))
            .is_err());
        assert_eq!(s.key_set(), &key_set());
    }

    #[test]
    fn the_floor_survives_a_restart_and_a_lost_cache() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("revision-floor");
        let mut s = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        s.apply(&signed(42, at(2, 12)), tn(at(2, 13))).unwrap();
        // A new process with no cached document still refuses an older one.
        let mut again = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        assert_eq!(again.revision_floor(), 42);
        assert_eq!(
            again
                .apply(&signed(40, at(2, 14)), tn(at(2, 15)))
                .unwrap_err(),
            FamilyRulesError::Rollback {
                floor: 42,
                received: 40
            }
        );
    }

    #[test]
    fn restores_the_cached_document_after_a_restart_even_when_stale() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("revision-floor");
        let env = signed(42, at(2, 12));
        let mut s = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        s.apply(&env, tn(at(2, 13))).unwrap();
        let mut again = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        assert_eq!(again.restore(&env).unwrap().revision, 42);
        assert!(again.is_stale(at(11, 0)));
        assert!(!again.is_stale(at(3, 0)));
        // An older cached envelope (a swapped cache file) is not restored.
        let mut third = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        assert!(third.restore(&signed(41, at(2, 12))).is_err());
        assert!(third.current().is_none());
    }

    // ── AC5 ──
    #[test]
    fn stores_a_newer_document_raises_the_floor_and_reports_the_applied_revision() {
        let mut s = store();
        assert_eq!(s.applied_policy_revision(), 0);
        s.apply(&signed(41, at(2, 12)), tn(at(2, 13))).unwrap();
        s.apply(&signed(42, at(2, 14)), tn(at(2, 15))).unwrap();
        assert_eq!(s.applied_policy_revision(), 42);
        assert_eq!(s.revision_floor(), 42);
        assert_eq!(s.current_envelope().unwrap(), &signed(42, at(2, 14)));
    }
}
