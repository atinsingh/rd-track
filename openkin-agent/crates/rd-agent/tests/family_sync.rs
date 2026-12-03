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
const REQUEST: &str = "11111111-2222-4333-8444-555555555555";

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
    /// OK-125: the signed bonus for the child's today.
    bonus: u32,
    /// What `GET /v1/device/requests` lists, and its ETag.
    requests: Vec<Value>,
    etag: String,
    /// The bodies of `POST /v1/device/requests`.
    posts: Vec<Value>,
    /// The `If-None-Match` of each `GET /v1/device/requests`.
    if_none_match: Vec<Option<String>>,
    /// Wake the held long-poll with `{inbox: true}`.
    inbox: bool,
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

/// The child's today in Toronto (the signed bonus's `local_date`).
fn today() -> String {
    chrono::Utc::now()
        .with_timezone(&chrono_tz::America::Toronto)
        .format("%Y-%m-%d")
        .to_string()
}

fn document(revision: i64, bonus: u32) -> Value {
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
        "facts": {"budget": {}}, "bonus": {"local_date": today(), "minutes": bonus},
        "removal_protection": "on", "removal_secret_version": 1
    });
    let bytes = serde_json::to_vec(&payload).unwrap();
    json!({"payload_b64": STANDARD.encode(&bytes),
           "signature_b64": STANDARD.encode(server_key().sign(&bytes).to_bytes()), "key_id": "k1"})
}

fn reply(s: &mut TcpStream, status: u16, body: Option<Value>) {
    reply_with(s, status, body, &[]);
}

fn reply_with(s: &mut TcpStream, status: u16, body: Option<Value>, headers: &[(&str, &str)]) {
    let body = body
        .map(|b| serde_json::to_vec(&b).unwrap())
        .unwrap_or_default();
    // Every answer carries the server's clock as an HTTP `Date`, as Node's does (D1).
    let date = chrono::Utc::now()
        .format("%a, %d %b %Y %H:%M:%S GMT")
        .to_string();
    let extra: String = headers
        .iter()
        .chain([("date", date.as_str())].iter())
        .map(|(k, v)| format!("{k}: {v}\r\n"))
        .collect();
    let reason = match status {
        200 => "OK",
        201 => "Created",
        304 => "Not Modified",
        401 => "Unauthorized",
        _ => "Error",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\ncontent-type: application/json\r\ncontent-length: {}\r\n{extra}connection: close\r\n\r\n",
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
        // D1: a signature refusal carries the server's clock.
        return reply(
            &mut s,
            401,
            Some(
                json!({"error": {"code": "unauthenticated"}, "server_time": chrono::Utc::now().to_rfc3339()}),
            ),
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
        let doc = document(st.revision, st.bonus);
        drop(st);
        reply(&mut s, 200, Some(doc));
    } else if let Some(q) = path.strip_prefix("/v1/device/sync?revision=") {
        let from: i64 = q.split('&').next().unwrap_or("0").parse().unwrap_or(0);
        let st = m.lock().unwrap();
        let (st, _) = cv
            .wait_timeout_while(st, Duration::from_secs(3), |st| {
                st.revision <= from && !st.revoked && !st.offline && !st.inbox
            })
            .unwrap();
        let (rev, revoked) = (st.revision, st.revoked);
        let mut st = st;
        let inbox = std::mem::take(&mut st.inbox);
        drop(st);
        if revoked {
            reply(
                &mut s,
                401,
                Some(json!({"error": {"code": "device_revoked"}})),
            )
        } else if rev > from || inbox {
            reply(
                &mut s,
                200,
                Some(json!({"policy_revision": rev, "inbox": inbox})),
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
    } else if path == "/v1/device/requests" && method == "POST" {
        let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
        m.lock().unwrap().posts.push(v);
        let now = chrono::Utc::now();
        reply(
            &mut s,
            201,
            Some(
                json!({"id": REQUEST, "kind": "more_time", "status": "open", "minutes": 15,
                "created_at": now.to_rfc3339(), "expires_at": (now + chrono::TimeDelta::hours(1)).to_rfc3339()}),
            ),
        );
    } else if path == "/v1/device/requests" {
        let inm = headers
            .iter()
            .find(|(k, _)| k == "if-none-match")
            .map(|(_, v)| v.clone());
        let mut st = m.lock().unwrap();
        st.if_none_match.push(inm.clone());
        let (items, etag) = (st.requests.clone(), st.etag.clone());
        drop(st);
        if inm.as_deref() == Some(etag.as_str()) {
            reply_with(&mut s, 304, None, &[("etag", &etag)]);
        } else {
            reply_with(
                &mut s,
                200,
                Some(json!({"items": items})),
                &[("etag", &etag)],
            );
        }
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
    // CCb-1: the policy is on and enforced; no platform guard holds it on this build.
    assert_eq!(status(&paths)["protection"], "unsupported");
    assert_eq!(status(&paths)["protection_policy"], "on");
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
    // OK-208: the browser host, a process of its own, reads the same verified rules.
    use rd_agent_core::browser::WebState;
    let WebState::Set(set) = rd_agent::browser_host::web_block(&paths) else {
        panic!("the held rules give a block set");
    };
    assert!(set.block.is_empty() && set.deny.is_empty() && set.allow.is_empty());
    // Rules changed on disk by hand don't verify: the host says nothing (the extension keeps
    // its rules) rather than offering them or clearing.
    let mut forged: Value =
        serde_json::from_slice(&std::fs::read(paths.rules_cache()).unwrap()).unwrap();
    forged["signature_b64"] = json!(STANDARD.encode([0u8; 64]));
    std::fs::write(paths.rules_cache(), serde_json::to_vec(&forged).unwrap()).unwrap();
    assert_eq!(rd_agent::browser_host::web_block(&paths), WebState::Unknown);
    std::fs::remove_file(paths.rules_cache()).unwrap();
    assert_eq!(rd_agent::browser_host::web_block(&paths), WebState::Unknown);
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
        "Clearkin is no longer connected on this computer."
    );
    // The rules and protection are kept (a bare 401 releases nothing).
    assert_eq!(st["applied_policy_revision"], 41);
    assert_eq!(st["protection_policy"], "on");
    assert_eq!(st["protection"], "unsupported");
    assert!(agent.rules_in_force().is_some());
}

/// This computer's clock, `behind` the real one (and the stub's).
struct BehindClock {
    real: rd_agent_core::clock::SystemClock,
    behind: chrono::TimeDelta,
}

impl rd_agent_core::clock::Clock for BehindClock {
    fn wall(&self) -> chrono::DateTime<chrono::Utc> {
        self.real.wall() - self.behind
    }
    fn monotonic(&self) -> Duration {
        self.real.monotonic()
    }
}

/// D1 (CR2b-1) over real HTTP: a family device whose clock is 2 hours off starts cold (nothing
/// learned yet). Its first signed call is refused with `server_time` (and a `Date`), it signs
/// again once and goes on; the offset is kept on disk, so a restart is never refused.
#[test]
fn d1_a_cold_start_2_hours_off_is_refused_once_then_signs_right_and_remembers_it() {
    let dir = tempfile::tempdir().unwrap();
    let (paths, creds, identity, vk) = device(dir.path(), "http://placeholder");
    let stub = start_stub(vk);
    let identity = DeviceIdentity {
        server_url: stub.url.clone(),
        ..identity
    };
    let open = |paths: &Paths| {
        family::open_with(
            paths,
            &FileCredentialStore::new(paths.secrets()),
            &identity,
            "cred".into(),
            Arc::new(rd_agent::http::UreqTransport::new()),
            Arc::new(BehindClock {
                real: rd_agent_core::clock::SystemClock::new(),
                behind: chrono::TimeDelta::hours(2),
            }),
            Default::default(),
        )
        .unwrap()
    };
    drop(creds);
    let run = |paths: &Paths, secs: u64| {
        let mut agent = open(paths);
        let stop = AtomicBool::new(false);
        family::run(
            &mut agent,
            paths,
            &stop,
            &FamilyRun {
                duration: Some(Duration::from_secs(secs)),
                ..FamilyRun::default()
            },
        )
    };
    assert_eq!(run(&paths, 2), FamilyExit::Stopped);
    let st = status(&paths);
    assert_eq!(st["applied_policy_revision"], 41);
    assert_eq!(st["last_heartbeat_ok"], true);
    assert_eq!(st["connected"], true);
    assert_eq!(
        stub.get(|s| s.unsigned),
        1,
        "refused once, then signed right"
    );
    assert!(stub.get(|s| !s.heartbeats.is_empty()));
    assert!(paths.server_clock().exists(), "the offset is kept");

    // A restart on the same clock: never refused.
    assert_eq!(run(&paths, 1), FamilyExit::Stopped);
    assert_eq!(stub.get(|s| s.unsigned), 1);
    assert_eq!(status(&paths)["last_heartbeat_ok"], true);
}

/// OK-125 over real HTTP: `rd-agent ask` (another process's call) posts `device-request.v1`;
/// the parent's answer wakes the held long-poll; the loop reads the list with the ETag and the
/// signed bonus grows the day's budget; offline, the request waits on disk and goes on reconnect.
#[test]
fn ok125_ask_then_the_answer_and_the_signed_bonus_arrive_after_the_wake() {
    use rd_agent_core::family_requests::{more_time, AskOutcome};
    let dir = tempfile::tempdir().unwrap();
    let (paths, creds, identity, vk) = device(dir.path(), "http://placeholder");
    let stub = start_stub(vk);
    let identity = DeviceIdentity {
        server_url: stub.url.clone(),
        ..identity
    };
    config::save_identity(&paths.identity(), &identity).unwrap();
    stub.set(|s| s.etag = "\"e1\"".into());

    let stop = Arc::new(AtomicBool::new(false));
    let creds: Arc<dyn CredentialStore> = Arc::new(creds);
    let runner = {
        let (paths, stop, creds, identity) =
            (paths.clone(), stop.clone(), creds.clone(), identity.clone());
        std::thread::spawn(move || {
            let mut agent = family::open(&paths, creds.as_ref(), &identity, "cred".into()).unwrap();
            family::run(&mut agent, &paths, &stop, &FamilyRun::default())
        })
    };
    wait_for("revision 41", Duration::from_secs(10), || {
        status(&paths)["applied_policy_revision"] == 41
    });
    let budget0 = status(&paths)["budget"]["effective_budget"].clone();
    assert_eq!(status(&paths)["budget"]["bonus_minutes"], 0);

    // Maya asks (a one-off `rd-agent ask`, beside the running loop).
    let (out, lang) = family::ask(
        &paths,
        creds.as_ref(),
        &identity,
        "cred".into(),
        &more_time(15, Some("Finishing my build")),
    )
    .unwrap();
    assert!(matches!(out, AskOutcome::Sent(_)), "{out:?}");
    assert_eq!(out.message(lang), "Asked. Your parent will see it now.");
    let mut posted = stub.get(|s| s.posts.clone());
    assert_eq!(posted.len(), 1);
    // D2: an id per request; D3: the child's date, from the running loop's status.
    let id = posted[0]
        .as_object_mut()
        .unwrap()
        .remove("client_request_id")
        .unwrap();
    assert!(uuid::Uuid::parse_str(id.as_str().unwrap()).is_ok());
    assert_eq!(
        posted[0],
        json!({"schema": "device-request.v1", "minor": 1, "kind": "more_time", "minutes": 15,
               "note": "Finishing my build", "local_date": today()})
    );

    // Ana says yes: the answer bumps the revision with the bonus and wakes the child's inbox.
    std::thread::sleep(Duration::from_millis(300));
    let item = json!({"id": REQUEST, "child_id": "00000000-0000-4000-8000-0000000000bb",
        "kind": "more_time", "minutes": 15, "status": "approved", "note": "Finishing my build",
        "created_at": chrono::Utc::now().to_rfc3339(), "expires_at": (chrono::Utc::now() + chrono::TimeDelta::hours(1)).to_rfc3339(),
        "answer": {"decision": "approve", "minutes": 15}, "answered_by_name": "Ana",
        "answered_at": chrono::Utc::now().to_rfc3339()});
    stub.set(|s| {
        s.requests = vec![item];
        s.etag = "\"e2\"".into();
        s.bonus = 15;
        s.revision = 42;
        s.inbox = true;
    });
    let took = wait_for("the answer and the bonus", Duration::from_secs(5), || {
        let st = status(&paths);
        st["requests"]["latest"]["status"] == "approved" && st["budget"]["bonus_minutes"] == 15
    });
    assert!(took < Duration::from_secs(5));
    let st = status(&paths);
    assert_eq!(st["requests"]["message"], "Your parent said yes: +15 min");
    assert_eq!(st["requests"]["latest"]["detail"], "+15 min from Ana");
    // The bonus is added to the day's budget in force. The stub's Saturday budget follows the
    // revision (100 + revision) and the answer bumps the revision, so compare with the budget of
    // the rules now in force, not with the one before the answer (failed only on Saturdays).
    if budget0.as_u64().is_some() {
        let base = st["budget"]["daily_minutes"]
            .as_u64()
            .expect("a limited day");
        assert_eq!(st["budget"]["effective_budget"], base + 15);
    }
    // The reads sent the ETag back once they had one.
    let inm = stub.get(|s| s.if_none_match.clone());
    assert_eq!(inm[0], None);
    assert!(
        inm.iter().any(|v| v.as_deref() == Some("\"e1\"")),
        "{inm:?}"
    );

    // Offline: the next ask waits on disk and goes when the server is back.
    stub.set(|s| s.offline = true);
    let (out, _) = family::ask(
        &paths,
        creds.as_ref(),
        &identity,
        "cred".into(),
        &more_time(30, None),
    )
    .unwrap();
    assert_eq!(out, AskOutcome::Queued);
    wait_for(
        "the queued request in the status",
        Duration::from_secs(5),
        || status(&paths)["requests"]["pending"] == 1,
    );
    stub.set(|s| s.offline = false);
    wait_for("the queued request sent", Duration::from_secs(60), || {
        stub.get(|s| s.posts.len()) == 2
    });
    assert_eq!(stub.get(|s| s.posts[1]["minutes"].clone()), 30);
    wait_for("the queue empty", Duration::from_secs(5), || {
        status(&paths)["requests"]["pending"] == 0
    });

    stop.store(true, Ordering::Relaxed);
    assert_eq!(runner.join().unwrap(), FamilyExit::Stopped);
    assert_eq!(stub.get(|s| s.unsigned), 0, "every call was signed");
}

/// Signs `payload` as the server.
fn envelope(payload: &Value) -> Value {
    let bytes = serde_json::to_vec(payload).unwrap();
    json!({"payload_b64": STANDARD.encode(&bytes),
           "signature_b64": STANDARD.encode(server_key().sign(&bytes).to_bytes()), "key_id": "k1"})
}

#[test]
fn ok208_the_browser_host_clears_only_on_a_verified_end_and_keeps_through_a_pause() {
    use rd_agent_core::browser::WebState;
    use rd_agent_core::family_rules::{FamilyRulesStore, FileFloor, SignedEnvelope};
    use rd_agent_core::removal::{TrustedClock, TrustedTime};
    let dir = tempfile::tempdir().unwrap();
    let (paths, _creds, identity, _vk) = device(dir.path(), "http://unused");
    let now = chrono::Utc::now();
    let ts =
        |t: chrono::DateTime<chrono::Utc>| t.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let mut store = FamilyRulesStore::new(
        identity.signing_keys.clone().unwrap(),
        identity.device_id.clone(),
        Box::new(FileFloor::new(paths.rules_floor())),
    );
    // As the service does: apply (writes the floor), then cache the same envelope.
    let mut hold = |env: Value| {
        let env: SignedEnvelope = serde_json::from_value(env).unwrap();
        let tn = TrustedClock::restore(TrustedTime { high: now }, Duration::ZERO)
            .trusted_now(Duration::ZERO);
        store.apply(&env, tn).unwrap();
        std::fs::write(paths.rules_cache(), serde_json::to_vec(&env).unwrap()).unwrap();
    };
    let lifecycle = |revision: i64, state: &str| {
        envelope(&json!({
            "type": "family-rules", "schema": "family-rules.v1", "minor": 0, "device_id": DEVICE,
            "revision": revision, "issued_at": ts(now), "server_time": ts(now),
            "not_after": ts(now + chrono::TimeDelta::days(8)),
            "lifecycle": {"state": state, "reason": "child_removed"},
            "removal_protection": "off", "protection_until": "2032-05-01"
        }))
    };
    hold(document(41, 0));
    assert!(matches!(
        rd_agent::browser_host::web_block(&paths),
        WebState::Set(_)
    ));
    // Paused: the earlier rules stay in force on the device, so the extension keeps its own.
    hold(lifecycle(42, "paused"));
    assert_eq!(rd_agent::browser_host::web_block(&paths), WebState::Unknown);
    // Ended, verified: the one case where the extension clears its rules.
    hold(lifecycle(43, "ended"));
    assert_eq!(rd_agent::browser_host::web_block(&paths), WebState::Nothing);
}
