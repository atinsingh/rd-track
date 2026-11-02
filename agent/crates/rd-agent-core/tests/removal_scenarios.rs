//! Code counsel v1.2 CC-5: the removal-protection scenario vectors
//! (`tests/fixtures/removal-scenarios.v1.json`) run against the device-side façade,
//! [`RemovalGuard`]: documents, clock moves, codes, process kills and reboots, with the expected
//! protection states and code results. The Kotlin (OK-511) and Swift (OK-807) ports run the same
//! file.

use std::path::PathBuf;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::{DateTime, TimeDelta, Utc};
use ed25519_dalek::{Signer, SigningKey};
use rd_agent_core::family_rules::{
    FamilyRulesStore, FileFloor, KeySet, KeyStatus, PinnedSigningKey, SignedEnvelope,
};
use rd_agent_core::removal::{code_counter, removal_code, CodeError, OffReason, ProtectionState};
use rd_agent_core::removal_guard::{FileGuardState, GuardError, RemovalGuard};
use serde_json::{json, Value};

const DEVICE: &str = "6f1c2c1e-0000-4000-8000-000000000001";

fn fixture() -> Value {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/removal-scenarios.v1.json");
    serde_json::from_str(&std::fs::read_to_string(&path).expect("scenario fixture")).expect("JSON")
}

fn signing_key() -> SigningKey {
    SigningKey::from_bytes(&[7; 32])
}

fn key_set() -> KeySet {
    KeySet {
        keys: vec![PinnedSigningKey {
            key_id: "k1".into(),
            public_key: STANDARD.encode(signing_key().verifying_key().to_bytes()),
            status: KeyStatus::Current,
            retired_at: None,
        }],
    }
}

fn ts(t: DateTime<Utc>) -> String {
    rd_agent_core::ts::format(&t)
}

/// A full `family-rules.v1` the server would sign at `issued`, with the step's overrides.
fn document(
    revision: i64,
    issued: DateTime<Utc>,
    over: &serde_json::Map<String, Value>,
) -> SignedEnvelope {
    let mut p = json!({
        "type": "family-rules",
        "schema": "family-rules.v1",
        "organization_id": "00000000-0000-4000-8000-0000000000aa",
        "child_id": "00000000-0000-4000-8000-0000000000bb",
        "device_id": DEVICE,
        "revision": revision,
        "issued_at": ts(issued),
        "not_after": ts(issued + TimeDelta::days(8)),
        "server_time": ts(issued),
        "lifecycle": { "state": "active" },
        "rules": {
            "daily_budget": { "mon": 60, "tue": 60, "wed": 60, "thu": 60, "fri": 90, "sat": 180, "sun": 120 },
            "routines": [],
            "blocked_apps": [],
            "always_allowed_apps": [],
            "app_limits": [],
            "web": { "block_adult": true, "safe_search": true, "blocked_domains": [], "allowed_domains": [] },
            "pause_until": null,
            "allow_requests": true
        },
        "protected_domains": [],
        "protected_apps": [],
        "category_map_version": 1,
        "signed_lists": {},
        "resolver": { "endpoint_id": "family-default" },
        "child": { "tier": "detail", "language": "en-CA", "timezone": "America/Toronto", "adults": [{ "name": "Ana" }] },
        "facts": { "budget": {} },
        "bonus": { "local_date": "2026-11-02", "minutes": 0 },
        "removal_protection": "on",
        "removal_secret_version": 1,
        "protection_until": "2032-05-01"
    });
    for (k, v) in over {
        if k == "issued_at_offset_s" {
            continue;
        }
        p[k] = v.clone();
    }
    let bytes = serde_json::to_vec(&p).expect("payload");
    SignedEnvelope {
        payload_b64: STANDARD.encode(&bytes),
        signature_b64: STANDARD.encode(signing_key().sign(&bytes).to_bytes()),
        key_id: "k1".into(),
    }
}

fn hex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).expect("hex"))
        .collect()
}

/// A simulated device: the true time, its wall clock and its uptime, with the guard's files.
struct Device {
    dir: tempfile::TempDir,
    secret: Vec<u8>,
    real: DateTime<Utc>,
    wall_offset: TimeDelta,
    mono: Duration,
    revision: i64,
    guard: Option<RemovalGuard>,
}

impl Device {
    fn new(start: DateTime<Utc>, secret: Vec<u8>) -> Self {
        let mut d = Self {
            dir: tempfile::tempdir().expect("tempdir"),
            secret,
            real: start,
            wall_offset: TimeDelta::zero(),
            mono: Duration::from_secs(1_000),
            revision: 0,
            guard: None,
        };
        d.start();
        d
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    /// The service starts (at boot, or after the process died): everything from its files.
    fn start(&mut self) {
        let rules = FamilyRulesStore::new(
            key_set(),
            DEVICE,
            Box::new(FileFloor::new(self.path("floor.json"))),
        );
        let store = Box::new(FileGuardState::new(self.path("removal-guard.json")));
        self.guard = Some(
            RemovalGuard::open(rules, store, Some(self.secret.clone()), self.mono).expect("open"),
        );
    }

    fn guard(&mut self) -> &mut RemovalGuard {
        self.guard.as_mut().expect("running")
    }

    fn wall(&self) -> DateTime<Utc> {
        self.real + self.wall_offset
    }

    fn awake(&mut self, s: i64) {
        self.real += TimeDelta::seconds(s);
        self.mono += Duration::from_secs(u64::try_from(s).expect("forward only"));
    }
}

fn delta(v: &Value) -> i64 {
    v.as_i64().expect("seconds")
}

fn run(name: &str, start: DateTime<Utc>, secret: &[u8], steps: &[Value]) {
    let mut d = Device::new(start, secret.to_vec());
    for (i, step) in steps.iter().enumerate() {
        let at = format!("{name}, step {i}: {step}");
        let mut code: Option<Result<u64, CodeError>> = None;
        let mut refused = false;
        if let Some(s) = step.get("advance_s") {
            d.awake(delta(s));
        }
        if let Some(s) = step.get("sleep_s") {
            // Suspended: the true time and the wall clock move; uptime (Instant) does not.
            d.real += TimeDelta::seconds(delta(s));
        }
        if let Some(s) = step.get("wall_offset_s") {
            d.wall_offset = TimeDelta::seconds(delta(s));
        }
        if let Some(over) = step.get("doc") {
            let over = over.as_object().expect("doc overrides");
            let issued =
                d.real + TimeDelta::seconds(over.get("issued_at_offset_s").map_or(0, delta));
            d.revision += 1;
            let env = document(d.revision, issued, over);
            let mono = d.mono;
            match d.guard().on_envelope(&env, mono) {
                Ok(_) => {}
                Err(GuardError::Rules(_)) => refused = true,
                Err(e) => panic!("{at}: {e}"),
            }
        }
        if step.get("tick").is_some() {
            let mono = d.mono;
            d.guard().tick(mono).expect("tick");
        }
        if step.get("kill").is_some() {
            // The process dies: nothing more is written; it restarts on the same boot.
            d.guard = None;
            d.start();
        }
        if let Some(r) = step.get("reboot") {
            d.guard = None;
            d.real += TimeDelta::seconds(r.get("off_s").map_or(0, delta));
            d.mono = Duration::from_secs(5);
            d.start();
        }
        if let Some(c) = step.get("code") {
            let shown = d.real + TimeDelta::seconds(c.get("real_offset_s").map_or(0, delta));
            assert_eq!(c["step"], "real", "{at}");
            let typed = if c.get("valid").and_then(Value::as_bool) == Some(false) {
                // Never this step's (or a neighbour's) code.
                let right = removal_code(&d.secret, code_counter(shown));
                if right == "00000000" {
                    "11111111".to_string()
                } else {
                    "00000000".to_string()
                }
            } else {
                removal_code(&d.secret, code_counter(shown))
            };
            let (mono, wall) = (d.mono, d.wall());
            code = Some(
                d.guard()
                    .verify_code(&typed, mono, wall)
                    .expect("verify_code"),
            );
        }
        let Some(expect) = step.get("expect") else {
            continue;
        };
        assert_eq!(
            refused,
            expect
                .get("refused")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            "{at}: refused"
        );
        if let Some(want) = expect.get("code").and_then(Value::as_str) {
            let got = code.unwrap_or_else(|| panic!("{at}: no code typed"));
            let ok = matches!(
                (want, got),
                ("ok", Ok(_))
                    | ("wrong", Err(CodeError::Wrong))
                    | ("used", Err(CodeError::Used))
                    | ("locked", Err(CodeError::Locked(_)))
            );
            assert!(ok, "{at}: code {got:?}, expected {want}");
        }
        if let Some(want) = expect.get("state").and_then(Value::as_str) {
            let mono = d.mono;
            let got = d.guard().state(mono).expect("state");
            let expected = match (want, expect.get("reason")) {
                ("on", None) => ProtectionState::On,
                ("off", Some(r)) => ProtectionState::Off(
                    serde_json::from_value::<OffReason>(r.clone()).expect("reason"),
                ),
                other => panic!("{at}: bad expectation {other:?}"),
            };
            assert_eq!(got, expected, "{at}");
        }
    }
}

#[test]
fn the_removal_guard_matches_the_shared_scenarios() {
    let v = fixture();
    let start = rd_agent_core::ts::parse(v["start"].as_str().expect("start")).expect("start");
    let secret = hex(v["secret_hex"].as_str().expect("secret"));
    let scenarios = v["scenarios"].as_array().expect("scenarios");
    let names: Vec<&str> = scenarios
        .iter()
        .map(|s| s["name"].as_str().expect("name"))
        .collect();
    // The four the counsel asked for, at least.
    for must in [
        "a year forward, online",
        "killed after each wrong code",
        "a restart",
        "8 hours asleep, then the parent's current code",
    ] {
        assert!(
            names.iter().any(|n| n.contains(must)),
            "missing scenario: {must}"
        );
    }
    for s in scenarios {
        run(
            s["name"].as_str().expect("name"),
            start,
            &secret,
            s["steps"].as_array().expect("steps"),
        );
    }
}

/// The state is one versioned file, replaced atomically (no temporary file is left behind).
#[test]
fn the_state_is_one_versioned_file() {
    let mut d = Device::new(
        rd_agent_core::ts::parse("2026-11-02T12:00:00Z").expect("t"),
        vec![1; 32],
    );
    d.revision += 1;
    let env = document(1, d.real, &serde_json::Map::new());
    let mono = d.mono;
    d.guard().on_envelope(&env, mono).expect("doc");
    let raw: Value =
        serde_json::from_slice(&std::fs::read(d.path("removal-guard.json")).expect("state file"))
            .expect("JSON");
    assert_eq!(raw["v"], 1);
    for key in ["trusted", "latch", "code", "view"] {
        assert!(raw.get(key).is_some(), "{key} in the one state file");
    }
    let leftovers: Vec<_> = std::fs::read_dir(d.dir.path())
        .expect("dir")
        .filter_map(Result::ok)
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".tmp"))
        .collect();
    assert!(leftovers.is_empty(), "{leftovers:?}");
    // Another version is refused, not silently reset (a reset would clear the lockout).
    std::fs::write(d.path("removal-guard.json"), br#"{"v":2}"#).expect("write");
    let rules = FamilyRulesStore::new(
        key_set(),
        DEVICE,
        Box::new(FileFloor::new(d.path("floor.json"))),
    );
    let err = RemovalGuard::open(
        rules,
        Box::new(FileGuardState::new(d.path("removal-guard.json"))),
        None,
        Duration::ZERO,
    )
    .unwrap_err();
    assert!(matches!(err, GuardError::State(_)), "{err:?}");
}
