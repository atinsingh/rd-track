//! The device's own identity in family mode (OK-157; OK-111 AC2, NFR-7; architecture §5.1, §6.2).
//!
//! * [`install_fingerprint`]: `SHA-256(OS machine id ‖ "openkin-device-v1")`, hex, sent with the
//!   link request so the server can tell a reinstall of the same computer (OK-110a). The server
//!   keeps only an HMAC of it and never returns it.
//! * [`DeviceKey`]: the Ed25519 key pair generated at enrolment. The public half goes to
//!   `POST /v1/devices/enroll` as `device_public_key` (raw 32 bytes, base64); the private half
//!   stays in the OS-protected credential store ([`crate::platform::secret_names::DEVICE_KEY`]).
//! * [`DeviceSigner`]: signs every `/v1/device/*` call with `x-ok-sig: t=<unix s>,s=<base64>` over
//!   [`signature_base`] (method, path with query, SHA-256 of the raw body, time). The time is the
//!   wall clock corrected by the offset to the server's clock ([`ServerClock`]: learned from every
//!   response's `Date` and from `server_time`, and persisted), so a child who moves the
//!   computer's clock does not make every call fail the server's ±300 s check.

use std::sync::atomic::{AtomicI64, Ordering};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};

/// The domain tag appended to the machine id before hashing (OK-110a, OK-157 AC1).
pub const FINGERPRINT_TAG: &str = "openkin-device-v1";
/// The request-signature header (`DEVICE_SIGNATURE_HEADER` in `packages/contracts`).
pub const SIGNATURE_HEADER: &str = "x-ok-sig";
/// The domain tag of the signed string (`deviceSignatureBase` in `packages/contracts`).
pub const SIGNATURE_TAG: &str = "openkin-device-sig-v1";

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// `SHA-256(machine_id ‖ "openkin-device-v1")`, lower-case hex (64 characters). The machine id is
/// trimmed (files and command output end with a newline); `None` for an empty one.
pub fn install_fingerprint(machine_id: &str) -> Option<String> {
    let id = machine_id.trim();
    if id.is_empty() {
        return None;
    }
    let mut h = Sha256::new();
    h.update(id.as_bytes());
    h.update(FINGERPRINT_TAG.as_bytes());
    Some(hex(&h.finalize()))
}

/// Lower-case hex SHA-256 of a request body (of the empty string when there is none).
pub fn body_sha256(body: Option<&[u8]>) -> String {
    hex(&Sha256::digest(body.unwrap_or_default()))
}

/// The exact bytes signed: tag, upper-case method, path with query, body hash, unix time.
pub fn signature_base(
    method: &str,
    path_with_query: &str,
    body_sha256_hex: &str,
    t: i64,
) -> String {
    format!(
        "{SIGNATURE_TAG}\n{}\n{path_with_query}\n{body_sha256_hex}\n{t}",
        method.to_ascii_uppercase()
    )
}

/// The path and query of an absolute URL (`https://h:1/v1/x?y=1` → `/v1/x?y=1`): what the
/// server sees as the request URL and checks the signature against. The fragment is dropped.
pub fn path_with_query(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let rest = rest.split('#').next().unwrap_or_default();
    match rest.find(['/', '?']) {
        Some(i) if rest.as_bytes()[i] == b'/' => rest[i..].to_owned(),
        Some(i) => format!("/{}", &rest[i..]),
        None => "/".to_owned(),
    }
}

/// The device's Ed25519 key pair. Never printed or logged.
pub struct DeviceKey(SigningKey);

impl std::fmt::Debug for DeviceKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("DeviceKey")
            .field(&self.public_key_b64())
            .finish()
    }
}

impl DeviceKey {
    /// A new key from the operating system's random source.
    pub fn generate() -> Self {
        let mut seed = [0u8; 32];
        rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut seed);
        Self(SigningKey::from_bytes(&seed))
    }

    /// The key from its 32-byte seed (as stored); `None` for any other length.
    pub fn from_seed(seed: &[u8]) -> Option<Self> {
        let seed: [u8; 32] = seed.try_into().ok()?;
        Some(Self(SigningKey::from_bytes(&seed)))
    }

    /// The 32-byte seed, for the credential store only.
    pub fn seed(&self) -> [u8; 32] {
        self.0.to_bytes()
    }

    /// The raw 32-byte public key, base64 (`device_public_key`, 44 characters).
    pub fn public_key_b64(&self) -> String {
        STANDARD.encode(self.0.verifying_key().to_bytes())
    }

    /// The `x-ok-sig` value for one request at unix time `t`.
    pub fn signature_header(&self, method: &str, url: &str, body: Option<&[u8]>, t: i64) -> String {
        let base = signature_base(method, &path_with_query(url), &body_sha256(body), t);
        let sig = self.0.sign(base.as_bytes());
        format!("t={t},s={}", STANDARD.encode(sig.to_bytes()))
    }
}

/// A change of the offset smaller than this is jitter (an HTTP `Date` has whole seconds) and is
/// not written to disk.
const OFFSET_SAVE_STEP_S: i64 = 2;

/// The offset from this computer's wall clock to the server's (server minus wall, in seconds),
/// for request signatures only (CR2b-1, contract decision D1).
///
/// It is learned from **every** response: the HTTP `Date` header (the link and enrolment
/// responses and a 401 included) and the `server_time` of a heartbeat or of a signature
/// refusal. It is persisted (`server-clock.json` in the data directory), so a computer whose
/// clock is hours off signs correctly from its first call after a restart. It never moves
/// trusted time: an unverified response can only correct the time a request is signed with.
#[derive(Debug)]
pub struct ServerClock {
    offset_s: AtomicI64,
    saved_s: AtomicI64,
    path: Option<std::path::PathBuf>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct SavedOffset {
    v: u32,
    offset_s: i64,
}

impl ServerClock {
    /// An offset kept in memory only, starting at 0.
    pub fn in_memory() -> Self {
        Self {
            offset_s: AtomicI64::new(0),
            saved_s: AtomicI64::new(0),
            path: None,
        }
    }

    /// The offset persisted at `path` (0 when the file is missing or unreadable); changes are
    /// written back there.
    pub fn open(path: impl Into<std::path::PathBuf>) -> Self {
        let path = path.into();
        let offset = std::fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice::<SavedOffset>(&b).ok())
            .map_or(0, |s| s.offset_s);
        Self {
            offset_s: AtomicI64::new(offset),
            saved_s: AtomicI64::new(offset),
            path: Some(path),
        }
    }

    /// Server minus wall, in seconds.
    pub fn offset_s(&self) -> i64 {
        self.offset_s.load(Ordering::Relaxed)
    }

    /// Records the server's clock `server` seen at wall clock `wall`.
    pub fn observe(
        &self,
        server: chrono::DateTime<chrono::Utc>,
        wall: chrono::DateTime<chrono::Utc>,
    ) {
        let offset = (server - wall).num_seconds();
        self.offset_s.store(offset, Ordering::Relaxed);
        let Some(path) = &self.path else {
            return;
        };
        if (offset - self.saved_s.load(Ordering::Relaxed)).abs() < OFFSET_SAVE_STEP_S {
            return;
        }
        let body = serde_json::to_vec(&SavedOffset {
            v: 1,
            offset_s: offset,
        })
        .unwrap_or_default();
        match crate::family_rules::write_atomic(path, &body) {
            Ok(()) => self.saved_s.store(offset, Ordering::Relaxed),
            Err(e) => log::warn!("could not keep the server clock offset: {e}"),
        }
    }

    /// Records an HTTP `Date` header (`Mon, 02 Nov 2026 12:00:00 GMT`) seen at `wall`; `false`
    /// when it does not parse.
    pub fn observe_http_date(&self, date: &str, wall: chrono::DateTime<chrono::Utc>) -> bool {
        match chrono::DateTime::parse_from_rfc2822(date.trim()) {
            Ok(d) => {
                self.observe(d.with_timezone(&chrono::Utc), wall);
                true
            }
            Err(_) => false,
        }
    }
}

/// Signs device requests with the device key, on the wall clock corrected by the offset to the
/// server's clock ([`ServerClock`]).
#[derive(Debug)]
pub struct DeviceSigner {
    key: DeviceKey,
    clock: std::sync::Arc<ServerClock>,
}

impl DeviceSigner {
    /// A signer for `key` with no known offset (kept in memory).
    pub fn new(key: DeviceKey) -> Self {
        Self {
            key,
            clock: std::sync::Arc::new(ServerClock::in_memory()),
        }
    }

    /// Uses (and updates) `clock`, typically the persisted one of the data directory.
    pub fn with_server_clock(mut self, clock: std::sync::Arc<ServerClock>) -> Self {
        self.clock = clock;
        self
    }

    /// The offset it signs with.
    pub fn server_clock(&self) -> &std::sync::Arc<ServerClock> {
        &self.clock
    }

    /// Records the server's clock from a response (`server_time`) against the wall clock now.
    /// Only the signature time uses it: an unverified response never moves trusted time.
    pub fn observe_server_time(
        &self,
        server: chrono::DateTime<chrono::Utc>,
        wall: chrono::DateTime<chrono::Utc>,
    ) {
        self.clock.observe(server, wall);
    }

    /// The offset applied (server minus wall), in seconds.
    pub fn offset_s(&self) -> i64 {
        self.clock.offset_s()
    }

    /// The `x-ok-sig` value for a request sent at wall clock `wall`.
    pub fn header(
        &self,
        method: &str,
        url: &str,
        body: Option<&[u8]>,
        wall: chrono::DateTime<chrono::Utc>,
    ) -> String {
        let t = wall.timestamp() + self.offset_s();
        self.key.signature_header(method, url, body, t)
    }

    /// The device's public key (base64).
    pub fn public_key_b64(&self) -> String {
        self.key.public_key_b64()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use ed25519_dalek::{Signature, Verifier};

    /// RFC 8032 test 1: the seed of the shared vector in `apps/api/test/device-enrolment.test.ts`.
    const RFC8032_SEED: &str = "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60";

    fn rfc_key() -> DeviceKey {
        let seed: Vec<u8> = (0..32)
            .map(|i| u8::from_str_radix(&RFC8032_SEED[2 * i..2 * i + 2], 16).unwrap())
            .collect();
        DeviceKey::from_seed(&seed).unwrap()
    }

    #[test]
    fn ac1_the_fingerprint_is_sha256_of_the_machine_id_and_the_tag() {
        // node: sha256("0123456789abcdef0123456789abcdef" + "openkin-device-v1")
        assert_eq!(
            install_fingerprint("0123456789abcdef0123456789abcdef\n").as_deref(),
            Some("2440ea3dd3461e24f7a7fdfec3a3dff2fff8d43c0ed729a999834e8c14b924b4")
        );
        assert_eq!(install_fingerprint("  \n"), None);
        let fp = install_fingerprint("x").unwrap();
        assert_eq!(fp.len(), 64);
        assert!(fp
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
    }

    #[test]
    fn ac4_the_canonical_string_matches_the_contract_vector() {
        // packages/contracts/test/device-signature.test.ts
        assert_eq!(
            body_sha256(Some(br#"{"a":1}"#)),
            "015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862"
        );
        assert_eq!(
            body_sha256(None),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            signature_base(
                "post",
                "/v1/device/heartbeat?x=1",
                "015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862",
                1793019600
            ),
            "openkin-device-sig-v1\nPOST\n/v1/device/heartbeat?x=1\n015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862\n1793019600"
        );
    }

    #[test]
    fn ac4_the_rfc8032_key_signs_the_vector_as_node_does() {
        let k = rfc_key();
        assert_eq!(
            k.public_key_b64(),
            "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo="
        );
        // node:crypto sign(null, base, key) over the vector above.
        assert_eq!(
            k.signature_header(
                "POST",
                "http://127.0.0.1:4100/v1/device/heartbeat?x=1",
                Some(br#"{"a":1}"#),
                1793019600
            ),
            "t=1793019600,s=VkGRpTeZ6pu/t529TDeBrslKkCQnaOQNKWJE6gUts4mJRn51k7JFLK4RdgVh6kIW9R9hB/k8DBycDyzIofl8DQ=="
        );
    }

    #[test]
    fn paths_are_taken_from_the_url_as_the_server_sees_them() {
        assert_eq!(
            path_with_query("https://a.test/v1/device/sync?revision=4&inbox="),
            "/v1/device/sync?revision=4&inbox="
        );
        assert_eq!(
            path_with_query("http://[::1]:3000/base/v1/x#frag"),
            "/base/v1/x"
        );
        assert_eq!(path_with_query("https://a.test"), "/");
        assert_eq!(path_with_query("https://a.test?x=1"), "/?x=1");
    }

    #[test]
    fn ac2_keys_round_trip_through_their_seed_and_are_fresh() {
        let a = DeviceKey::generate();
        let b = DeviceKey::from_seed(&a.seed()).unwrap();
        assert_eq!(a.public_key_b64(), b.public_key_b64());
        assert_eq!(a.public_key_b64().len(), 44);
        assert_ne!(DeviceKey::generate().public_key_b64(), a.public_key_b64());
        assert!(DeviceKey::from_seed(&[1; 31]).is_none());
        assert!(!format!("{a:?}").contains(&format!("{:?}", a.seed())));
    }

    #[test]
    fn the_signer_uses_the_server_offset_and_verifies() {
        let s = DeviceSigner::new(rfc_key());
        let wall = Utc.with_ymd_and_hms(2026, 11, 2, 10, 0, 0).unwrap();
        s.observe_server_time(wall + chrono::Duration::seconds(400), wall);
        let h = s.header("GET", "https://a.test/v1/device/family-rules", None, wall);
        let (t, sig) = h.split_once(",s=").unwrap();
        let t: i64 = t.strip_prefix("t=").unwrap().parse().unwrap();
        assert_eq!(t, wall.timestamp() + 400);
        let base = signature_base("GET", "/v1/device/family-rules", &body_sha256(None), t);
        let sig = Signature::from_slice(&STANDARD.decode(sig).unwrap()).unwrap();
        rfc_key()
            .0
            .verifying_key()
            .verify(base.as_bytes(), &sig)
            .unwrap();
    }

    use chrono::Utc;
}
