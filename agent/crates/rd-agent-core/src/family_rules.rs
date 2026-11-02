//! The family rules document (`family-rules.v1`, ADR-0008, OK-115a).
//!
//! A child's device receives its rules as an Ed25519-signed envelope
//! `{payload_b64, signature_b64, key_id}` from `GET /v1/device/family-rules`. This module
//! verifies it against the **pinned key set** (current and next key, REC-4), checks the
//! payload's `type`, `schema`, `device_id` and `not_after`, enforces the revision floor
//! (lower is refused; equal only with identical bytes), and keeps the last good document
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

/// The payload `type` of a family rules document (domain separation from Track's policy).
pub const FAMILY_RULES_TYPE: &str = "family-rules";
/// The schema major version this agent understands; minor versions are additive.
pub const FAMILY_RULES_SCHEMA: &str = "family-rules.v1";
/// The payload `type` of a key rotation message.
pub const KEY_ROTATION_TYPE: &str = "key-rotation";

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
    /// Same revision as the floor, but not the same bytes.
    #[error("revision {0} replayed with different content")]
    ReplayMismatch(i64),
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

/// Web rules.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebRules {
    /// Adult, gambling, malware and phishing blocked by the family resolver.
    pub block_adult: bool,
    /// SafeSearch and YouTube Restricted Mode.
    pub safe_search: bool,
    /// Never allowed.
    pub blocked_domains: Vec<String>,
    /// Always allowed (grants included).
    pub allowed_domains: Vec<String>,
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
    /// `active`, `ending`, `ended` or `paused`.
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
    /// The rules to enforce.
    pub rules: FamilyRules,
    /// Never blocked, counted or reported (FR-77).
    pub protected_domains: Vec<String>,
    /// Never blocked, counted or reported (FR-77).
    pub protected_apps: Vec<String>,
    /// The category map version to hold.
    pub category_map_version: i64,
    /// Signed list versions to hold.
    #[serde(default)]
    pub signed_lists: BTreeMap<String, i64>,
    /// DNS resolver.
    pub resolver: Resolver,
    /// The child.
    pub child: ChildInfo,
    /// What the child's app shows (shape grows with OK-129).
    #[serde(default)]
    pub facts: serde_json::Value,
    /// Today's bonus.
    pub bonus: Bonus,
}

/// Where the revision floor lives: a store a standard child account cannot write (the
/// service's own data directory). The floor only ever goes up.
pub trait RevisionFloorStore: Send {
    /// The stored floor, if any.
    fn load(&self) -> Option<i64>;
    /// Stores a new floor.
    fn store(&mut self, revision: i64) -> Result<(), String>;
}

/// In-memory floor (tests).
#[derive(Debug, Default, Clone)]
pub struct MemoryFloor(pub Option<i64>);

impl RevisionFloorStore for MemoryFloor {
    fn load(&self) -> Option<i64> {
        self.0
    }
    fn store(&mut self, revision: i64) -> Result<(), String> {
        self.0 = Some(revision);
        Ok(())
    }
}

/// A floor kept in one small file in the service's data directory, replaced atomically.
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
    fn load(&self) -> Option<i64> {
        std::fs::read_to_string(&self.path)
            .ok()?
            .trim()
            .parse()
            .ok()
    }
    fn store(&mut self, revision: i64) -> Result<(), String> {
        let tmp = self.path.with_extension("tmp");
        std::fs::write(&tmp, revision.to_string()).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|e| e.to_string())
    }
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
    if now > doc.not_after {
        return Err(FamilyRulesError::Expired);
    }
    if key.status == KeyStatus::Retired
        && key.retired_at.is_none_or(|retired| doc.issued_at > retired)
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
        }
    }

    /// Verifies an envelope and, if it is newer than the floor, makes it the document in force
    /// and raises the floor. An equal revision is accepted only with identical bytes.
    pub fn apply(
        &mut self,
        env: &SignedEnvelope,
        now: DateTime<Utc>,
    ) -> Result<&FamilyRulesDocument, FamilyRulesError> {
        let (doc, bytes) = verify_family_rules(&self.keys, &self.device_id, env, now)?;
        let floor = self.revision_floor();
        if doc.revision < floor {
            return Err(FamilyRulesError::Rollback {
                floor,
                received: doc.revision,
            });
        }
        if doc.revision == floor && floor > 0 {
            let same = self
                .current
                .as_ref()
                .and_then(|(_, held)| decode_b64(&held.payload_b64))
                .is_some_and(|held| held == bytes);
            if !same {
                return Err(FamilyRulesError::ReplayMismatch(doc.revision));
            }
        } else {
            self.floor
                .store(doc.revision)
                .map_err(FamilyRulesError::Floor)?;
        }
        self.current = Some((doc, env.clone()));
        Ok(self.current.as_ref().map(|(d, _)| d).expect("just stored"))
    }

    /// Restores the envelope the service cached on disk at startup. It must still verify for
    /// this device and carry exactly the floor's revision; past `not_after` it is kept anyway
    /// (the device is then stale: it keeps the last restrictions, ADR-0008).
    pub fn restore(
        &mut self,
        env: &SignedEnvelope,
    ) -> Result<&FamilyRulesDocument, FamilyRulesError> {
        let (doc, _) =
            verify_family_rules(&self.keys, &self.device_id, env, DateTime::<Utc>::MIN_UTC)?;
        let floor = self.revision_floor();
        if doc.revision != floor {
            return Err(FamilyRulesError::Rollback {
                floor,
                received: doc.revision,
            });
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
            self.keys.keys.retain(|k| k.key_id != n.key_id);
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
        self.floor.load().unwrap_or(0)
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
        assert_eq!(doc.rules.web.allowed_domains, vec!["khanacademy.org"]);
        assert_eq!(doc.child.adults[0].name, "Ana");
        // Track's policy document cannot read it.
        assert!(serde_json::from_value::<crate::policy::PolicyDocument>(p).is_err());
    }

    #[test]
    fn ignores_fields_a_later_minor_version_adds() {
        let mut p = payload(41, at(2, 12));
        p["schema"] = json!("family-rules.v1.3");
        p["something_new"] = json!({ "x": 1 });
        let mut s = store();
        assert!(s.apply(&sign_with(&key(1), "k1", &p), at(2, 13)).is_ok());
    }

    // ── AC2 ──
    #[test]
    fn rejects_an_unknown_key_id_and_keeps_the_last_good_document() {
        let mut s = store();
        s.apply(&signed(41, at(2, 12)), at(2, 13)).unwrap();
        let forged = sign_with(&key(9), "k9", &payload(42, at(2, 12)));
        assert_eq!(
            s.apply(&forged, at(2, 13)).unwrap_err(),
            FamilyRulesError::UnknownKey("k9".into())
        );
        // Signed by an unpinned key under a pinned id.
        let imposter = sign_with(&key(9), "k1", &payload(42, at(2, 12)));
        assert_eq!(
            s.apply(&imposter, at(2, 13)).unwrap_err(),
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
            s.apply(&env, at(2, 13)).unwrap_err(),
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
            s.apply(&sign_with(&key(1), "k1", &p), at(2, 13))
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
            s.apply(&sign_with(&key(1), "k1", &p), at(2, 13))
                .unwrap_err(),
            FamilyRulesError::UnsupportedSchema("family-rules.v2".into())
        );
        p["schema"] = json!("family-rules.v10");
        assert!(matches!(
            s.apply(&sign_with(&key(1), "k1", &p), at(2, 13)),
            Err(FamilyRulesError::UnsupportedSchema(_))
        ));
    }

    #[test]
    fn rejects_another_device() {
        let mut p = payload(42, at(2, 12));
        p["device_id"] = json!("someone-else");
        let mut s = store();
        assert_eq!(
            s.apply(&sign_with(&key(1), "k1", &p), at(2, 13))
                .unwrap_err(),
            FamilyRulesError::WrongDevice
        );
    }

    #[test]
    fn rejects_a_document_past_not_after() {
        let mut s = store();
        let env = signed(42, at(2, 12));
        assert_eq!(
            s.apply(&env, at(10, 13)).unwrap_err(),
            FamilyRulesError::Expired
        );
        assert!(s.apply(&env, at(10, 11)).is_ok());
    }

    // ── AC3 rotation ──
    #[test]
    fn accepts_a_document_signed_by_the_pinned_next_key() {
        let mut s = store();
        let env = sign_with(&key(2), "k2", &payload(42, at(2, 12)));
        assert_eq!(s.apply(&env, at(2, 13)).unwrap().revision, 42);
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
        s.apply(&old, at(2, 13)).unwrap();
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
        assert!(fresh.apply(&old, at(9, 12)).is_ok());
        let mut fresh = store_with(s.key_set().clone());
        assert_eq!(
            fresh.apply(&old, at(10, 13)).unwrap_err(),
            FamilyRulesError::Expired
        );
        // …but one it signs after the rotation is refused.
        let late = signed(43, at(4, 12));
        assert_eq!(
            s.apply(&late, at(4, 13)).unwrap_err(),
            FamilyRulesError::RetiredKey
        );
        // The new current key and the new next key are accepted.
        assert!(s
            .apply(
                &sign_with(&key(2), "k2", &payload(43, at(4, 12))),
                at(4, 13)
            )
            .is_ok());
        assert!(s
            .apply(
                &sign_with(&key(3), "k3", &payload(44, at(4, 12))),
                at(4, 13)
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
        s.apply(&signed(42, at(2, 12)), at(2, 13)).unwrap();
        assert_eq!(
            s.apply(&signed(41, at(2, 14)), at(2, 15)).unwrap_err(),
            FamilyRulesError::Rollback {
                floor: 42,
                received: 41
            }
        );
        assert_eq!(s.current().unwrap().revision, 42);
    }

    #[test]
    fn accepts_an_equal_revision_only_with_identical_bytes() {
        let mut s = store();
        let env = signed(42, at(2, 12));
        s.apply(&env, at(2, 13)).unwrap();
        assert!(s.apply(&env, at(2, 14)).is_ok());
        // Same revision, re-signed with other content: refused.
        let other = signed(42, at(2, 15));
        assert_eq!(
            s.apply(&other, at(2, 16)).unwrap_err(),
            FamilyRulesError::ReplayMismatch(42)
        );
    }

    #[test]
    fn the_floor_survives_a_restart_and_a_lost_cache() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("revision-floor");
        let mut s = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        s.apply(&signed(42, at(2, 12)), at(2, 13)).unwrap();
        // A new process with no cached document still refuses an older one.
        let mut again = FamilyRulesStore::new(key_set(), DEVICE, Box::new(FileFloor::new(&path)));
        assert_eq!(again.revision_floor(), 42);
        assert_eq!(
            again.apply(&signed(40, at(2, 14)), at(2, 15)).unwrap_err(),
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
        s.apply(&env, at(2, 13)).unwrap();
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
        s.apply(&signed(41, at(2, 12)), at(2, 13)).unwrap();
        s.apply(&signed(42, at(2, 14)), at(2, 15)).unwrap();
        assert_eq!(s.applied_policy_revision(), 42);
        assert_eq!(s.revision_floor(), 42);
        assert_eq!(s.current_envelope().unwrap(), &signed(42, at(2, 14)));
    }
}
