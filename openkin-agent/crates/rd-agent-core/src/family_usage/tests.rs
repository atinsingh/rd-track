//! OK-117: the minimal `usage.v1` producer, against a scripted `POST /v1/device/usage` on a
//! fake clock. The agent-level tests (tier from the signed document, the 5-minute cadence,
//! reconnect, revocation) are in `family_agent/tests.rs`.

use super::*;
use crate::clock::{Clock, FakeClock};
use crate::platform::{HttpResponse, TransportError};
use crate::testing::FakeTransport;
use chrono::TimeZone;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

fn t0() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 11, 2, 15, 0, 0).unwrap()
}

fn day(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
}

fn app(id: &str, name: &str) -> ForegroundAppInfo {
    ForegroundAppInfo {
        app_identifier: id.into(),
        app_name: name.into(),
    }
}

/// What the scripted usage route answers, in order; then 200 for everything.
#[derive(Default)]
struct Script {
    answers: Vec<(u16, Value)>,
    /// Answer 413 to any request with more than one day.
    too_large_over_one_day: bool,
}

fn serve(t: &FakeTransport, s: Arc<Mutex<Script>>) {
    t.set_handler(move |req| {
        let mut s = s.lock().unwrap();
        let body: Value = serde_json::from_slice(req.body.as_deref().unwrap_or(b"{}")).unwrap();
        let days = body["days"].as_array().map_or(0, Vec::len);
        if s.too_large_over_one_day && days > 1 {
            return Some(Ok(HttpResponse { headers: Vec::new(),
                status: 413,
                body: br#"{"error":{"code":"payload_too_large"}}"#.to_vec(),
            }));
        }
        let (status, b) = if s.answers.is_empty() {
            (
                200,
                json!({"accepted_days": days, "rejected_days": [], "rejected_items": [],
                       "stored": {"categories": 1, "apps": 0, "sites": 0, "videos": 0, "blocked": 0},
                       "server_time": "2026-11-02T15:00:00.000Z"}),
            )
        } else {
            s.answers.remove(0)
        };
        if status == 0 {
            return Some(Err(TransportError("connection refused".into())));
        }
        Some(Ok(HttpResponse { headers: Vec::new(),
            status,
            body: serde_json::to_vec(&b).unwrap(),
        }))
    });
}

struct H {
    clock: FakeClock,
    t: Arc<FakeTransport>,
    script: Arc<Mutex<Script>>,
    api: ApiClient,
    up: UsageUploader,
}

fn harness_with(store: UsageStore) -> H {
    let clock = FakeClock::new(t0());
    let t = FakeTransport::new();
    let script = Arc::new(Mutex::new(Script::default()));
    serve(&t, script.clone());
    let api = ApiClient::new("http://server.test", t.clone()).with_credential("cred");
    let up = UsageUploader::new(store, UsageConfig::default(), 7, clock.monotonic());
    H {
        clock,
        t,
        script,
        api,
        up,
    }
}

fn harness() -> H {
    harness_with(UsageStore::in_memory().unwrap())
}

impl H {
    /// `secs` seconds of `app` in the foreground on `date`, one sample a second.
    fn use_app(
        &mut self,
        date: &str,
        a: Option<&ForegroundAppInfo>,
        domain: Option<&str>,
        secs: u64,
    ) {
        for _ in 0..secs {
            self.clock.advance(Duration::from_secs(1));
            self.up.record(
                self.clock.monotonic(),
                Some(day(date)),
                a,
                domain,
                &Protected::default(),
            );
        }
    }
    fn upload(&mut self, today: &str, tier: Tier) -> UploadOutcome {
        self.up.upload(
            &self.api,
            self.clock.monotonic(),
            day(today),
            tier,
            &CategoryMap::default(),
            self.clock.wall(),
        )
    }
    fn bodies(&self) -> Vec<Value> {
        self.t
            .requests_to("/v1/device/usage")
            .iter()
            .map(|r| serde_json::from_slice(r.body.as_ref().unwrap()).unwrap())
            .collect()
    }
    fn answer(&self, status: u16, body: Value) {
        self.script.lock().unwrap().answers.push((status, body));
    }
}

// ── AC1: per-app minutes, total and categories, every day not yet acknowledged ────────────

#[test]
fn ac1_a_detail_tier_day_carries_the_total_categories_apps_and_sites() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    let chrome = app("com.google.Chrome", "Google Chrome");
    h.use_app("2026-11-02", Some(&mc), None, 10 * 60);
    h.use_app("2026-11-02", Some(&chrome), Some("Roblox.com"), 4 * 60);
    h.use_app("2026-11-02", None, None, 600); // locked screen: not screen time
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Sent);
    let b = &h.bodies()[0];
    assert_eq!(b["schema"], "usage.v1");
    assert_eq!(b["minor"], 0);
    assert_eq!(b["seq"], 1);
    let d = &b["days"][0];
    assert_eq!(d["local_date"], "2026-11-02");
    assert_eq!(d["total_minutes"], 14);
    assert_eq!(
        d["categories"],
        json!([{"category": "other", "minutes": 14}])
    );
    assert_eq!(
        d["apps"],
        json!([
            {"app_id": "com.mojang.minecraft", "name": "Minecraft", "minutes": 10},
            {"app_id": "com.google.chrome", "name": "Google Chrome", "minutes": 4}
        ])
    );
    assert_eq!(
        d["sites"],
        json!([{"domain": "roblox.com", "minutes": 4, "visits": 1}])
    );
    for never in ["videos", "blocked", "url", "title"] {
        assert!(d.get(never).is_none(), "{never}");
    }
    // What was sent is what the contract takes.
    let parsed: UsageV1 = serde_json::from_value(b.clone()).unwrap();
    parsed.validate().unwrap();
}

#[test]
fn ac1_every_unacknowledged_day_up_to_8_days_back_and_nothing_twice() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    for d in [
        "2026-10-24",
        "2026-10-25",
        "2026-10-31",
        "2026-11-01",
        "2026-11-02",
    ] {
        h.use_app(d, Some(&mc), None, 120);
    }
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Sent);
    let dates: Vec<String> = h.bodies()[0]["days"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["local_date"].as_str().unwrap().to_owned())
        .collect();
    // 2026-10-24 is 9 days back: out of the window and pruned.
    assert_eq!(
        dates,
        ["2026-10-25", "2026-10-31", "2026-11-01", "2026-11-02"]
    );
    // Acknowledged: nothing to send until more use.
    h.clock.advance(Duration::from_secs(301));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Nothing);
    h.use_app("2026-11-02", Some(&mc), None, 60);
    h.clock.advance(Duration::from_secs(301));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Sent);
    let b = h.bodies();
    assert_eq!(b.len(), 2);
    assert_eq!(b[1]["days"].as_array().unwrap().len(), 1);
    assert_eq!(
        b[1]["days"][0]["total_minutes"], 3,
        "the whole day, not the delta"
    );
    assert_eq!(b[1]["seq"], 2);
}

#[test]
fn ac1_protected_apps_and_sites_are_never_counted_nor_sent() {
    let mut h = harness();
    let chrome = app("com.google.chrome", "Google Chrome");
    let line = app("ca.kidshelpphone.app", "Kids Help Phone");
    let p = Protected {
        domains: vec!["kidshelpphone.ca".into()],
        apps: vec!["ca.kidshelpphone.app".into()],
    };
    for _ in 0..300 {
        h.clock.advance(Duration::from_secs(1));
        h.up.record(
            h.clock.monotonic(),
            Some(day("2026-11-02")),
            Some(&chrome),
            Some("www.kidshelpphone.ca"),
            &p,
        );
    }
    for _ in 0..300 {
        h.clock.advance(Duration::from_secs(1));
        h.up.record(
            h.clock.monotonic(),
            Some(day("2026-11-02")),
            Some(&line),
            None,
            &p,
        );
    }
    for _ in 0..120 {
        h.clock.advance(Duration::from_secs(1));
        h.up.record(
            h.clock.monotonic(),
            Some(day("2026-11-02")),
            Some(&chrome),
            Some("scratch.mit.edu"),
            &p,
        );
    }
    h.upload("2026-11-02", Tier::Detail);
    let b = h.bodies()[0].to_string();
    assert!(!b.contains("kidshelpphone"), "{b}");
    assert!(!b.contains("Kids Help"), "{b}");
    assert_eq!(
        h.bodies()[0]["days"][0]["total_minutes"],
        2,
        "protected time excluded"
    );
}

#[test]
fn ac1_a_long_gap_between_samples_is_not_screen_time() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    h.use_app("2026-11-02", Some(&mc), None, 60);
    // Asleep for an hour: the next sample credits nothing for the gap.
    h.clock.advance(Duration::from_secs(3600));
    h.use_app("2026-11-02", Some(&mc), None, 60);
    h.upload("2026-11-02", Tier::Detail);
    assert_eq!(h.bodies()[0]["days"][0]["total_minutes"], 2);
}

// ── AC2: the category tier sends no app, site or video keys ──────────────────────────────

#[test]
fn ac2_a_teen_payload_has_categories_only_and_no_app_names() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    let chrome = app("com.google.chrome", "Google Chrome");
    h.use_app("2026-11-02", Some(&mc), None, 600);
    h.use_app("2026-11-02", Some(&chrome), Some("roblox.com"), 300);
    h.upload("2026-11-02", Tier::Category);
    let b = &h.bodies()[0];
    let d = &b["days"][0];
    assert_eq!(d["total_minutes"], 15);
    assert_eq!(
        d["categories"],
        json!([{"category": "other", "minutes": 15}])
    );
    for key in ["apps", "sites", "videos", "blocked", "limit_events"] {
        assert!(d.get(key).is_none(), "{key} in a category-tier payload");
    }
    let raw = b.to_string();
    for s in ["Minecraft", "mojang", "chrome", "roblox"] {
        assert!(
            !raw.to_lowercase().contains(&s.to_lowercase()),
            "{s} in {raw}"
        );
    }
}

#[test]
fn ac2_categories_come_from_the_category_map_when_one_is_held() {
    let mut h = harness();
    h.use_app(
        "2026-11-02",
        Some(&app("com.mojang.minecraft", "Minecraft")),
        None,
        600,
    );
    h.use_app(
        "2026-11-02",
        Some(&app("org.scratch", "Scratch")),
        None,
        300,
    );
    h.use_app(
        "2026-11-02",
        Some(&app("com.example.unknown", "Unknown")),
        None,
        120,
    );
    let mut map = CategoryMap::default();
    map.insert_app("com.mojang.minecraft", Category::Games);
    map.insert_app("org.scratch", Category::Creativity);
    h.up.upload(
        &h.api,
        h.clock.monotonic(),
        day("2026-11-02"),
        Tier::Category,
        &map,
        h.clock.wall(),
    );
    assert_eq!(
        h.bodies()[0]["days"][0]["categories"],
        json!([
            {"category": "games", "minutes": 10},
            {"category": "creativity", "minutes": 5},
            {"category": "other", "minutes": 2}
        ])
    );
}

// ── AC3: error classes, seq, rejected days, split ─────────────────────────────────────────

#[test]
fn ac3_seq_is_persisted_in_the_data_directory_and_raised_on_every_upload() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("usage.sqlite");
    let mc = app("com.mojang.minecraft", "Minecraft");
    {
        let mut h = harness_with(UsageStore::open(&path).unwrap());
        h.use_app("2026-11-02", Some(&mc), None, 60);
        h.upload("2026-11-02", Tier::Detail);
        h.use_app("2026-11-02", Some(&mc), None, 60);
        h.clock.advance(Duration::from_secs(301));
        h.upload("2026-11-02", Tier::Detail);
        assert_eq!(h.bodies()[1]["seq"], 2);
    }
    // A restart: the next seq is above the last one sent, and the day's minutes survived.
    let mut h = harness_with(UsageStore::open(&path).unwrap());
    h.use_app("2026-11-02", Some(&mc), None, 60);
    h.upload("2026-11-02", Tier::Detail);
    let b = &h.bodies()[0];
    assert_eq!(b["seq"], 3);
    assert_eq!(b["days"][0]["total_minutes"], 3);
}

#[test]
fn ac3_rejected_days_are_dropped_and_rejected_items_leave_the_day_acknowledged() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    h.use_app("2026-11-01", Some(&mc), None, 60);
    h.use_app("2026-11-02", Some(&mc), None, 60);
    h.answer(
        200,
        json!({"accepted_days": 1, "rejected_days": [{"local_date": "2026-11-01", "code": "date_window"}],
               "rejected_items": [{"path": "days.1.apps.0", "code": "invalid_item"}],
               "stored": {"categories": 1, "apps": 0, "sites": 0, "videos": 0, "blocked": 0},
               "server_time": "2026-11-02T15:00:00.000Z"}),
    );
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Sent);
    // More use on the rejected day: it is never sent again.
    h.use_app("2026-11-01", Some(&mc), None, 60);
    h.clock.advance(Duration::from_secs(301));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Nothing);
    let st = h.up.status();
    assert_eq!(st.rejected_days, 1);
    assert_eq!(st.rejected_items, 1);
}

#[test]
fn ac3_a_400_drops_the_day_and_it_is_tried_at_most_3_times() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    for _ in 0..5 {
        h.answer(400, json!({"error": {"code": "validation_failed"}}));
    }
    let mut sent = 0;
    for _ in 0..5 {
        h.use_app("2026-11-02", Some(&mc), None, 60);
        h.clock.advance(Duration::from_secs(301));
        if h.upload("2026-11-02", Tier::Detail) != UploadOutcome::Nothing {
            sent += 1;
        }
        // The same snapshot is not resent after a 400 (it would fail the same way).
        assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Nothing);
    }
    assert_eq!(sent, 3, "max 3 attempts for a day");
    assert_eq!(h.bodies().len(), 3);
}

#[test]
fn ac3_a_413_splits_into_one_day_per_request_and_a_single_day_413_is_dropped() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    for d in ["2026-10-31", "2026-11-01", "2026-11-02"] {
        h.use_app(d, Some(&mc), None, 60);
    }
    h.script.lock().unwrap().too_large_over_one_day = true;
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Split);
    // One day per request, one request a minute (the usage limit is 1/min per credential).
    for _ in 0..3 {
        h.clock.advance(Duration::from_secs(61));
        assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Sent);
    }
    let b = h.bodies();
    assert_eq!(b.len(), 4);
    for r in &b[1..] {
        assert_eq!(r["days"].as_array().unwrap().len(), 1);
    }
    // A single day still too large: dropped, not retried.
    h.script.lock().unwrap().too_large_over_one_day = false;
    h.answer(413, json!({"error": {"code": "payload_too_large"}}));
    h.use_app("2026-11-02", Some(&mc), None, 60);
    h.clock.advance(Duration::from_secs(301));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Dropped);
    h.clock.advance(Duration::from_secs(301));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Nothing);
}

// ── AC4: offline, the days wait in the SQLite store and go on reconnect ──────────────────

#[test]
fn ac4_offline_days_wait_in_the_store_and_go_on_reconnect() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    h.use_app("2026-11-02", Some(&mc), None, 120);
    h.answer(0, json!(null)); // connection refused
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Retry);
    assert!(!h.up.due(h.clock.monotonic()), "backing off");
    // Back online (a heartbeat or long-poll reached the server): sent at once.
    h.up.reconnected(h.clock.monotonic());
    assert!(h.up.due(h.clock.monotonic()));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Sent);
    assert_eq!(h.bodies().last().unwrap()["days"][0]["total_minutes"], 2);
}

// ── AC5: error states ─────────────────────────────────────────────────────────────────────

#[test]
fn ac5_device_revoked_stops_uploads_and_clears_the_store() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    h.use_app("2026-11-02", Some(&mc), None, 120);
    h.answer(401, json!({"error": {"code": "device_revoked"}}));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Revoked);
    assert_eq!(h.up.status().pending_days, 0, "the outbox is cleared");
    h.use_app("2026-11-02", Some(&mc), None, 120);
    h.clock.advance(Duration::from_secs(3600));
    assert!(!h.up.due(h.clock.monotonic()));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Nothing);
    assert_eq!(h.bodies().len(), 1);
}

#[test]
fn ac5_consent_required_holds_the_days_until_the_next_200() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    h.use_app("2026-11-02", Some(&mc), None, 120);
    h.answer(403, json!({"error": {"code": "consent_required"}}));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Held);
    h.clock.advance(Duration::from_secs(3600));
    assert!(
        !h.up.due(h.clock.monotonic()),
        "held, not retried on a timer"
    );
    assert_eq!(h.up.status().pending_days, 1, "kept");
    // The next 200 (a heartbeat): uploads resume at once.
    h.up.heartbeat_ok(h.clock.monotonic());
    assert!(h.up.due(h.clock.monotonic()));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Sent);
    assert_eq!(h.up.status().pending_days, 0);
}

#[test]
fn ac5_5xx_and_timeouts_back_off_from_30_s_to_15_min_with_jitter() {
    let mut waits = Vec::new();
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    h.use_app("2026-11-02", Some(&mc), None, 60);
    for i in 0..10 {
        h.answer(
            if i % 2 == 0 { 503 } else { 0 },
            json!({"error": {"code": "service_unavailable"}}),
        );
        h.clock.advance(Duration::from_secs(1));
        while !h.up.due(h.clock.monotonic()) {
            h.clock.advance(Duration::from_secs(1));
        }
        let start = h.clock.monotonic();
        assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Retry);
        let mut w = 0u64;
        while !h.up.due(h.clock.monotonic()) {
            h.clock.advance(Duration::from_secs(1));
            w += 1;
        }
        let _ = start;
        waits.push(w);
    }
    // First wait about 30 s, each one longer until the 15-minute cap, jittered.
    assert!((24..=36).contains(&waits[0]), "{waits:?}");
    assert!(waits[2] > waits[0], "{waits:?}");
    for w in &waits {
        assert!(*w <= 15 * 60, "{waits:?}");
    }
    assert!(waits[9] >= 12 * 60, "{waits:?}");
    // A 200 resets the backoff.
    h.clock.advance(Duration::from_secs(15 * 60));
    assert_eq!(h.upload("2026-11-02", Tier::Detail), UploadOutcome::Sent);
    assert!(!h.up.due(h.clock.monotonic()));
    h.clock.advance(Duration::from_secs(300));
    assert!(h.up.due(h.clock.monotonic()), "back to every 5 minutes");
}

#[test]
fn the_jitter_varies_between_devices() {
    let mut first = std::collections::BTreeSet::new();
    for seed in 0..8 {
        let clock = FakeClock::new(t0());
        let t = FakeTransport::new();
        t.set_handler(|_| {
            Some(Ok(HttpResponse {
                headers: Vec::new(),
                status: 503,
                body: vec![],
            }))
        });
        let api = ApiClient::new("http://server.test", t.clone()).with_credential("cred");
        let mut up = UsageUploader::new(
            UsageStore::in_memory().unwrap(),
            UsageConfig::default(),
            seed,
            clock.monotonic(),
        );
        for _ in 0..60 {
            clock.advance(Duration::from_secs(1));
            up.record(
                clock.monotonic(),
                Some(day("2026-11-02")),
                Some(&app("a.b", "A")),
                None,
                &Protected::default(),
            );
        }
        up.upload(
            &api,
            clock.monotonic(),
            day("2026-11-02"),
            Tier::Detail,
            &CategoryMap::default(),
            clock.wall(),
        );
        let mut w = 0;
        while !up.due(clock.monotonic()) {
            clock.advance(Duration::from_secs(1));
            w += 1;
        }
        first.insert(w);
    }
    assert!(first.len() > 1, "{first:?}");
}

#[test]
fn the_seq_never_goes_back_even_when_an_upload_fails() {
    let mut h = harness();
    let mc = app("com.mojang.minecraft", "Minecraft");
    h.use_app("2026-11-02", Some(&mc), None, 60);
    h.answer(503, json!({}));
    h.upload("2026-11-02", Tier::Detail);
    h.clock.advance(Duration::from_secs(60));
    h.up.reconnected(h.clock.monotonic());
    h.upload("2026-11-02", Tier::Detail);
    let b = h.bodies();
    assert_eq!(b[0]["seq"], 1);
    assert_eq!(b[1]["seq"], 2);
}
