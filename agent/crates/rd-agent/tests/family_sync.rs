//! OK-115b AC1 and AC3 over real HTTP: the family sync loop (`rd_agent::family`) against a stub
//! server on a loopback port that verifies `x-ok-sig` on every call, holds the long-poll, signs
//! the rules with a test key, and can go offline or revoke the device.

#![allow(clippy::unwrap_used)] // a test-only crate: the stub server's helpers unwrap

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use ed25519_dalek::{Signer, SigningKey, Verifier, VerifyingKey};
use rd_agent::config::{self, Paths};
use rd_agent::credentials::FileCredentialStore;
use rd_agent::family::{self, FamilyExit, FamilyRun};
use rd_agent_core::device_key::{body_sha256, signature_base, DeviceKey};
use rd_agent_core::family_rules::{KeySet, KeyStatus, PinnedSigningKey};
use rd_agent_core::identity::DeviceIdentity;
use rd_agent_core::platform::{secret_names, CredentialStore};
use rd_agent_core::policy::PinnedKey;
use serde_json::{json, Value};

const DEVICE: &str = "6f1c2c1e-0000-4000-8000-000000000001";

fn server_key() -> SigningKey {
    SigningKey::from_bytes(&[7; 32])
}

#[derive(Default)]
struct State {
    revision: i64,
    offline: bool,
    revoked: bool,
    fetches: usize,
    unsigned: usize,
    heartbeats: Vec<Value>,
}

struct Stub {
    url: String,
    state: Arc<(Mutex<State>, Condvar)>,
}

impl Stub {
    fn set(&self, f: impl FnOnce(&mut State)) {
        let (m, cv) = &*self.state;
        f(&mut m.lock().unwrap());
        cv.notify_all();
    }
    fn get<T>(&self, f: impl FnOnce(&State) -> T) -> T {
        f(&self.state.0.lock().unwrap())
    }
}

fn document(revision: i64) -> Value {
    let now = chrono::Utc::now();
    let ts =
        |t: chrono::DateTime<chrono::Utc>| t.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let payload = json!({
        "type": "family-rules", "schema": "family-rules.v1", "minor": 0, "accepts": {"usage.v1": 0},
        "organization_id": "00000000-0000-4000-8000-0000000000aa",
        "child_id": "00000000-0000-4000-8000-0000000000bb",
        "device_id": DEVICE, "revision": revision,
        "issued_at": ts(now), "not_after": ts(now + chrono::TimeDelta::days(8)), "server_time": ts(now),
        "lifecycle": {"state": "active"},
        "rules": {
            "daily_budget": {"mon": 60, "tue": 60, "wed": 60, "thu": 60, "fri": 90, "sat": 100 + revision, "sun": 120},
            "routines": [], "blocked_apps": [], "always_allowed_apps": [], "app_limits": [],
            "web": {"block_adult": true, "safe_search": true, "blocked_domains": [], "allowed_domains": []},
            "pause_until": null, "allow_requests": true
        },
        "protected_domains": [], "protected_apps": [], "category_map_version": 1, "signed_lists": {},
        "resolver": {"endpoint_id": "family-default"},
        "child": {"tier": "detail", "language": "en-CA", "timezone": "America/Toronto", "adults": [{"name": "Ana"}]},
        "facts": {"budget": {}}, "bonus": {"local_date": "2026-11-02", "minutes": 0},
        "removal_protection": "on", "removal_secret_version": 1
    });
    let bytes = serde_json::to_vec(&payload).unwrap();
    json!({"payload_b64": STANDARD.encode(&bytes),
           "signature_b64": STANDARD.encode(server_key().sign(&bytes).to_bytes()), "key_id": "k1"})
}

fn reply(s: &mut TcpStream, status: u16, body: Option<Value>) {
    let body = body
        .map(|b| serde_json::to_vec(&b).unwrap())
        .unwrap_or_default();
    let reason = match status {
        200 => "OK",
        304 => "Not Modified",
        401 => "Unauthorized",
        _ => "Error",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
        body.len()
    );
    let _ = s.write_all(head.as_bytes());
    let _ = s.write_all(&body);
}

fn handle(mut s: TcpStream, state: Arc<(Mutex<State>, Condvar)>, device_key: VerifyingKey) {
    let mut r = BufReader::new(s.try_clone().unwrap());
    let mut line = String::new();
    if r.read_line(&mut line).is_err() {
        return;
    }
    let mut parts = line.split_whitespace();
    let (method, path) = (
        parts.next().unwrap_or("").to_owned(),
        parts.next().unwrap_or("").to_owned(),
    );
    let mut headers = Vec::new();
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).is_err() || h.trim().is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.push((k.trim().to_ascii_lowercase(), v.trim().to_owned()));
        }
    }
    let len: usize = headers
        .iter()
        .find(|(k, _)| k == "content-length")
        .map_or(0, |(_, v)| v.parse().unwrap_or(0));
    let mut body = vec![0; len];
    let _ = r.read_exact(&mut body);
    let (m, cv) = &*state;
    {
        let st = m.lock().unwrap();
        if st.offline {
            return; // drop the connection: the agent sees a transport error
        }
    }
    // Every device call must be signed by the device key over method, path, body and time.
    let sig = headers
        .iter()
        .find(|(k, _)| k == "x-ok-sig")
        .map(|(_, v)| v.clone());
    let valid = sig.as_deref().and_then(|h| {
        let (t, s) = h.split_once(",s=")?;
        let t: i64 = t.strip_prefix("t=")?.parse().ok()?;
        if (t - chrono::Utc::now().timestamp()).abs() > 300 {
            return None;
        }
        let base = signature_base(&method, &path, &body_sha256(Some(&body)), t);
        let sig = ed25519_dalek::Signature::from_slice(&STANDARD.decode(s).ok()?).ok()?;
        device_key.verify(base.as_bytes(), &sig).ok()
    });
    if valid.is_none() {
        m.lock().unwrap().unsigned += 1;
        return reply(
            &mut s,
            401,
            Some(json!({"error": {"code": "unauthenticated"}})),
        );
    }
    if m.lock().unwrap().revoked {
        return reply(
            &mut s,
            401,
            Some(json!({"error": {"code": "device_revoked"}})),
        );
    }
    if path.starts_with("/v1/device/family-rules") {
        let mut st = m.lock().unwrap();
        st.fetches += 1;
        let doc = document(st.revision);
        drop(st);
        reply(&mut s, 200, Some(doc));
    } else if let Some(q) = path.strip_prefix("/v1/device/sync?revision=") {
        let from: i64 = q.split('&').next().unwrap_or("0").parse().unwrap_or(0);
        let st = m.lock().unwrap();
        let (st, _) = cv
            .wait_timeout_while(st, Duration::from_secs(3), |st| {
                st.revision <= from && !st.revoked && !st.offline
            })
            .unwrap();
        let (rev, revoked) = (st.revision, st.revoked);
        drop(st);
        if revoked {
            reply(
                &mut s,
                401,
                Some(json!({"error": {"code": "device_revoked"}})),
            )
        } else if rev > from {
            reply(
                &mut s,
                200,
                Some(json!({"policy_revision": rev, "inbox": false})),
            )
        } else {
            reply(&mut s, 304, None)
        }
    } else if path == "/v1/device/heartbeat" {
        let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
        let mut st = m.lock().unwrap();
        st.heartbeats.push(v);
        let rev = st.revision;
        drop(st);
        reply(
            &mut s,
            200,
            Some(
                json!({"server_time": chrono::Utc::now().to_rfc3339(), "policy_revision": rev, "credential_status": "active"}),
            ),
        );
    } else {
        reply(&mut s, 404, Some(json!({"error": {"code": "not_found"}})));
    }
}

fn start_stub(device_key: VerifyingKey) -> Stub {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let state = Arc::new((
        Mutex::new(State {
            revision: 41,
            ..State::default()
        }),
        Condvar::new(),
    ));
    let st = state.clone();
    std::thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            let st = st.clone();
            std::thread::spawn(move || handle(conn, st, device_key));
        }
    });
    Stub { url, state }
}

/// A connected family device in a fresh data directory: identity with the pinned key set, the
/// credential and the device key in the (0600) credential store.
fn device(
    dir: &std::path::Path,
    server: &str,
) -> (Paths, FileCredentialStore, DeviceIdentity, VerifyingKey) {
    let paths = Paths::new(dir.join("data"));
    paths.ensure().unwrap();
    let creds = FileCredentialStore::new(paths.secrets());
    let key = DeviceKey::generate();
    creds.set(secret_names::DEVICE_KEY, &key.seed()).unwrap();
    creds.set(secret_names::DEVICE_CREDENTIAL, b"cred").unwrap();
    let vk = VerifyingKey::from_bytes(
        &STANDARD
            .decode(key.public_key_b64())
            .unwrap()
            .try_into()
            .unwrap(),
    )
    .unwrap();
    let pk = STANDARD.encode(server_key().verifying_key().to_bytes());
    let identity = DeviceIdentity {
        server_url: server.into(),
        device_id: DEVICE.into(),
        user_id: "child".into(),
        organization_id: "family".into(),
        policy_signing_key: PinnedKey {
            key_id: "k1".into(),
            public_key_b64: pk.clone(),
        },
        revoked: false,
        dashboard_url: None,
        signing_keys: Some(KeySet {
            keys: vec![PinnedSigningKey {
                key_id: "k1".into(),
                public_key: pk,
                status: KeyStatus::Current,
                retired_at: None,
            }],
        }),
    };
    config::save_identity(&paths.identity(), &identity).unwrap();
    (paths, creds, identity, vk)
}

fn status(paths: &Paths) -> Value {
    family::load_status(paths).unwrap_or(Value::Null)
}

fn wait_for(what: &str, limit: Duration, mut f: impl FnMut() -> bool) -> Duration {
    let start = Instant::now();
    while !f() {
        assert!(start.elapsed() < limit, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
    start.elapsed()
}

#[test]
fn ac1_a_rule_change_applies_within_5_s_and_offline_keeps_the_cached_rules() {
    let dir = tempfile::tempdir().unwrap();
    // The server needs the device key to check signatures; make the device first.
    let (paths, creds, identity, vk) = device(dir.path(), "http://placeholder");
    let stub = start_stub(vk);
    let identity = DeviceIdentity {
        server_url: stub.url.clone(),
        ..identity
    };
    config::save_identity(&paths.identity(), &identity).unwrap();

    let stop = Arc::new(AtomicBool::new(false));
    let runner = {
        let (paths, stop) = (paths.clone(), stop.clone());
        let creds: Arc<dyn CredentialStore> = Arc::new(creds);
        std::thread::spawn(move || {
            let mut agent = family::open(&paths, creds.as_ref(), &identity, "cred".into()).unwrap();
            family::run(&mut agent, &paths, &stop, &FamilyRun::default())
        })
    };
    wait_for("revision 41", Duration::from_secs(10), || {
        status(&paths)["applied_policy_revision"] == 41
    });
    assert!(
        paths.rules_cache().exists(),
        "the verified envelope is cached"
    );
    assert!(
        paths.removal_guard().exists(),
        "the removal guard state is written"
    );
    assert_eq!(status(&paths)["protection"], "on");
    wait_for("a heartbeat", Duration::from_secs(5), || {
        stub.get(|s| !s.heartbeats.is_empty())
    });
    let hb = stub.get(|s| s.heartbeats[0].clone());
    assert_eq!(hb["schema"], "heartbeat.v1");
    assert_eq!(hb["applied_policy_revision"], 41);

    // The parent saves: the held long-poll wakes, the agent fetches and applies.
    std::thread::sleep(Duration::from_millis(300)); // let the long-poll be held
    stub.set(|s| s.revision = 42);
    let took = wait_for("revision 42", Duration::from_secs(5), || {
        status(&paths)["applied_policy_revision"] == 42
    });
    assert!(took < Duration::from_secs(5), "{took:?}");

    // The server goes away: the cached rules keep applying (not stale: not_after is 8 days away).
    stub.set(|s| s.offline = true);
    wait_for("offline", Duration::from_secs(10), || {
        status(&paths)["online"] == false
    });
    let st = status(&paths);
    assert_eq!(st["applied_policy_revision"], 42);
    assert_eq!(st["stale"], false);
    assert_eq!(st["connected"], true);

    stop.store(true, Ordering::Relaxed);
    assert_eq!(runner.join().unwrap(), FamilyExit::Stopped);
    assert_eq!(stub.get(|s| s.unsigned), 0, "every call was signed");

    // A restart with the server still away: the cached document is restored and enforced.
    let creds = FileCredentialStore::new(paths.secrets());
    let identity = config::load_identity(&paths.identity()).unwrap().unwrap();
    let agent = family::open(&paths, &creds, &identity, "cred".into()).unwrap();
    assert_eq!(agent.applied_revision(), 42);
    assert_eq!(agent.rules_in_force().unwrap().daily_budget.sat, Some(142));
}

#[test]
fn ac3_device_revoked_stops_the_loop_with_the_message() {
    let dir = tempfile::tempdir().unwrap();
    let (paths, creds, identity, vk) = device(dir.path(), "http://placeholder");
    let stub = start_stub(vk);
    let identity = DeviceIdentity {
        server_url: stub.url.clone(),
        ..identity
    };
    let stop = AtomicBool::new(false);
    let mut agent = family::open(&paths, &creds, &identity, "cred".into()).unwrap();
    let done = Arc::new(AtomicBool::new(false));
    {
        let (paths, done) = (paths.clone(), done.clone());
        let stub_state = stub.state.clone();
        std::thread::spawn(move || {
            while family::load_status(&paths).is_none_or(|s| s["applied_policy_revision"] != 41) {
                if done.load(Ordering::Relaxed) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            let (m, cv) = &*stub_state;
            m.lock().unwrap().revoked = true;
            cv.notify_all();
        });
    }
    let start = Instant::now();
    let exit = family::run(
        &mut agent,
        &paths,
        &stop,
        &FamilyRun {
            duration: Some(Duration::from_secs(20)),
            ..FamilyRun::default()
        },
    );
    done.store(true, Ordering::Relaxed);
    assert_eq!(exit, FamilyExit::Disconnected);
    assert!(start.elapsed() < Duration::from_secs(15));
    let st = status(&paths);
    assert_eq!(st["connected"], false);
    assert_eq!(
        st["message"],
        "Openkin is no longer connected on this computer."
    );
    // The rules and protection are kept (a bare 401 releases nothing).
    assert_eq!(st["applied_policy_revision"], 41);
    assert_eq!(st["protection"], "on");
    assert!(agent.rules_in_force().is_some());
}
