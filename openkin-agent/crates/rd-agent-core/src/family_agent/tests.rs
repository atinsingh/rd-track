//! OK-115b: the family sync loop against a scripted server (signed documents, long-poll,
//! heartbeat), on a fake clock. The stub-server integration test over real HTTP is in
//! `crates/rd-agent/tests/family_sync.rs`.

use super::*;
use crate::clock::FakeClock;
use crate::device_key::{DeviceKey, DeviceSigner};
use crate::family_rules::{KeySet, KeyStatus, MemoryFloor, PinnedSigningKey};
use crate::platform::HttpResponse;
use crate::removal::ProtectionState;
use crate::removal_guard::{GuardState, GuardStateStore, RemovalGuard};
use crate::testing::FakeTransport;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::TimeZone;
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

const DEVICE: &str = "6f1c2c1e-0000-4000-8000-000000000001";

fn server_key() -> SigningKey {
    SigningKey::from_bytes(&[7; 32])
}

fn key_set() -> KeySet {
    KeySet {
        keys: vec![
            PinnedSigningKey {
                key_id: "k1".into(),
                public_key: STANDARD.encode(server_key().verifying_key().to_bytes()),
                status: KeyStatus::Current,
                retired_at: None,
            },
            PinnedSigningKey {
                key_id: "k2".into(),
                public_key: STANDARD
                    .encode(SigningKey::from_bytes(&[8; 32]).verifying_key().to_bytes()),
                status: KeyStatus::Next,
                retired_at: None,
            },
        ],
    }
}

/// 2026-11-02 12:00 UTC (07:00 in Toronto).
fn t0() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 11, 2, 12, 0, 0).unwrap()
}

fn payload_for(revision: i64, issued: DateTime<Utc>, protection: &str, tier: &str) -> Value {
    json!({
        "type": "family-rules", "schema": "family-rules.v1", "minor": 0,
        "accepts": {"usage.v1": 0},
        "organization_id": "00000000-0000-4000-8000-0000000000aa",
        "child_id": "00000000-0000-4000-8000-0000000000bb",
        "device_id": DEVICE,
        "revision": revision,
        "issued_at": crate::ts::format(&issued),
        "not_after": crate::ts::format(&(issued + chrono::TimeDelta::days(8))),
        "server_time": crate::ts::format(&issued),
        "lifecycle": {"state": "active"},
        "rules": {
            "daily_budget": {"mon": 60, "tue": 60, "wed": 60, "thu": 60, "fri": 90, "sat": 180 + revision, "sun": 120},
            "routines": [], "blocked_apps": [], "always_allowed_apps": [], "app_limits": [],
            "web": {"block_adult": true, "safe_search": true, "blocked_domains": [], "allowed_domains": []},
            "pause_until": null, "allow_requests": true
        },
        "protected_domains": ["kidshelpphone.ca"], "protected_apps": [],
        "category_map_version": 1, "signed_lists": {},
        "resolver": {"endpoint_id": "family-default"},
        "child": {"tier": tier, "language": "fr-CA", "timezone": "America/Toronto", "adults": [{"name": "Ana"}]},
        "facts": {"budget": {}},
        "bonus": {"local_date": "2026-11-02", "minutes": 0},
        "removal_protection": protection,
        "removal_secret_version": 1
    })
}

fn sign(p: &Value) -> Value {
    let bytes = serde_json::to_vec(p).unwrap();
    json!({
        "payload_b64": STANDARD.encode(&bytes),
        "signature_b64": STANDARD.encode(server_key().sign(&bytes).to_bytes()),
        "key_id": "k1",
    })
}

/// What the scripted server does; tests change it as they go.
struct Server {
    clock: FakeClock,
    revision: i64,
    protection: &'static str,
    /// `None`: answer the long-poll with 304; `Some(code)`: that error.
    sync_error: Option<(u16, &'static str)>,
    sync_revision: Option<i64>,
    heartbeat: Option<(u16, Value)>,
    /// Refuse every heartbeat with 400 `validation_failed` (D4).
    refuse_heartbeats: bool,
    offline: bool,
    revoked: bool,
    fetches: Vec<DateTime<Utc>>,
    /// The signed `child.tier`.
    tier: &'static str,
    /// The next answers of `POST /v1/device/usage` (then 200).
    usage_answers: Vec<(u16, Value)>,
    /// The signed bonus for 2026-11-02 (OK-125).
    bonus: u32,
    /// The signed `allow_requests`.
    allow_requests: bool,
    /// What `GET /v1/device/requests` lists (OK-160).
    requests: Vec<Value>,
    /// The next long-poll answers `{inbox: true}` (an answer, OK-123).
    sync_inbox: bool,
    /// The server's clock minus this computer's wall clock (D1).
    server_ahead: chrono::TimeDelta,
    /// Refuse a signature dated more than 300 s off the server's clock with 401 and
    /// `server_time` (D1); how many were refused.
    check_sig_time: bool,
    refused: usize,
    /// Every answer carries an HTTP `Date` (as Node's does).
    date_header: bool,
    /// The bodies of `POST /v1/device/requests`.
    request_posts: Vec<Value>,
    /// OK-1001: the `social` list served (version, domains); its version is in the rules only
    /// when `social_in_rules`, and in every heartbeat answer.
    social: Option<(i64, Vec<&'static str>)>,
    social_in_rules: bool,
    /// The version the rules name instead of the served one (a server rolled back one import).
    social_rules_version: Option<i64>,
    /// The `GET /v1/device/lists/social` asked (`?version=` as sent).
    list_fetches: Vec<String>,
    /// `GET /v1/device/transparency` answers 500 (OK-203).
    transparency_fails: bool,
}

/// A `signed-list.v1` envelope signed with the server key.
fn signed_list(name: &str, version: i64, domains: &[&str]) -> Value {
    use sha2::{Digest, Sha256};
    let digest: String = Sha256::digest(domains.join("\n").as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    sign(&json!({
        "type": "signed-list", "schema": "signed-list.v1", "list": name, "version": version,
        "issued_at": "2026-11-01T12:00:00.000Z", "sha256": digest,
        "source": {"name": "UT1 (Université Toulouse Capitole) and Clearkin", "license": "CC BY-SA 4.0", "url": "https://dsi.ut-capitole.fr/blacklists/"},
        "domains": domains,
    }))
}

/// The `t=` of a request's `x-ok-sig`.
fn sig_t(req: &crate::platform::HttpRequest) -> Option<i64> {
    let h = req
        .headers
        .iter()
        .find(|(k, _)| k == "x-ok-sig")
        .map(|(_, v)| v.clone())?;
    h.split_once(",s=")?.0.strip_prefix("t=")?.parse().ok()
}

fn respond(
    status: u16,
    body: Value,
) -> Option<Result<HttpResponse, crate::platform::TransportError>> {
    Some(Ok(HttpResponse {
        headers: Vec::new(),
        status,
        body: serde_json::to_vec(&body).unwrap(),
    }))
}

fn serve(t: &FakeTransport, s: Arc<Mutex<Server>>) {
    t.set_handler(move |req| {
        let mut s = s.lock().unwrap();
        let now = s.clock.wall() + s.server_ahead;
        let mut r = answer(&mut s, req, now);
        if s.date_header {
            if let Some(Ok(resp)) = r.as_mut() {
                resp.headers.push((
                    "date".into(),
                    now.format("%a, %d %b %Y %H:%M:%S GMT").to_string(),
                ));
            }
        }
        r
    });
}

fn answer(
    s: &mut Server,
    req: &crate::platform::HttpRequest,
    now: DateTime<Utc>,
) -> Option<Result<HttpResponse, crate::platform::TransportError>> {
    {
        if s.offline {
            return Some(Err(crate::platform::TransportError(
                "connection refused".into(),
            )));
        }
        if s.check_sig_time && sig_t(req).is_none_or(|t| (t - now.timestamp()).abs() > 300) {
            s.refused += 1;
            return respond(
                401,
                json!({"error": {"code": "unauthenticated", "message": "Request signature missing or invalid"},
                       "server_time": crate::ts::format(&now)}),
            );
        }
        if s.revoked {
            return respond(401, json!({"error": {"code": "device_revoked"}}));
        }
        if req.url.contains("/v1/device/family-rules") {
            s.fetches.push(now);
            let mut p = payload_for(s.revision, now, s.protection, s.tier);
            p["bonus"]["minutes"] = json!(s.bonus);
            p["rules"]["allow_requests"] = json!(s.allow_requests);
            if let Some((v, _)) = &s.social {
                p["rules"]["web"]["block_social"] = json!(true);
                if s.social_in_rules {
                    p["signed_lists"] = json!({"social": s.social_rules_version.unwrap_or(*v)});
                }
            }
            return respond(200, sign(&p));
        }
        if req.url.contains("/v1/device/lists/social") {
            let asked = req
                .url
                .split_once('?')
                .map_or(String::new(), |(_, q)| q.to_owned());
            s.list_fetches.push(asked.clone());
            return match &s.social {
                Some((v, _)) if asked == format!("version={v}") => Some(Ok(HttpResponse {
                    headers: Vec::new(),
                    status: 304,
                    body: vec![],
                })),
                Some((v, d)) => respond(200, signed_list("social", *v, d)),
                None => respond(404, json!({"error": {"code": "not_found"}})),
            };
        }
        if req.url.contains("/v1/device/sync") {
            if let Some((status, code)) = s.sync_error {
                return respond(status, json!({"error": {"code": code}}));
            }
            if std::mem::take(&mut s.sync_inbox) {
                return respond(200, json!({"policy_revision": s.revision, "inbox": true}));
            }
            return match s.sync_revision.take() {
                Some(r) => respond(200, json!({"policy_revision": r, "inbox": false})),
                None => Some(Ok(HttpResponse {
                    headers: Vec::new(),
                    status: 304,
                    body: vec![],
                })),
            };
        }
        if req.url.contains("/v1/device/heartbeat") {
            if s.refuse_heartbeats {
                return respond(400, json!({"error": {"code": "validation_failed"}}));
            }
            if let Some((status, b)) = s.heartbeat.clone() {
                return respond(status, b);
            }
            return respond(
                200,
                json!({"server_time": crate::ts::format(&now), "policy_revision": s.revision, "credential_status": "active",
                       "signed_lists": s.social.as_ref().map_or(json!({}), |(v, _)| json!({"social": v}))}),
            );
        }
        if req.url.contains("/v1/device/usage") {
            if !s.usage_answers.is_empty() {
                let (status, b) = s.usage_answers.remove(0);
                return respond(status, b);
            }
            let body: Value = serde_json::from_slice(req.body.as_deref().unwrap_or(b"{}")).unwrap();
            let days = body["days"].as_array().map_or(0, Vec::len);
            return respond(
                200,
                json!({"accepted_days": days, "rejected_days": [], "rejected_items": [], "stored": {}, "server_time": crate::ts::format(&now)}),
            );
        }
        if req.url.ends_with("/v1/device/requests") {
            if req.method == crate::platform::Method::Post {
                let body: Value =
                    serde_json::from_slice(req.body.as_deref().unwrap_or(b"{}")).unwrap();
                s.request_posts.push(body);
                return respond(
                    201,
                    json!({"id": "11111111-2222-4333-8444-555555555555", "kind": "more_time",
                           "status": "open", "minutes": 15, "created_at": crate::ts::format(&now),
                           "expires_at": crate::ts::format(&(now + chrono::TimeDelta::hours(5)))}),
                );
            }
            return respond(200, json!({"items": s.requests}));
        }
        if req.url.ends_with("/v1/device/transparency") {
            if s.transparency_fails {
                return respond(500, json!({"error": {"code": "internal"}}));
            }
            let cases: Value =
                serde_json::from_str(include_str!("../../tests/fixtures/transparency.v1.json"))
                    .unwrap();
            return respond(200, cases["valid"][0]["body"].clone());
        }
        respond(404, json!({"error": {"code": "not_found"}}))
    }
}

/// A guard state store the test can look into after the guard took it.
#[derive(Clone, Default)]
struct SharedGuardState(Arc<Mutex<(Option<GuardState>, usize)>>);

impl GuardStateStore for SharedGuardState {
    fn load(&self) -> Result<Option<GuardState>, String> {
        Ok(self.0.lock().unwrap().0.clone())
    }
    fn store(&mut self, state: &GuardState) -> Result<(), String> {
        let mut g = self.0.lock().unwrap();
        g.0 = Some(state.clone());
        g.1 += 1;
        Ok(())
    }
}

struct H {
    agent: FamilyAgent,
    clock: FakeClock,
    t: Arc<FakeTransport>,
    server: Arc<Mutex<Server>>,
    cache: MemoryEnvelopeCache,
    floor: Arc<Mutex<MemoryFloor>>,
    guard_state: SharedGuardState,
    /// The signature clock, kept across restarts (it is persisted, D1).
    server_clock: Arc<crate::device_key::ServerClock>,
    /// Whether the platform guard holds (CCb-1); `false`, as on every desktop build today.
    platform: TestPlatformGuard,
}

/// A platform guard the test switches on (CCb-1: OK-220's service, in a test).
#[derive(Clone, Default)]
struct TestPlatformGuard(Arc<std::sync::atomic::AtomicBool>);

impl crate::removal_guard::PlatformGuard for TestPlatformGuard {
    fn holds(&self) -> bool {
        self.0.load(std::sync::atomic::Ordering::SeqCst)
    }
}

/// A floor the test keeps across agent restarts.
struct SharedFloor(Arc<Mutex<MemoryFloor>>);

impl crate::family_rules::RevisionFloorStore for SharedFloor {
    fn load(&self) -> Result<Option<crate::family_rules::Floor>, String> {
        self.0.lock().unwrap().load()
    }
    fn store(&mut self, f: &crate::family_rules::Floor) -> Result<(), String> {
        self.0.lock().unwrap().store(f)
    }
}

fn agent_with(
    clock: &FakeClock,
    t: &Arc<FakeTransport>,
    cache: &MemoryEnvelopeCache,
    floor: &Arc<Mutex<MemoryFloor>>,
    guard_state: &SharedGuardState,
    server_clock: &Arc<crate::device_key::ServerClock>,
    platform: &TestPlatformGuard,
) -> FamilyAgent {
    let rules = FamilyRulesStore::new(key_set(), DEVICE, Box::new(SharedFloor(floor.clone())));
    let guard = RemovalGuard::open(
        rules,
        Box::new(guard_state.clone()),
        Some(vec![9; 32]),
        clock.monotonic(),
    )
    .unwrap();
    let api = ApiClient::new("http://server.test", t.clone())
        .with_credential("cred")
        .with_clock(Arc::new(clock.clone()))
        .with_signer(Arc::new(
            DeviceSigner::new(DeviceKey::from_seed(&[3; 32]).unwrap())
                .with_server_clock(server_clock.clone()),
        ));
    FamilyAgent::new(
        FamilyAgentConfig::default(),
        FamilyAgentDeps {
            clock: Arc::new(clock.clone()),
            api,
            guard,
            cache: Box::new(cache.clone()),
            account_type: AccountType::Standard,
            seed: 7,
            usage: Some(crate::family_usage::UsageUploader::new(
                crate::family_usage::UsageStore::in_memory().unwrap(),
                crate::family_usage::UsageConfig::default(),
                7,
                clock.monotonic(),
            )),
            requests: Some(crate::family_requests::RequestStore::in_memory().unwrap()),
            platform_guard: Box::new(platform.clone()),
            lists: crate::signed_lists::ListStore::in_memory(),
        },
    )
}

fn harness() -> H {
    let clock = FakeClock::new(t0());
    let t = FakeTransport::new();
    let server = Arc::new(Mutex::new(Server {
        clock: clock.clone(),
        revision: 41,
        protection: "on",
        sync_error: None,
        sync_revision: None,
        heartbeat: None,
        refuse_heartbeats: false,
        offline: false,
        revoked: false,
        fetches: vec![],
        tier: "detail",
        usage_answers: vec![],
        bonus: 0,
        allow_requests: true,
        requests: vec![],
        sync_inbox: false,
        server_ahead: chrono::TimeDelta::zero(),
        check_sig_time: false,
        refused: 0,
        date_header: false,
        request_posts: vec![],
        social: None,
        social_in_rules: true,
        social_rules_version: None,
        list_fetches: vec![],
        transparency_fails: false,
    }));
    serve(&t, server.clone());
    let cache = MemoryEnvelopeCache::default();
    let floor = Arc::new(Mutex::new(MemoryFloor::default()));
    let guard_state = SharedGuardState::default();
    let server_clock = Arc::new(crate::device_key::ServerClock::in_memory());
    let platform = TestPlatformGuard::default();
    let agent = agent_with(
        &clock,
        &t,
        &cache,
        &floor,
        &guard_state,
        &server_clock,
        &platform,
    );
    H {
        agent,
        clock,
        t,
        server,
        cache,
        floor,
        guard_state,
        server_clock,
        platform,
    }
}

impl H {
    fn server(&self) -> std::sync::MutexGuard<'_, Server> {
        self.server.lock().unwrap()
    }
    /// One pass of the loop: due work, then one (instant) long-poll.
    fn pass(&mut self) {
        self.agent.run_due();
        self.agent.sync_once();
    }
    /// Runs the loop for `total`, a pass every `step`.
    fn run_for(&mut self, total: Duration, step: Duration) {
        let mut elapsed = Duration::ZERO;
        while elapsed < total {
            self.clock.advance(step);
            elapsed += step;
            self.pass();
        }
    }
    fn restart(&mut self) {
        self.agent = agent_with(
            &self.clock,
            &self.t,
            &self.cache,
            &self.floor,
            &self.guard_state,
            &self.server_clock,
            &self.platform,
        );
    }
    fn usage(&self) -> Vec<Value> {
        self.t
            .requests_to("/v1/device/usage")
            .iter()
            .map(|r| serde_json::from_slice(r.body.as_ref().unwrap()).unwrap())
            .collect()
    }
    /// `secs` seconds of `id` in front, a pass of the loop every second.
    fn use_app(&mut self, id: &str, name: &str, domain: Option<&str>, secs: u64) {
        let a = crate::platform::ForegroundAppInfo {
            app_identifier: id.into(),
            app_name: name.into(),
        };
        for _ in 0..secs {
            self.clock.advance(Duration::from_secs(1));
            self.agent
                .record_foreground(Some(&a), domain.map(str::to_owned));
            self.pass();
        }
    }
    fn heartbeats(&self) -> Vec<Value> {
        self.t
            .requests_to("/v1/device/heartbeat")
            .iter()
            .map(|r| serde_json::from_slice(r.body.as_ref().unwrap()).unwrap())
            .collect()
    }
}

// ── AC1 ──────────────────────────────────────────────────────────────────────────────────

#[test]
fn ac1_starting_fetches_the_rules_and_a_new_revision_from_the_long_poll_applies_at_once() {
    let mut h = harness();
    h.pass();
    assert_eq!(h.agent.applied_revision(), 41);
    assert!(h.cache.get().is_some(), "the verified envelope is cached");
    assert_eq!(h.server().fetches.len(), 1);

    // The parent saves; the long-poll answers with 42: fetched and applied in the same call,
    // without waiting for any timer (well within 5 s).
    {
        let mut s = h.server();
        s.revision = 42;
        s.sync_revision = Some(42);
    }
    h.agent.sync_once();
    assert_eq!(h.agent.applied_revision(), 42);
    assert_eq!(h.server().fetches.len(), 2);
    assert_eq!(
        h.agent.rules_in_force().unwrap().daily_budget.sat,
        Some(222)
    );
    // The long-poll asked from the applied revision.
    assert!(h
        .t
        .requests_to("/v1/device/sync")
        .last()
        .unwrap()
        .url
        .ends_with("/v1/device/sync?revision=41"));

    // 304 (no change): nothing fetched.
    h.agent.sync_once();
    assert_eq!(h.server().fetches.len(), 2);
}

#[test]
fn ac1_offline_the_cached_document_is_enforced_until_not_after_then_kept_as_stale() {
    let mut h = harness();
    h.pass();
    h.server().offline = true;
    h.run_for(Duration::from_secs(7 * 86_400), Duration::from_secs(1800));
    assert!(!h.agent.is_stale());
    assert_eq!(h.agent.applied_revision(), 41);
    assert!(h.agent.rules_in_force().is_some());
    // A restart without the server: the cached document is restored and enforced.
    h.restart();
    h.pass();
    assert!(h.agent.rules_in_force().is_some());
    assert_eq!(h.agent.applied_revision(), 41);
    // Past not_after (8 days) on trusted time: stale, and the last rules still apply.
    h.run_for(Duration::from_secs(2 * 86_400), Duration::from_secs(1800));
    assert!(h.agent.is_stale());
    assert!(h.agent.rules_in_force().is_some());
    let st = h.agent.status();
    assert!(st.stale);
    assert!(!st.online);
}

// ── AC2 ──────────────────────────────────────────────────────────────────────────────────

#[test]
fn ac2_heartbeats_carry_heartbeat_v1_every_60_s() {
    let mut h = harness();
    h.pass();
    let hb = h.heartbeats();
    assert_eq!(hb.len(), 1);
    let b = hb.last().unwrap();
    assert_eq!(b["schema"], "heartbeat.v1");
    assert_eq!(b["applied_policy_revision"], 41);
    assert_eq!(b["revision_floor"], 41);
    assert!(b["extension_state"].is_object());
    assert_eq!(b["account_type"], "standard");
    assert_eq!(b["client_version"], crate::AGENT_VERSION);
    // CCb-1: the signed policy is on, but no platform guard holds it on this build.
    assert_eq!(
        b["protection"],
        json!({"state": "unsupported", "reason": "platform_guard_missing"})
    );
    assert!(b.get("clock_skew_s").is_none(), "no skew to report");
    // CCc-1: this agent can't show the downgrade notice yet, so it declares no capability (the
    // server then never starts the 7 days from its heartbeats).
    assert!(b.get("capabilities").is_none(), "no capability declared");

    // Every 60 s.
    h.run_for(Duration::from_secs(59), Duration::from_secs(59));
    assert_eq!(h.heartbeats().len(), 1);
    h.run_for(Duration::from_secs(1), Duration::from_secs(1));
    assert_eq!(h.heartbeats().len(), 2);
}

/// D4 (CR1b-3, CR2b-4): a 400 never switches a family device to the old Track shape (a family
/// route accepts only `heartbeat.v1`): it is logged, and the next heartbeat is `heartbeat.v1`.
#[test]
fn d4_a_400_on_a_heartbeat_never_changes_the_shape_of_the_next() {
    let mut h = harness();
    h.pass();
    h.server().refuse_heartbeats = true; // every heartbeat.v1 now gets 400 validation_failed
    h.run_for(Duration::from_secs(180), Duration::from_secs(60));
    assert!(!h.agent.status().last_heartbeat_ok);
    assert_eq!(
        h.agent.status().last_error.as_deref(),
        Some("validation_failed")
    );
    h.server().refuse_heartbeats = false;
    h.run_for(Duration::from_secs(60), Duration::from_secs(60));
    let hb = h.heartbeats();
    assert_eq!(hb.len(), 5, "one a minute, no second try in another shape");
    assert!(hb.iter().all(|b| b["schema"] == "heartbeat.v1"), "{hb:?}");
    assert!(h.agent.status().last_heartbeat_ok);
}

/// D4 (CR1b-3): a clock set decades away reports a skew clamped to ±365 days, a value the
/// contract takes (it caps `clock_skew_s` at ±1e9 s, about 32 years).
#[test]
fn d4_the_reported_clock_skew_is_clamped_to_365_days() {
    use crate::contract::Validate;
    let mut h = harness();
    h.pass();
    for (years, want) in [(40, 365 * 86_400), (-40, -365 * 86_400)] {
        h.clock.jump_wall(chrono::TimeDelta::days(365 * years));
        h.run_for(Duration::from_secs(60), Duration::from_secs(60));
        let hb = h.heartbeats();
        let b = hb.last().unwrap();
        assert_eq!(b["schema"], "heartbeat.v1");
        assert_eq!(b["clock_skew_s"], want, "{years} years");
        let typed: FamilyHeartbeat = serde_json::from_value(b.clone()).unwrap();
        typed.validate().unwrap();
        assert!(h.agent.status().last_heartbeat_ok);
        h.clock.jump_wall(chrono::TimeDelta::days(-365 * years));
    }
}

// ── AC3 ──────────────────────────────────────────────────────────────────────────────────

#[test]
fn ac3_every_device_call_is_signed() {
    let mut h = harness();
    h.pass();
    h.server().sync_revision = Some(41);
    h.agent.sync_once();
    let reqs = h.t.requests();
    assert!(reqs.len() >= 3);
    for r in &reqs {
        assert!(r.url.contains("/v1/device/"), "{}", r.url);
        assert!(
            r.headers
                .iter()
                .any(|(k, v)| k == "x-ok-sig" && v.starts_with("t=")),
            "{} unsigned",
            r.url
        );
    }
}

#[test]
fn ac3_device_revoked_stops_the_loop_keeps_enforcing_and_says_so() {
    let mut h = harness();
    h.pass();
    assert_eq!(h.agent.protection(), ProtectionState::On);
    h.server().revoked = true;
    h.agent.sync_once();
    assert!(h.agent.is_stopped());
    let n = h.t.requests().len();
    h.run_for(Duration::from_secs(600), Duration::from_secs(60));
    assert_eq!(h.t.requests().len(), n, "nothing is sent after the stop");
    // Enforcement and protection stay as they are: a bare 401 releases nothing (arch §6.6).
    assert!(h.agent.rules_in_force().is_some());
    assert_eq!(h.agent.protection(), ProtectionState::On);
    let st = h.agent.status();
    assert!(!st.connected);
    // The child's language is fr-CA: the message is French, and differs from English.
    assert_eq!(
        st.message.as_deref(),
        Some(Lang::Fr.messages().family_disconnected)
    );
    assert_eq!(
        Lang::En.messages().family_disconnected,
        "Clearkin is no longer connected on this computer."
    );
    assert_ne!(
        Lang::Fr.messages().family_disconnected,
        Lang::En.messages().family_disconnected
    );
}

#[test]
fn ac4_the_family_loop_never_calls_a_track_route() {
    let mut h = harness();
    h.run_for(Duration::from_secs(3 * 3600), Duration::from_secs(300));
    for r in h.t.requests() {
        assert!(
            r.url.contains("/v1/device/family-rules")
                || r.url.contains("/v1/device/sync")
                || r.url.contains("/v1/device/heartbeat")
                || r.url.contains("/v1/device/usage")
                || r.url.contains("/v1/device/requests")
                || r.url.contains("/v1/device/transparency"),
            "unexpected {}",
            r.url
        );
    }
}

// ── AC5 ──────────────────────────────────────────────────────────────────────────────────

#[test]
fn ac5_a_heartbeat_above_the_applied_revision_triggers_a_fetch() {
    let mut h = harness();
    h.pass();
    h.server().revision = 43; // the long-poll's NOTIFY was lost
    h.clock.advance(Duration::from_secs(60));
    h.agent.run_due();
    assert_eq!(h.agent.applied_revision(), 43);
}

#[test]
fn ac5_nine_quiet_days_online_are_never_stale_and_refresh_about_daily() {
    let mut h = harness();
    h.pass();
    let mut max_stale_gap = chrono::TimeDelta::zero();
    let mut elapsed = Duration::ZERO;
    while elapsed < Duration::from_secs(9 * 86_400) {
        h.clock.advance(Duration::from_secs(600));
        elapsed += Duration::from_secs(600);
        h.pass();
        assert!(!h.agent.is_stale(), "stale after {elapsed:?}");
        let cur = h.agent.current_document().unwrap();
        max_stale_gap = max_stale_gap.max(h.clock.wall() - cur.issued_at);
    }
    assert_eq!(h.agent.applied_revision(), 41, "no rule change");
    let fetches = h.server().fetches.clone();
    // Daily (24 h ± 30 min) plus the child's local midnight: never more than ~25 h apart.
    for w in fetches.windows(2) {
        assert!(
            w[1] - w[0] <= chrono::TimeDelta::minutes(24 * 60 + 40),
            "{:?}",
            w[1] - w[0]
        );
    }
    assert!((9..=20).contains(&fetches.len()), "{}", fetches.len());
    assert!(max_stale_gap < chrono::TimeDelta::hours(26));
}

#[test]
fn ac5_the_daily_refresh_is_jittered_by_up_to_30_minutes() {
    let mut offsets = std::collections::BTreeSet::new();
    for seed in 0..8 {
        let mut h = harness();
        h.agent.rng = StdRng::seed_from_u64(seed);
        h.pass();
        let first = h.server().fetches[0];
        // Toronto midnight is 05:00 UTC; t0 is 12:00 UTC, so the next midnight fetch comes
        // after 17 h: step past it and look at the daily one after.
        h.run_for(Duration::from_secs(17 * 3600 + 60), Duration::from_secs(60));
        let after_midnight = *h.server().fetches.last().unwrap();
        assert!(after_midnight > first);
        h.run_for(Duration::from_secs(25 * 3600), Duration::from_secs(60));
        let f = h.server().fetches.clone();
        let daily = f.iter().find(|t| **t > after_midnight).copied().unwrap();
        let gap = (daily - after_midnight).num_minutes();
        assert!((24 * 60 - 31..=24 * 60 + 31).contains(&gap), "{gap}");
        offsets.insert(gap);
    }
    assert!(offsets.len() > 1, "jitter varies: {offsets:?}");
}

#[test]
fn ac5_the_childs_local_midnight_triggers_a_fetch() {
    let mut h = harness();
    // 04:50 UTC = 23:50 in Toronto (EST, UTC−5 after 1 Nov 2026).
    h.clock = FakeClock::new(Utc.with_ymd_and_hms(2026, 11, 3, 4, 50, 0).unwrap());
    h.server().clock = h.clock.clone();
    h.restart();
    h.pass();
    let n = h.server().fetches.len();
    h.run_for(Duration::from_secs(5 * 60), Duration::from_secs(60));
    assert_eq!(h.server().fetches.len(), n, "before midnight");
    h.run_for(Duration::from_secs(10 * 60), Duration::from_secs(60));
    assert_eq!(h.server().fetches.len(), n + 1, "at midnight");
    assert_eq!(
        h.agent.child_local_date(),
        NaiveDate::from_ymd_opt(2026, 11, 3)
    );
}

#[test]
fn ac5_a_lost_cache_recovers_by_fetching_and_a_later_issue_of_the_same_revision_applies() {
    let mut h = harness();
    h.pass();
    let first = h.agent.current_document().unwrap().issued_at;
    // The cache is lost (deleted by a child); the floor and the guard state are not.
    *h.cache.0.lock().unwrap() = None;
    h.clock.advance(Duration::from_secs(3600));
    h.restart();
    assert!(h.agent.rules_in_force().is_none());
    h.pass();
    assert_eq!(h.agent.applied_revision(), 41);
    assert!(h.agent.current_document().unwrap().issued_at > first);
    assert!(h.agent.rules_in_force().is_some());
}

// ── AC6 ──────────────────────────────────────────────────────────────────────────────────

#[test]
fn ac6_trusted_time_ignores_wall_clock_moves_and_reports_the_skew() {
    let mut h = harness();
    h.pass();
    // A year forward: the document is not stale, the child's day doesn't jump, protection holds.
    h.clock.jump_wall(chrono::TimeDelta::days(365));
    h.server().offline = true;
    h.run_for(Duration::from_secs(120), Duration::from_secs(60));
    assert!(!h.agent.is_stale());
    assert_eq!(
        h.agent.child_local_date(),
        NaiveDate::from_ymd_opt(2026, 11, 2)
    );
    assert_eq!(h.agent.protection(), ProtectionState::On);
    let skew = h.agent.clock_skew_s().expect("reported");
    assert!(
        (365 * 86_400 - 10..=365 * 86_400 + 10).contains(&skew),
        "{skew}"
    );
    h.server().offline = false;
    h.run_for(Duration::from_secs(60), Duration::from_secs(60));
    let hb = h.heartbeats();
    let skew_sent = hb.last().unwrap()["clock_skew_s"].as_i64().unwrap();
    assert!(skew_sent > 300);

    // Back by a day: still reported (beyond 5 min either way), still not stale.
    h.clock.jump_wall(chrono::TimeDelta::days(-366));
    h.run_for(Duration::from_secs(60), Duration::from_secs(60));
    assert!(h.agent.clock_skew_s().unwrap() < -300);
    assert!(!h.agent.is_stale());

    // Within 5 minutes: not reported.
    let mut h = harness();
    h.pass();
    h.clock.jump_wall(chrono::TimeDelta::seconds(200));
    assert_eq!(h.agent.clock_skew_s(), None);
}

#[test]
fn the_removal_guard_is_fed_every_document_and_ticked() {
    let mut h = harness();
    h.pass();
    let writes = h.guard_state.0.lock().unwrap().1;
    assert!(writes >= 1);
    assert!(h
        .guard_state
        .0
        .lock()
        .unwrap()
        .0
        .as_ref()
        .unwrap()
        .view
        .is_some());
    // Ticked every 5 minutes (trusted time persisted on a timer).
    h.run_for(Duration::from_secs(30 * 60), Duration::from_secs(60));
    let after = h.guard_state.0.lock().unwrap().1;
    assert!(after >= writes + 6, "{writes} → {after}");
    // A signed removal_protection: 'off' reaches the guard: protection off, rules still enforced.
    {
        let mut s = h.server();
        s.protection = "off";
        s.revision = 42;
        s.sync_revision = Some(42);
    }
    h.agent.sync_once();
    assert_eq!(
        h.agent.protection(),
        ProtectionState::Off(crate::removal::OffReason::ProtectionOff)
    );
    assert!(h.agent.rules_in_force().is_some());
    // The policy the agent enforces (what it reports is CCb-1's `unsupported`).
    assert_eq!(h.agent.status().protection_policy, "off");
}

#[test]
fn a_refused_document_keeps_the_last_good_one() {
    let mut h = harness();
    h.pass();
    // The server (or a proxy) goes back to revision 40: refused, 41 stays.
    {
        let mut s = h.server();
        s.revision = 40;
    }
    h.clock.advance(Duration::from_secs(60));
    h.agent.refresh_now();
    assert_eq!(h.agent.applied_revision(), 41);
    assert!(h.agent.status().last_error.is_some());
}

#[test]
fn sync_errors_back_off_and_rate_limits_wait() {
    let mut h = harness();
    h.pass();
    h.server().sync_error = Some((429, "rate_limited"));
    h.agent.sync_once();
    assert!(h.agent.sync_call().is_none(), "backing off");
    h.clock.advance(Duration::from_secs(61));
    assert!(h.agent.sync_call().is_some());
}

#[test]
fn ac2_a_newly_applied_revision_is_heartbeaten_at_once() {
    let mut h = harness();
    h.pass();
    assert_eq!(h.heartbeats().len(), 1);
    {
        let mut s = h.server();
        s.revision = 42;
        s.sync_revision = Some(42);
    }
    h.agent.sync_once();
    h.agent.run_due(); // no time has passed: the state change is reported now (arch §5.3)
    let hb = h.heartbeats();
    assert_eq!(hb.len(), 2);
    assert_eq!(hb[1]["applied_policy_revision"], 42);
    // Sprint 5 fix: the out-of-cycle heartbeat says so (`trigger: 'state_change'`, its own
    // rate bucket on the server); the regular one is `interval`. The first one follows the
    // first document applied at start (no revision → 41): a state change too.
    assert_eq!(hb[0]["trigger"], "state_change");
    assert_eq!(hb[1]["trigger"], "state_change");
    // A re-issue of the same revision is not a state change.
    h.clock.advance(Duration::from_secs(1));
    h.agent.refresh_now();
    h.agent.run_due();
    assert_eq!(h.heartbeats().len(), 2);
    // The next regular heartbeat, 60 s later, is `interval` again.
    h.clock.advance(Duration::from_secs(60));
    h.agent.run_due();
    let hb = h.heartbeats();
    assert_eq!(hb.len(), 3);
    assert_eq!(hb[2]["trigger"], "interval");
    // A restart with revision 42 cached and 42 on the server changes nothing: `interval`.
    h.restart();
    h.pass();
    assert_eq!(h.heartbeats().last().unwrap()["trigger"], "interval");
}

#[test]
fn a_revision_applied_from_the_heartbeat_answer_is_reported_as_a_state_change() {
    let mut h = harness();
    h.pass();
    h.server().revision = 43; // the long-poll's NOTIFY was lost
    h.clock.advance(Duration::from_secs(60));
    h.agent.run_due(); // interval heartbeat → names 43 → fetch → applied
    h.agent.run_due(); // the state change is reported at once
    let hb = h.heartbeats();
    let triggers: Vec<&str> = hb.iter().map(|b| b["trigger"].as_str().unwrap()).collect();
    assert_eq!(triggers, ["state_change", "interval", "state_change"]);
    assert_eq!(hb[2]["applied_policy_revision"], 43);
}

#[test]
fn every_heartbeat_body_is_one_the_heartbeat_v1_contract_takes() {
    use crate::contract::Validate;
    let mut h = harness();
    h.pass();
    {
        let mut s = h.server();
        s.revision = 42;
        s.sync_revision = Some(42);
    }
    h.agent.sync_once();
    h.agent.run_due();
    for b in h.heartbeats() {
        let parsed: crate::api::FamilyHeartbeat = serde_json::from_value(b.clone()).unwrap();
        parsed.validate().unwrap();
    }
}

// ── OK-117: usage.v1 from the family loop ────────────────────────────────────────────────

#[test]
fn ok117_ac1_usage_goes_every_5_minutes_with_the_childs_local_date() {
    let mut h = harness();
    h.pass();
    assert!(h.usage().is_empty(), "nothing counted yet: nothing sent");
    h.use_app("com.mojang.minecraft", "Minecraft", None, 298);
    assert!(h.usage().is_empty(), "not before 5 minutes");
    h.use_app("com.mojang.minecraft", "Minecraft", None, 3);
    let u = h.usage();
    assert_eq!(u.len(), 1);
    // 12:05 UTC is 07:05 in Toronto: the child's day, on trusted time.
    assert_eq!(u[0]["days"][0]["local_date"], "2026-11-02");
    assert_eq!(u[0]["days"][0]["total_minutes"], 5);
    assert_eq!(u[0]["days"][0]["apps"][0]["app_id"], "com.mojang.minecraft");
    assert_eq!(h.agent.status().usage.unwrap().accepted_days, 1);
    // Signed like every other device call.
    assert!(h.t.requests_to("/v1/device/usage")[0]
        .headers
        .iter()
        .any(|(k, _)| k == "x-ok-sig"));
    h.use_app("com.mojang.minecraft", "Minecraft", None, 300);
    assert_eq!(h.usage().len(), 2);
}

#[test]
fn ok117_ac2_the_signed_category_tier_sends_categories_only() {
    let mut h = harness();
    h.server().tier = "category";
    h.pass();
    assert!(
        !h.agent.wants_domains(),
        "a teen's domains are not even collected"
    );
    h.use_app("com.mojang.minecraft", "Minecraft", Some("roblox.com"), 301);
    let u = h.usage();
    let d = &u[0]["days"][0];
    for key in ["apps", "sites", "videos"] {
        assert!(d.get(key).is_none(), "{key}");
    }
    assert!(!u[0].to_string().contains("inecraft"));
    assert!(!u[0].to_string().contains("roblox"));
    assert_eq!(d["categories"][0]["minutes"], 5);
}

#[test]
fn ok117_ac2_the_detail_tier_wants_domains_and_sends_them() {
    let mut h = harness();
    h.pass();
    assert!(h.agent.wants_domains());
    h.use_app("com.google.chrome", "Chrome", Some("scratch.mit.edu"), 301);
    assert_eq!(
        h.usage()[0]["days"][0]["sites"][0]["domain"],
        "scratch.mit.edu"
    );
}

#[test]
fn ok117_ac4_offline_usage_is_kept_and_sent_on_reconnect() {
    let mut h = harness();
    h.pass();
    h.server().offline = true;
    h.use_app("com.mojang.minecraft", "Minecraft", None, 600);
    let before = h.t.requests_to("/v1/device/usage").len();
    h.server().offline = false;
    // The first call that reaches the server again is the reconnect: usage goes at once,
    // not at the next 5-minute tick or the end of the backoff.
    // (the usage backoff runs to ~12 min here; the heartbeat is within 60 s).
    h.use_app("com.mojang.minecraft", "Minecraft", None, 61);
    let reqs = h.t.requests_to("/v1/device/usage");
    assert_eq!(reqs.len(), before + 1, "sent on reconnect");
    let last: Value = serde_json::from_slice(reqs.last().unwrap().body.as_ref().unwrap()).unwrap();
    assert!(last["days"][0]["total_minutes"].as_u64().unwrap() >= 10);
    assert!(h.agent.status().online);
}

#[test]
fn ok117_ac5_device_revoked_stops_uploads_and_clears_the_outbox() {
    let mut h = harness();
    h.pass();
    h.use_app("com.mojang.minecraft", "Minecraft", None, 120);
    h.server().revoked = true;
    h.clock.advance(Duration::from_secs(60));
    h.pass();
    assert!(h.agent.is_stopped());
    assert_eq!(h.agent.status().usage.unwrap().pending_days, 0);
}

#[test]
fn ok117_ac5_consent_required_pauses_until_the_next_200_heartbeat() {
    let mut h = harness();
    h.pass();
    h.server()
        .usage_answers
        .push((403, json!({"error": {"code": "consent_required"}})));
    h.use_app("com.mojang.minecraft", "Minecraft", None, 301);
    assert_eq!(h.usage().len(), 1);
    assert!(h.agent.status().usage.unwrap().held);
    // The next heartbeat (≤ 60 s) answers 200: the held days go at once.
    h.use_app("com.mojang.minecraft", "Minecraft", None, 61);
    assert_eq!(h.usage().len(), 2);
    assert!(!h.agent.status().usage.unwrap().held);
}

#[test]
fn ok117_usage_is_sent_on_stop() {
    let mut h = harness();
    h.pass();
    h.use_app("com.mojang.minecraft", "Minecraft", None, 100);
    assert!(h.usage().is_empty());
    h.agent.stop();
    assert_eq!(h.usage().len(), 1);
    assert_eq!(h.usage()[0]["days"][0]["total_minutes"], 2);
}

// ----- OK-125: ask for more time and show the answer ---------------------------------------

fn approved_item() -> Value {
    json!({"id": "11111111-2222-4333-8444-555555555555", "child_id": "00000000-0000-4000-8000-0000000000bb",
        "kind": "more_time", "minutes": 15, "status": "approved",
        "created_at": "2026-11-02T12:00:00.000Z", "expires_at": "2026-11-03T05:00:00.000Z",
        "answer": {"decision": "approve", "minutes": 15}, "answered_by_name": "Ana",
        "answered_at": "2026-11-02T12:01:00.000Z"})
}

#[test]
fn ok125_ac2_an_inbox_wake_shows_the_answer_and_only_the_signed_bonus_adds_time() {
    let mut h = harness();
    h.pass();
    // Monday 2 November in Toronto: 60 minutes, no bonus yet.
    let b = h.agent.status().budget.unwrap();
    assert_eq!(b.local_date, NaiveDate::from_ymd_opt(2026, 11, 2).unwrap());
    assert_eq!(
        (b.daily_minutes, b.bonus_minutes, b.effective_budget),
        (Some(60), 0, Some(60))
    );

    // Ana says yes: the inbox wakes the long-poll, the answer is read and shown (fr-CA child)…
    {
        let mut s = h.server();
        s.requests = vec![approved_item()];
        s.sync_inbox = true;
    }
    h.clock.advance(Duration::from_secs(1));
    h.pass();
    h.pass();
    let st = h.agent.status();
    let r = st.requests.clone().unwrap();
    assert_eq!(r.message.as_deref(), Some("Ton parent a dit oui : +15 min"));
    assert_eq!(r.latest.unwrap().detail.as_deref(), Some("+15 min de Ana"));
    // … but the list never adds time: the budget waits for the signed bonus.
    assert_eq!(st.budget.unwrap().effective_budget, Some(60));

    // The answer bumped the revision with the bonus: the signed document brings +15.
    {
        let mut s = h.server();
        s.bonus = 15;
        s.revision = 42;
        s.sync_revision = Some(42);
    }
    h.clock.advance(Duration::from_secs(1));
    h.pass();
    let b = h.agent.status().budget.unwrap();
    assert_eq!(h.agent.applied_revision(), 42);
    assert_eq!((b.bonus_minutes, b.effective_budget), (15, Some(75)));
}

#[test]
fn ok125_ac1_ac3_asking_offline_queues_then_sends_on_reconnect() {
    let mut h = harness();
    h.pass();
    h.server().offline = true;
    let out = h.agent.ask(crate::family_requests::more_time(
        15,
        Some("Finishing my build"),
    ));
    assert_eq!(out, crate::family_requests::AskOutcome::Queued);
    assert_eq!(
        out.message(h.agent.lang()),
        "Tu es hors ligne. Tes règles s’appliquent toujours. Ta demande sera envoyée quand tu seras de nouveau en ligne."
    );
    assert_eq!(h.agent.status().requests.unwrap().pending, 1);
    h.run_for(Duration::from_secs(30), Duration::from_secs(1));
    // While offline the queue backs off: at most a couple of tries in 30 s.
    let offline_calls = h.t.requests().len();
    h.server().offline = false;
    h.run_for(Duration::from_secs(90), Duration::from_secs(1));
    let posts: Vec<Value> = h.t.requests()[offline_calls..]
        .iter()
        .filter(|r| {
            r.url.ends_with("/v1/device/requests") && r.method == crate::platform::Method::Post
        })
        .map(|r| serde_json::from_slice(r.body.as_deref().unwrap()).unwrap())
        .collect();
    assert_eq!(posts.len(), 1, "sent once, on reconnect");
    assert_eq!(posts[0]["note"], "Finishing my build");
    let r = h.agent.status().requests.unwrap();
    assert_eq!(r.pending, 0);
    assert_eq!(r.last_ask.unwrap().code, "sent");
}

#[test]
fn ok125_ac1_asking_online_says_asked_in_the_childs_language() {
    let mut h = harness();
    h.pass();
    let out = h.agent.ask(crate::family_requests::more_time(30, None));
    assert!(
        matches!(out, crate::family_requests::AskOutcome::Sent(_)),
        "{out:?}"
    );
    assert_eq!(
        out.message(h.agent.lang()),
        "C’est demandé. Ton parent va le voir tout de suite."
    );
    assert_eq!(h.agent.status().requests_allowed, Some(true));
}

#[test]
fn ok125_ac4_the_signed_allow_requests_off_never_asks_the_server() {
    let mut h = harness();
    h.server().allow_requests = false;
    h.pass();
    let out = h.agent.ask(crate::family_requests::more_time(15, None));
    assert_eq!(out, crate::family_requests::AskOutcome::Disabled);
    assert_eq!(
        out.message(Lang::En),
        "Talk to your parent about more time."
    );
    assert!(h
        .t
        .requests()
        .iter()
        .all(|r| r.method != crate::platform::Method::Post
            || !r.url.ends_with("/v1/device/requests")));
}

// ── D1 (CR2b-1): a computer whose clock is far off still signs ───────────────────────────

#[test]
fn d1_a_cold_start_with_the_wall_clock_2_hours_off_recovers_after_one_refusal_and_never_locks_out()
{
    let mut h = harness();
    {
        let mut s = h.server();
        s.server_ahead = chrono::TimeDelta::hours(2);
        s.check_sig_time = true;
    }
    // Cold: nothing learned yet. The first signed call is refused with `server_time`, signed
    // again once with the server's clock, and everything after it goes through.
    h.pass();
    assert_eq!(
        h.server().refused,
        1,
        "only the first signed call is refused"
    );
    assert_eq!(h.agent.applied_revision(), 41);
    assert!(h.agent.status().last_heartbeat_ok);
    assert_eq!(h.server_clock.offset_s(), 7200);

    // An hour of running: a rule change, heartbeats, usage, an ask; nothing more refused.
    {
        let mut s = h.server();
        s.revision = 42;
        s.sync_revision = Some(42);
    }
    h.run_for(Duration::from_secs(3600), Duration::from_secs(60));
    assert_eq!(h.agent.applied_revision(), 42);
    let out = h.agent.ask(crate::family_requests::more_time(15, None));
    assert!(
        matches!(out, crate::family_requests::AskOutcome::Sent(_)),
        "{out:?}"
    );
    assert_eq!(h.server().refused, 1);

    // A restart keeps the offset: its first call is signed right.
    h.restart();
    h.pass();
    assert_eq!(h.server().refused, 1);
    assert!(h.agent.status().last_heartbeat_ok);

    // The child moves the clock back three days while it runs: one refusal, then fine again.
    h.clock.jump_wall(chrono::TimeDelta::days(-3));
    h.server().server_ahead += chrono::TimeDelta::days(3);
    h.run_for(Duration::from_secs(300), Duration::from_secs(60));
    assert_eq!(h.server().refused, 2);
    assert!(h.agent.status().last_heartbeat_ok);
    assert!(h.agent.status().connected);
}

// ── D3, CR1b-5, CR1b-10: the offline queue as the loop runs it ───────────────────────────

impl H {
    fn request_posts(&self) -> usize {
        self.t
            .requests()
            .iter()
            .filter(|r| {
                r.method == crate::platform::Method::Post && r.url.ends_with("/v1/device/requests")
            })
            .count()
    }
}

#[test]
fn d3_a_time_request_carries_the_childs_local_date_and_one_from_yesterday_is_not_sent() {
    let mut h = harness();
    h.pass();
    // 07:00 in Toronto on 2 November: asked online, dated the child's today.
    let out = h.agent.ask(crate::family_requests::more_time(15, None));
    assert!(
        matches!(out, crate::family_requests::AskOutcome::Sent(_)),
        "{out:?}"
    );
    assert_eq!(h.server().request_posts[0]["local_date"], "2026-11-02");
    assert!(h.server().request_posts[0]["client_request_id"].is_string());
    let out = h.agent.ask(crate::family_requests::unblock_site(
        "scratch.mit.edu",
        None,
    ));
    assert!(matches!(out, crate::family_requests::AskOutcome::Sent(_)));
    assert!(h.server().request_posts[1].get("local_date").is_none());

    // Offline at 23:30 Toronto: queued. Back online after the child's midnight: not sent.
    h.clock.advance(Duration::from_secs(16 * 3600 + 30 * 60));
    h.server().offline = true;
    let out = h.agent.ask(crate::family_requests::more_time(30, None));
    assert_eq!(out, crate::family_requests::AskOutcome::Queued);
    h.run_for(Duration::from_secs(3600), Duration::from_secs(60));
    h.server().offline = false;
    h.run_for(Duration::from_secs(120), Duration::from_secs(60));
    assert_eq!(
        h.agent.child_local_date(),
        NaiveDate::from_ymd_opt(2026, 11, 3)
    );
    let st = h.agent.status().requests.unwrap();
    assert_eq!(st.pending, 0);
    assert_eq!(
        h.server().request_posts.len(),
        2,
        "yesterday's was never sent"
    );
    assert_eq!(st.last_ask.unwrap().code, "request_stale");
    assert_eq!(
        st.message.as_deref(),
        Some(Lang::Fr.messages().ask_stale),
        "in the child's language"
    );
}

/// CR1b-5: the 7-day drop (FR-56) as the loop runs it: a queued request is gone after 7 days
/// and 1 s with the server away, and nothing was posted for it.
#[test]
fn cr1b5_the_loop_drops_a_request_queued_more_than_7_days_ago_without_sending_it() {
    let mut h = harness();
    h.pass();
    h.server().offline = true;
    let out = h.agent.ask(crate::family_requests::unblock_site(
        "scratch.mit.edu",
        None,
    ));
    assert_eq!(out, crate::family_requests::AskOutcome::Queued);
    assert_eq!(h.agent.status().requests.unwrap().pending, 1);
    let posts = h.request_posts();
    h.clock.advance(Duration::from_secs(7 * 86_400 + 1));
    h.pass();
    assert_eq!(h.agent.status().requests.unwrap().pending, 0);
    assert_eq!(h.request_posts(), posts, "nothing was posted");
}

/// CR1b-10: the queue ages on trusted time: the wall clock set back a month doesn't keep a
/// request past 7 days.
#[test]
fn cr1b10_the_queue_ages_on_trusted_time_not_the_wall_clock() {
    let mut h = harness();
    h.pass();
    h.server().offline = true;
    let out = h.agent.ask(crate::family_requests::unblock_site(
        "scratch.mit.edu",
        None,
    ));
    assert_eq!(out, crate::family_requests::AskOutcome::Queued);
    h.clock.jump_wall(chrono::TimeDelta::days(-30));
    h.clock.advance(Duration::from_secs(7 * 86_400 + 1));
    h.pass();
    assert_eq!(h.agent.status().requests.unwrap().pending, 0);
}

// ── CCb-1 (code counsel Batch 2): report only the protection this device holds ──────────

/// The last heartbeat's `protection`.
fn last_protection(h: &H) -> Value {
    h.heartbeats().last().unwrap()["protection"].clone()
}

#[test]
fn ccb1_protection_on_signed_and_no_platform_guard_reports_unsupported() {
    let mut h = harness();
    h.pass();
    // The signed policy is on, and the agent enforces it (it fails closed)…
    assert_eq!(h.agent.protection(), ProtectionState::On);
    // …but nothing on this computer can stop a removal (no service, no ACL): it says so.
    assert_eq!(
        last_protection(&h),
        json!({"state": "unsupported", "reason": "platform_guard_missing"})
    );
    let st = h.agent.status();
    assert_eq!(st.protection, "unsupported");
    assert_eq!(
        st.protection_reason.as_deref(),
        Some("platform_guard_missing")
    );
    assert_eq!(st.protection_policy, "on");
    // Whatever the policy says.
    {
        let mut s = h.server();
        s.protection = "off";
        s.revision = 42;
        s.sync_revision = Some(42);
    }
    h.agent.sync_once();
    h.run_for(Duration::from_secs(60), Duration::from_secs(60));
    assert_eq!(last_protection(&h)["state"], "unsupported");
    assert_eq!(h.agent.status().protection_policy, "off");
}

#[test]
fn ccb1_a_platform_guard_that_holds_reports_the_policy() {
    let mut h = harness();
    h.platform
        .0
        .store(true, std::sync::atomic::Ordering::SeqCst);
    h.pass();
    assert_eq!(last_protection(&h), json!({"state": "on"}));
    assert_eq!(h.agent.status().protection, "on");
    {
        let mut s = h.server();
        s.protection = "off";
        s.revision = 42;
        s.sync_revision = Some(42);
    }
    h.agent.sync_once();
    h.run_for(Duration::from_secs(60), Duration::from_secs(60));
    assert_eq!(
        last_protection(&h),
        json!({"state": "off", "reason": "protection_off"})
    );
}

#[test]
fn ccb1_a_guard_error_never_reports_on() {
    let err = || Err("removal guard state: disk full".to_owned());
    // With a platform guard: off, with the reason (the error itself is logged).
    assert_eq!(
        protection_report(err(), true),
        ProtectionReport {
            state: "off".into(),
            reason: Some("guard_error".into())
        }
    );
    // Without one: unsupported, as always.
    assert_eq!(
        protection_report(err(), false),
        ProtectionReport {
            state: "unsupported".into(),
            reason: Some("platform_guard_missing".into())
        }
    );
    // Every report is one the contract takes.
    for holds in [true, false] {
        for st in [
            err(),
            Ok(ProtectionState::On),
            Ok(ProtectionState::Off(crate::removal::OffReason::Lapse)),
        ] {
            let r = protection_report(st.clone(), holds);
            assert!(["on", "off", "unsupported"].contains(&r.state.as_str()));
            if st.is_err() {
                assert_ne!(r.state, "on", "a guard error never reports on");
            }
        }
    }
}

// ── CCb-2 (code counsel Batch 2): the child's day after an offline boot ─────────────────

/// 21:00 in Toronto on 2 November (EST): 02:00 UTC on the 3rd.
fn evening() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 11, 3, 2, 0, 0).unwrap()
}

impl H {
    /// The computer is shut down and opened at `wall` with no network: a new boot (monotonic
    /// time starts again at 0), a new process. Trusted time resumes from its persisted mark.
    fn boot_offline_at(&mut self, wall: DateTime<Utc>) {
        self.server().offline = true;
        self.clock = FakeClock::new(wall);
        self.server().clock = self.clock.clone();
        self.restart();
    }
}

#[test]
fn ccb2_day_time_is_bounded() {
    let trusted = evening();
    let h = chrono::TimeDelta::hours;
    let d = chrono::TimeDelta::days;
    // Verified since start: trusted time, whatever the wall clock says.
    assert_eq!(day_time(trusted, trusted + d(1), true), trusted);
    // Otherwise the later of the two…
    assert_eq!(day_time(trusted, trusted + h(11), false), trusted + h(11));
    // …never before trusted time (a clock set back changes nothing)…
    assert_eq!(day_time(trusted, trusted - h(3), false), trusted);
    // …and at most 7 days after it (FR-56's window).
    assert_eq!(day_time(trusted, trusted + d(30), false), trusted + d(7));
}

#[test]
fn ccb2_an_offline_boot_the_next_morning_asks_and_counts_on_today() {
    let mut h = harness();
    h.clock = FakeClock::new(evening());
    h.server().clock = h.clock.clone();
    h.restart();
    h.pass();
    h.run_for(Duration::from_secs(10 * 60), Duration::from_secs(60));
    assert_eq!(
        h.agent.child_local_date(),
        NaiveDate::from_ymd_opt(2026, 11, 2)
    );
    // Shut down at 21:10; opened at 08:00 the next morning in a car, no network.
    let morning = Utc.with_ymd_and_hms(2026, 11, 3, 13, 0, 0).unwrap();
    h.boot_offline_at(morning);
    h.pass();
    let st = h.agent.status();
    assert!(
        st.trusted_now.unwrap() < Utc.with_ymd_and_hms(2026, 11, 3, 3, 0, 0).unwrap(),
        "trusted time is still last night: {:?}",
        st.trusted_now
    );
    // The child's day is today…
    assert_eq!(st.child_local_date, NaiveDate::from_ymd_opt(2026, 11, 3));
    assert_eq!(
        h.agent.budget().unwrap().local_date,
        NaiveDate::from_ymd_opt(2026, 11, 3).unwrap()
    );
    // …the morning ask is dated today and queued…
    let out = h.agent.ask(crate::family_requests::more_time(15, None));
    assert_eq!(out, crate::family_requests::AskOutcome::Queued);
    // …and the morning's minutes are counted on today.
    h.use_app("com.mojang.minecraft", "Minecraft", None, 180);
    let used = h.agent.budget().unwrap().used_minutes;
    assert!(used >= Some(2), "today's minutes: {used:?}");
    // Back online: the ask is sent (not dropped as "from yesterday") with today's date…
    h.server().offline = false;
    h.run_for(Duration::from_secs(120), Duration::from_secs(1));
    let posts = h.server().request_posts.clone();
    assert_eq!(posts.len(), 1, "sent, not dropped: {posts:?}");
    assert_eq!(posts[0]["local_date"], "2026-11-03");
    let st = h.agent.status().requests.unwrap();
    assert_eq!(st.last_ask.unwrap().code, "sent");
    // …and the usage went up on today, nothing on yesterday from this morning.
    h.use_app("com.mojang.minecraft", "Minecraft", None, 301);
    let days: Vec<Value> = h
        .usage()
        .iter()
        .flat_map(|u| u["days"].as_array().cloned().unwrap_or_default())
        .collect();
    assert!(
        days.iter()
            .any(|d| d["local_date"] == "2026-11-03" && d["total_minutes"].as_u64() >= Some(3)),
        "{days:?}"
    );
    assert!(
        days.iter()
            .all(|d| d["local_date"] != "2026-11-02" || d["total_minutes"].as_u64() == Some(0)),
        "{days:?}"
    );
}

#[test]
fn ccb2_a_wall_clock_set_ahead_or_back_after_an_offline_boot_is_bounded() {
    let mut h = harness();
    h.clock = FakeClock::new(evening());
    h.server().clock = h.clock.clone();
    h.restart();
    h.pass();
    h.run_for(Duration::from_secs(10 * 60), Duration::from_secs(60));
    // 30 days ahead: capped at trusted time + 7 days (21:10 on 9 November, Toronto).
    h.boot_offline_at(evening() + chrono::TimeDelta::days(30));
    h.pass();
    assert_eq!(
        h.agent.child_local_date(),
        NaiveDate::from_ymd_opt(2026, 11, 9)
    );
    assert!(
        !h.agent.is_stale(),
        "not_after and the rest stay on trusted time"
    );
    assert_eq!(h.agent.protection(), ProtectionState::On);
    // Set back 3 h: the day is trusted time's (2 November); nothing resets.
    h.boot_offline_at(evening() - chrono::TimeDelta::hours(3));
    h.pass();
    assert_eq!(
        h.agent.child_local_date(),
        NaiveDate::from_ymd_opt(2026, 11, 2)
    );
}

#[test]
fn ccb2_online_the_wall_clock_set_a_day_ahead_starts_no_new_day() {
    let mut h = harness();
    h.pass();
    // A document was verified in this run: the day is trusted time's (FR-56: a manual clock
    // change doesn't reset the budget).
    h.clock.jump_wall(chrono::TimeDelta::days(1));
    h.run_for(Duration::from_secs(120), Duration::from_secs(60));
    assert_eq!(
        h.agent.child_local_date(),
        NaiveDate::from_ymd_opt(2026, 11, 2)
    );
}

// ── CCb-3 (code counsel Batch 2): the agent declares the minor its fields need ─────────

#[test]
fn ccb3_every_ask_declares_the_minor_its_fields_need() {
    use crate::contract::Validate;
    let mut h = harness();
    h.pass();
    h.agent.ask(crate::family_requests::more_time(15, None));
    h.agent.ask(crate::family_requests::unblock_site(
        "scratch.mit.edu",
        None,
    ));
    let posts = h.server().request_posts.clone();
    assert_eq!(posts.len(), 2);
    for p in &posts {
        assert!(p["client_request_id"].is_string());
        assert_eq!(p["minor"], 1, "{p}");
        let typed: crate::api::DeviceRequestV1 = serde_json::from_value(p.clone()).unwrap();
        typed.validate().unwrap();
    }
}

#[test]
fn ok1001_the_list_the_rules_name_is_fetched_held_and_blocks_but_never_a_help_line() {
    let mut h = harness();
    h.server().social = Some((1, vec!["kidshelpphone.ca", "tiktok.com"]));
    h.pass();
    assert_eq!(
        h.agent.status().signed_lists,
        std::collections::BTreeMap::from([("social".to_owned(), 1)])
    );
    assert_eq!(h.agent.site_blocked_by("www.tiktok.com"), Some("social"));
    assert_eq!(h.agent.site_blocked_by("example.org"), None);
    // On the list, but a protected help line in the rules: never blocked (ADR-0012).
    assert_eq!(h.agent.site_blocked_by("kidshelpphone.ca"), None);
    // Held and current: not fetched again.
    let fetched = h.server().list_fetches.len();
    h.run_for(Duration::from_secs(600), Duration::from_secs(60));
    assert_eq!(h.server().list_fetches.len(), fetched);
}

#[test]
fn ok1001_a_new_list_version_in_the_heartbeat_is_fetched_without_a_rules_change() {
    let mut h = harness();
    h.server().social = Some((1, vec!["tiktok.com"]));
    h.pass();
    let revision = h.agent.applied_revision();
    {
        let mut s = h.server();
        s.social = Some((2, vec!["instagram.com", "tiktok.com"]));
        s.social_in_rules = false; // the rules don't change; only the heartbeat names v2
    }
    h.run_for(Duration::from_secs(180), Duration::from_secs(60));
    assert_eq!(h.agent.applied_revision(), revision);
    assert_eq!(h.agent.lists().held("social"), Some(2));
    assert_eq!(
        h.server().list_fetches.last().map(String::as_str),
        Some("version=1")
    );
    assert_eq!(h.agent.site_blocked_by("instagram.com"), Some("social"));
}

#[test]
fn ok1001_a_refused_list_keeps_the_one_held_and_backs_off() {
    let mut h = harness();
    h.server().social = Some((1, vec!["tiktok.com"]));
    h.pass();
    // v2 arrives unsorted: refused; v1 stays in force.
    h.server().social = Some((2, vec!["tiktok.com", "instagram.com"]));
    h.run_for(Duration::from_secs(120), Duration::from_secs(60));
    assert_eq!(h.agent.lists().held("social"), Some(1));
    assert_eq!(h.agent.site_blocked_by("tiktok.com"), Some("social"));
    assert!(h
        .agent
        .status()
        .last_error
        .is_some_and(|e| e.starts_with("list_refused")));
    let tries = h.server().list_fetches.len();
    h.run_for(Duration::from_secs(30), Duration::from_secs(10));
    assert_eq!(
        h.server().list_fetches.len(),
        tries,
        "backs off instead of refetching at once"
    );
}

#[test]
fn ok1001_social_media_turned_off_blocks_nothing_from_the_list_held() {
    let mut h = harness();
    h.server().social = Some((1, vec!["tiktok.com"]));
    h.pass();
    assert_eq!(h.agent.site_blocked_by("tiktok.com"), Some("social"));
    {
        let mut s = h.server();
        s.social = None; // the parent turned social media off: block_social is false again
        s.revision += 1;
    }
    h.clock.advance(Duration::from_secs(60));
    h.agent.run_due();
    assert_eq!(h.agent.site_blocked_by("tiktok.com"), None);
}

#[test]
fn ok1001_a_target_the_server_no_longer_has_is_not_polled_in_a_loop() {
    let mut h = harness();
    {
        let mut s = h.server();
        s.social = Some((4, vec!["tiktok.com"]));
        s.social_rules_version = Some(5); // the rules name v5; the server's head is v4
    }
    h.pass();
    assert_eq!(h.agent.lists().held("social"), Some(4));
    let after_first = h.server().list_fetches.len();
    // Many passes of the loop (it runs about every 100 ms): at most one more request.
    for _ in 0..50 {
        h.clock.advance(Duration::from_millis(100));
        h.agent.run_due();
    }
    assert!(
        h.server().list_fetches.len() <= after_first + 1,
        "{:?}",
        h.server().list_fetches
    );
}

#[test]
fn ok203_a_rules_refresh_brings_what_the_parents_can_see_and_a_failure_keeps_the_last() {
    let mut h = harness();
    h.agent.refresh_now();
    let t = h.agent.status().transparency.expect("transparency");
    assert_eq!(t.adults[0].name, "Ana Moreno");
    h.server.lock().unwrap().transparency_fails = true;
    h.agent.refresh_now();
    let st = h.agent.status();
    assert_eq!(st.transparency, Some(t));
    assert_eq!(st.last_error, None);
}
