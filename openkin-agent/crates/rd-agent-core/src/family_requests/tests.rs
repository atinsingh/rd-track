//! OK-125: asking for more time, the offline queue and reading the answer, against a scripted
//! server ([`FakeTransport`]). The loop's side (sync wake, signed bonus) is in
//! `family_agent/tests.rs`; over real HTTP in `crates/rd-agent/tests/family_sync.rs`.

use super::*;
use crate::platform::{HttpRequest, HttpResponse, TransportError};
use crate::testing::FakeTransport;
use chrono::TimeZone;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

fn t0() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 11, 2, 19, 0, 0).unwrap()
}

const REQ_ID: &str = "11111111-2222-4333-8444-555555555555";
const CHILD: &str = "00000000-0000-4000-8000-0000000000bb";

/// The scripted server.
#[derive(Default)]
struct Srv {
    offline: bool,
    /// The next answers of `POST /v1/device/requests` (then 201).
    post_answers: Vec<(u16, Value)>,
    /// What `GET /v1/device/requests` lists, and its ETag.
    items: Vec<Value>,
    etag: String,
}

fn created() -> Value {
    json!({"id": REQ_ID, "kind": "more_time", "status": "open", "minutes": 15,
           "created_at": "2026-11-02T19:00:00.000Z", "expires_at": "2026-11-03T05:00:00.000Z"})
}

fn item(status: &str, extra: Value) -> Value {
    let mut v = json!({"id": REQ_ID, "child_id": CHILD, "kind": "more_time", "minutes": 15,
        "note": "Finishing my build", "status": status,
        "created_at": "2026-11-02T19:00:00.000Z", "expires_at": "2026-11-03T05:00:00.000Z"});
    if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
        for (k, x) in e {
            o.insert(k.clone(), x.clone());
        }
    }
    v
}

fn approved() -> Value {
    item(
        "approved",
        json!({"answer": {"decision": "approve", "minutes": 15}, "note_from_parent": "Then dinner!",
               "answered_by_name": "Ana", "answered_at": "2026-11-02T19:02:00.000Z"}),
    )
}

fn resp(status: u16, body: &Value, etag: Option<&str>) -> Result<HttpResponse, TransportError> {
    Ok(HttpResponse {
        status,
        body: if status == 304 {
            vec![]
        } else {
            serde_json::to_vec(body).unwrap()
        },
        headers: etag
            .map(|e| vec![("etag".to_owned(), e.to_owned())])
            .unwrap_or_default(),
    })
}

fn serve(t: &FakeTransport, s: Arc<Mutex<Srv>>) {
    t.set_handler(move |req: &HttpRequest| {
        let mut s = s.lock().unwrap();
        if s.offline {
            return Some(Err(TransportError("connection refused".into())));
        }
        if req.url.ends_with("/v1/device/requests") && req.method == crate::platform::Method::Post {
            if !s.post_answers.is_empty() {
                let (status, b) = s.post_answers.remove(0);
                return Some(resp(status, &b, None));
            }
            return Some(resp(201, &created(), None));
        }
        if req.url.ends_with("/v1/device/requests") {
            let inm = req
                .headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case("if-none-match"))
                .map(|(_, v)| v.clone());
            let etag = s.etag.clone();
            if !etag.is_empty() && inm.as_deref() == Some(etag.as_str()) {
                return Some(resp(304, &Value::Null, Some(&etag)));
            }
            return Some(resp(200, &json!({"items": s.items}), Some(&etag)));
        }
        Some(resp(404, &json!({"error": {"code": "not_found"}}), None))
    });
}

fn setup() -> (ApiClient, Arc<FakeTransport>, Arc<Mutex<Srv>>) {
    let t = FakeTransport::new();
    let s = Arc::new(Mutex::new(Srv::default()));
    serve(&t, s.clone());
    let api = ApiClient::new("http://server.test", t.clone()).with_credential("cred");
    (api, t, s)
}

fn posts(t: &FakeTransport) -> Vec<Value> {
    t.requests()
        .iter()
        .filter(|r| {
            r.url.ends_with("/v1/device/requests") && r.method == crate::platform::Method::Post
        })
        .map(|r| serde_json::from_slice(r.body.as_deref().unwrap()).unwrap())
        .collect()
}

/// The body without its `client_request_id` (D2), which must be a UUID.
fn without_id(body: &Value) -> Value {
    let mut b = body.clone();
    let id = b
        .as_object_mut()
        .and_then(|o| o.remove("client_request_id"))
        .expect("a client_request_id");
    uuid::Uuid::parse_str(id.as_str().unwrap()).unwrap();
    b
}

#[test]
fn ac1_asking_posts_device_request_v1_and_says_asked() {
    let (api, t, _) = setup();
    let mut store = RequestStore::in_memory().unwrap();
    let out = ask(
        &api,
        &mut store,
        &more_time(15, Some("Finishing my build")),
        Some(true),
        t0(),
    );
    assert!(
        matches!(&out, AskOutcome::Sent(c) if c.minutes == Some(15)),
        "{out:?}"
    );
    assert_eq!(out.message(Lang::En), "Asked. Your parent will see it now.");
    let p = posts(&t);
    assert_eq!(p.len(), 1);
    assert_eq!(
        without_id(&p[0]),
        json!({"schema": "device-request.v1", "minor": 1, "kind": "more_time", "minutes": 15, "note": "Finishing my build"})
    );
    // The body is one the contract takes.
    let body: DeviceRequestV1 = serde_json::from_value(p[0].clone()).unwrap();
    crate::contract::Validate::validate(&body).unwrap();
    assert_eq!(store.pending_count().unwrap(), 0);
    assert_eq!(store.last_ask().unwrap().unwrap().code, "sent");
}

#[test]
fn ac1_an_unblock_request_names_the_site_only() {
    let (api, t, _) = setup();
    let mut store = RequestStore::in_memory().unwrap();
    ask(
        &api,
        &mut store,
        &unblock_site("scratch.mit.edu", None),
        Some(true),
        t0(),
    );
    assert_eq!(
        without_id(&posts(&t)[0]),
        json!({"schema": "device-request.v1", "minor": 1, "kind": "unblock_site", "target": "scratch.mit.edu"})
    );
}

#[test]
fn ok163b_a_removal_request_carries_the_note_only() {
    let (api, t, _) = setup();
    let mut store = RequestStore::in_memory().unwrap();
    let body = crate::family_requests::removal(Some("  For the exam software "));
    crate::contract::Validate::validate(&body).unwrap();
    ask(&api, &mut store, &body, Some(true), t0());
    assert_eq!(
        without_id(&posts(&t)[0]),
        json!({"schema": "device-request.v1", "minor": 1, "kind": "removal", "note": "For the exam software"})
    );
    // Minutes or a target on a removal request are refused by the contract (never sent).
    let mut bad = crate::family_requests::removal(None);
    bad.minutes = Some(15);
    assert!(crate::contract::Validate::validate(&bad).is_err());
    let mut bad = crate::family_requests::removal(None);
    bad.target = Some("example.com".into());
    assert!(crate::contract::Validate::validate(&bad).is_err());
}

#[test]
fn a_request_the_contract_refuses_is_never_sent() {
    let (api, t, _) = setup();
    let mut store = RequestStore::in_memory().unwrap();
    assert_eq!(
        ask(&api, &mut store, &more_time(20, None), Some(true), t0()),
        AskOutcome::Invalid
    );
    let long = "x".repeat(141);
    assert_eq!(
        ask(
            &api,
            &mut store,
            &more_time(15, Some(&long)),
            Some(true),
            t0()
        ),
        AskOutcome::Invalid
    );
    assert!(posts(&t).is_empty());
    assert_eq!(store.pending_count().unwrap(), 0);
}

#[test]
fn ac4_ac6_the_servers_refusals_have_their_own_words_and_are_never_queued() {
    let cases: [(u16, &str, AskOutcome, &str); 5] = [
        (
            409,
            "request_open",
            AskOutcome::AlreadyOpen,
            "You already asked. Your parent will answer soon.",
        ),
        (
            429,
            "rate_limited",
            AskOutcome::RateLimited,
            "You've asked a lot today. Talk to your parent.",
        ),
        (
            403,
            "requests_disabled",
            AskOutcome::Disabled,
            "Talk to your parent about more time.",
        ),
        (
            422,
            "protected_resource",
            AskOutcome::ProtectedTarget,
            "This site is always available. There's nothing to ask.",
        ),
        (
            403,
            "consent_required",
            AskOutcome::ConsentRequired,
            "Your parent needs to finish setting up Clearkin first.",
        ),
    ];
    for (status, code, want, words) in cases {
        let (api, _, s) = setup();
        s.lock()
            .unwrap()
            .post_answers
            .push((status, json!({"error": {"code": code, "message": "x"}})));
        let mut store = RequestStore::in_memory().unwrap();
        let out = ask(&api, &mut store, &more_time(15, None), Some(true), t0());
        assert_eq!(out, want, "{status} {code}");
        assert_eq!(out.message(Lang::En), words);
        assert_eq!(store.pending_count().unwrap(), 0, "{code} is not queued");
        assert_eq!(store.last_ask().unwrap().unwrap().code, code);
    }
}

#[test]
fn ac4_the_signed_allow_requests_off_answers_without_asking_the_server() {
    let (api, t, _) = setup();
    let mut store = RequestStore::in_memory().unwrap();
    let out = ask(&api, &mut store, &more_time(15, None), Some(false), t0());
    assert_eq!(out, AskOutcome::Disabled);
    assert!(t.requests().is_empty());
}

#[test]
fn ac3_offline_the_request_is_kept_on_disk_and_sent_when_back_online() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("requests.sqlite");
    let (api, t, s) = setup();
    s.lock().unwrap().offline = true;
    let mut store = RequestStore::open(&path).unwrap();
    let out = ask(
        &api,
        &mut store,
        &more_time(30, Some("Last level")),
        Some(true),
        t0(),
    );
    assert_eq!(out, AskOutcome::Queued);
    assert_eq!(
        out.message(Lang::En),
        "You're offline. Your rules still apply. Your request will be sent when you're back online."
    );
    // A second time request while one waits: already asked, nothing more queued.
    assert_eq!(
        ask(&api, &mut store, &more_time(15, None), Some(true), t0()),
        AskOutcome::AlreadyOpen
    );
    drop(store);

    // The agent restarts: the request is still there, and goes when the server is back.
    let store = RequestStore::open(&path).unwrap();
    assert_eq!(store.pending_count().unwrap(), 1);
    let mut desk = RequestDesk::new(store, Duration::ZERO);
    let r = desk.run_due(&api, Duration::from_secs(1), t0(), None);
    assert_eq!(r.reached, Some(false));
    assert_eq!(desk.status(Lang::En).pending, 1);
    assert_eq!(
        desk.status(Lang::En).message.as_deref(),
        Some("You're offline. Your rules still apply. Your request will be sent when you're back online.")
    );
    s.lock().unwrap().offline = false;
    desk.reconnected(Duration::from_secs(2));
    let r = desk.run_due(&api, Duration::from_secs(2), t0(), None);
    assert_eq!(r.reached, Some(true));
    let p = posts(&t);
    assert_eq!(p.last().unwrap()["minutes"], 30);
    assert_eq!(p.last().unwrap()["note"], "Last level");
    assert_eq!(desk.status(Lang::En).pending, 0);
    assert_eq!(desk.status(Lang::En).last_ask.unwrap().code, "sent");
}

#[test]
fn ac3_the_queue_backs_off_while_the_server_is_away() {
    let (api, t, s) = setup();
    s.lock().unwrap().offline = true;
    let mut store = RequestStore::in_memory().unwrap();
    store.enqueue(&more_time(15, None), t0()).unwrap();
    let mut desk = RequestDesk::new(store, Duration::ZERO);
    let mut mono = Duration::ZERO;
    for _ in 0..600 {
        mono += Duration::from_secs(1);
        desk.run_due(&api, mono, t0(), None);
    }
    // Ten minutes offline: a handful of tries, not one a second (posts and reads together).
    let n = t.requests().len();
    assert!((2..=40).contains(&n), "{n} calls in 10 minutes");
}

#[test]
fn ac3_a_queued_request_is_kept_7_days_then_dropped() {
    let mut store = RequestStore::in_memory().unwrap();
    store.enqueue(&more_time(15, None), t0()).unwrap();
    assert_eq!(
        store
            .prune(t0() + chrono::TimeDelta::days(7) - chrono::TimeDelta::seconds(1))
            .unwrap(),
        0
    );
    assert_eq!(store.pending_count().unwrap(), 1);
    assert_eq!(
        store
            .prune(t0() + chrono::TimeDelta::days(7) + chrono::TimeDelta::seconds(1))
            .unwrap(),
        1
    );
    assert_eq!(store.pending_count().unwrap(), 0);
}

#[test]
fn ac3_a_queued_request_the_server_refuses_on_reconnect_is_dropped_with_its_words() {
    let (api, _, s) = setup();
    s.lock()
        .unwrap()
        .post_answers
        .push((409, json!({"error": {"code": "request_open"}})));
    let mut store = RequestStore::in_memory().unwrap();
    store.enqueue(&more_time(15, None), t0()).unwrap();
    let mut desk = RequestDesk::new(store, Duration::ZERO);
    desk.run_due(&api, Duration::from_secs(1), t0(), None);
    let st = desk.status(Lang::En);
    assert_eq!(st.pending, 0);
    assert_eq!(st.last_ask.unwrap().code, "request_open");
}

#[test]
fn ac2_the_answer_is_read_with_the_etag_and_a_304_keeps_it() {
    let (api, t, s) = setup();
    {
        let mut s = s.lock().unwrap();
        s.items = vec![approved()];
        s.etag = "\"abc\"".into();
    }
    let mut desk = RequestDesk::new(RequestStore::in_memory().unwrap(), Duration::ZERO);
    desk.run_due(&api, Duration::from_secs(1), t0(), None);
    let st = desk.status(Lang::En);
    let latest = st.latest.clone().unwrap();
    assert_eq!(latest.status, RequestStatus::Approved);
    assert_eq!(latest.message, "Your parent said yes: +15 min");
    assert_eq!(latest.detail.as_deref(), Some("+15 min from Ana"));
    assert_eq!(st.message.as_deref(), Some("Your parent said yes: +15 min"));

    // A sync wake: the read sends the ETag back; the 304 keeps what was shown.
    desk.wake();
    desk.run_due(&api, Duration::from_secs(2), t0(), None);
    let gets: Vec<_> = t
        .requests()
        .into_iter()
        .filter(|r| {
            r.url.ends_with("/v1/device/requests") && r.method == crate::platform::Method::Get
        })
        .collect();
    assert_eq!(gets.len(), 2);
    assert!(!gets[0].headers.iter().any(|(k, _)| k == "if-none-match"));
    assert!(gets[1]
        .headers
        .iter()
        .any(|(k, v)| k == "if-none-match" && v == "\"abc\""));
    assert_eq!(
        desk.status(Lang::En).latest.unwrap().detail.as_deref(),
        Some("+15 min from Ana")
    );

    // Without a wake, nothing is read again before the minute is up.
    desk.run_due(&api, Duration::from_secs(30), t0(), None);
    assert_eq!(t.requests_to("/v1/device/requests").len(), 2);
    desk.run_due(&api, Duration::from_secs(63), t0(), None);
    assert_eq!(t.requests_to("/v1/device/requests").len(), 3);
}

#[test]
fn ac2_the_list_survives_a_restart_with_its_etag() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("requests.sqlite");
    let (api, t, s) = setup();
    {
        let mut s = s.lock().unwrap();
        s.items = vec![approved()];
        s.etag = "\"abc\"".into();
    }
    let mut desk = RequestDesk::new(RequestStore::open(&path).unwrap(), Duration::ZERO);
    desk.run_due(&api, Duration::from_secs(1), t0(), None);
    drop(desk);
    let mut desk = RequestDesk::new(RequestStore::open(&path).unwrap(), Duration::ZERO);
    assert_eq!(
        desk.status(Lang::En).latest.unwrap().status,
        RequestStatus::Approved
    );
    desk.run_due(&api, Duration::from_secs(1), t0(), None);
    let last = t.requests().pop().unwrap();
    assert!(last
        .headers
        .iter()
        .any(|(k, v)| k == "if-none-match" && v == "\"abc\""));
}

#[test]
fn ac2_not_now_shows_the_parents_note_and_an_expired_request_says_so() {
    let lang = Lang::En;
    let nn = item(
        "not_now",
        json!({"answer": {"decision": "not_now"}, "note_from_parent": "Dinner first",
               "answered_by_name": "Ana", "answered_at": "2026-11-02T19:02:00.000Z"}),
    );
    let a = answer_status(&serde_json::from_value(nn).unwrap(), lang);
    assert_eq!(a.message, "Not now");
    assert_eq!(a.detail.as_deref(), Some("Dinner first"));
    let ex = answer_status(
        &serde_json::from_value(item("expired", json!({}))).unwrap(),
        lang,
    );
    assert_eq!(ex.message, "Your parent didn't answer in time.");
    let open = answer_status(
        &serde_json::from_value(item("open", json!({}))).unwrap(),
        lang,
    );
    assert_eq!(open.message, "Asked. Your parent will see it now.");
    let site = json!({"id": REQ_ID, "child_id": CHILD, "kind": "unblock_site", "target": "scratch.mit.edu",
        "status": "approved", "answer": {"decision": "approve"}, "answered_by_name": "Marc",
        "created_at": "2026-11-02T19:00:00.000Z", "expires_at": "2026-11-03T05:00:00.000Z"});
    let s = answer_status(&serde_json::from_value(site).unwrap(), lang);
    assert_eq!(
        s.message,
        "Your parent said yes: scratch.mit.edu is allowed now."
    );
}

#[test]
fn another_process_asking_is_noticed_and_the_answers_are_read() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("requests.sqlite");
    let (api, t, _) = setup();
    let mut desk = RequestDesk::new(RequestStore::open(&path).unwrap(), Duration::ZERO);
    desk.run_due(&api, Duration::from_secs(1), t0(), None);
    assert_eq!(t.requests_to("/v1/device/requests").len(), 1);
    // `rd-agent ask` in another process.
    let mut other = RequestStore::open(&path).unwrap();
    ask(&api, &mut other, &more_time(15, None), Some(true), t0());
    desk.run_due(&api, Duration::from_secs(3), t0(), None);
    assert_eq!(desk.status(Lang::En).last_ask.unwrap().code, "sent");
    let gets = t
        .requests()
        .into_iter()
        .filter(|r| {
            r.url.ends_with("/v1/device/requests") && r.method == crate::platform::Method::Get
        })
        .count();
    assert_eq!(
        gets, 2,
        "the answers were read again after the ask, before the minute"
    );
}

#[test]
fn the_budget_comes_from_the_signed_rules_and_the_bonus_for_today_only() {
    let rules: FamilyRules = serde_json::from_value(json!({
        "daily_budget": {"mon": 60, "tue": 60, "wed": 60, "thu": 60, "fri": 90, "sat": null, "sun": 120},
        "routines": [], "blocked_apps": [], "always_allowed_apps": [], "app_limits": [],
        "web": {"block_adult": true, "safe_search": true, "blocked_domains": [], "allowed_domains": []},
        "pause_until": null, "allow_requests": true
    }))
    .unwrap();
    let monday = NaiveDate::from_ymd_opt(2026, 11, 2).unwrap();
    let doc = |bonus_date: &str, minutes: u32| -> FamilyRulesDocument {
        serde_json::from_value(json!({
            "type": "family-rules", "schema": "family-rules.v1", "device_id": "d", "revision": 1,
            "issued_at": "2026-11-02T12:00:00Z", "not_after": "2026-11-10T12:00:00Z",
            "server_time": "2026-11-02T12:00:00Z", "lifecycle": {"state": "active"},
            "bonus": {"local_date": bonus_date, "minutes": minutes}
        }))
        .unwrap()
    };
    let b = budget_for(&rules, Some(&doc("2026-11-02", 15)), monday, Some(50));
    assert_eq!(b.daily_minutes, Some(60));
    assert_eq!(b.bonus_minutes, 15);
    assert_eq!(b.effective_budget, Some(75));
    assert_eq!(b.time_left_minutes, Some(25));
    // Yesterday's bonus adds nothing today.
    let b = budget_for(&rules, Some(&doc("2026-11-01", 15)), monday, Some(80));
    assert_eq!(
        (b.bonus_minutes, b.effective_budget, b.time_left_minutes),
        (0, Some(60), Some(0))
    );
    // No limit on Saturday: nothing to add to.
    let sat = NaiveDate::from_ymd_opt(2026, 11, 7).unwrap();
    let b = budget_for(&rules, Some(&doc("2026-11-07", 15)), sat, None);
    assert_eq!(
        (b.daily_minutes, b.effective_budget, b.time_left_minutes),
        (None, None, None)
    );
    assert_eq!(b.bonus_minutes, 15);
}

#[test]
fn ac5_every_new_string_renders_in_french_and_differs_from_english() {
    let outcomes = [
        AskOutcome::Queued,
        AskOutcome::AlreadyOpen,
        AskOutcome::RateLimited,
        AskOutcome::Disabled,
        AskOutcome::ProtectedTarget,
        AskOutcome::ConsentRequired,
        AskOutcome::Invalid,
        AskOutcome::Failed("http_500".into()),
    ];
    for o in &outcomes {
        let (en, fr) = (o.message(Lang::En), o.message(Lang::Fr));
        assert!(!fr.is_empty());
        assert_ne!(en, fr, "{o:?}");
    }
    let (en, fr) = (Lang::En.messages(), Lang::Fr.messages());
    for (e, f) in [
        (en.ask_sent, fr.ask_sent),
        (en.answer_yes_time, fr.answer_yes_time),
        (en.answer_yes_site, fr.answer_yes_site),
        (en.answer_from, fr.answer_from),
        (en.answer_not_now, fr.answer_not_now),
        (en.answer_expired, fr.answer_expired),
        (en.menu_ask_more, fr.menu_ask_more),
    ] {
        assert_ne!(e, f);
    }
    let a = answer_status(&serde_json::from_value(approved()).unwrap(), Lang::Fr);
    assert_eq!(a.message, "Ton parent a dit oui : +15 min");
    assert_eq!(a.detail.as_deref(), Some("+15 min de Ana"));
}

/// Regression: an ask by another process between two change checks is not lost (the loop runs
/// every 100 ms, the check once a second).
#[test]
fn another_process_asking_between_two_checks_is_still_noticed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("requests.sqlite");
    let (api, _, _) = setup();
    let mut desk = RequestDesk::new(RequestStore::open(&path).unwrap(), Duration::ZERO);
    desk.run_due(&api, Duration::from_millis(1000), t0(), None);
    let mut other = RequestStore::open(&path).unwrap();
    ask(&api, &mut other, &more_time(15, None), Some(true), t0());
    desk.run_due(&api, Duration::from_millis(1100), t0(), None);
    desk.run_due(&api, Duration::from_millis(2100), t0(), None);
    assert_eq!(desk.status(Lang::En).last_ask.unwrap().code, "sent");
}

/// Found by the e2e: a second ask refused as already open, then the answer: the answer shows.
/// A refusal after the answer shows (it is the newest thing that happened).
#[test]
fn the_newest_of_a_refusal_and_the_answer_is_shown() {
    let (api, _, s) = setup();
    s.lock().unwrap().items = vec![approved()]; // answered 19:02
    let mut store = RequestStore::in_memory().unwrap();
    let at = |m: u32| Utc.with_ymd_and_hms(2026, 11, 2, 19, m, 0).unwrap();
    store
        .set_last_ask(&LastAsk {
            code: "request_open".into(),
            at: at(1),
        })
        .unwrap();
    let mut desk = RequestDesk::new(store, Duration::ZERO);
    desk.run_due(&api, Duration::from_secs(1), t0(), None);
    assert_eq!(
        desk.status(Lang::En).message.as_deref(),
        Some("Your parent said yes: +15 min")
    );
    let mut store = RequestStore::in_memory().unwrap();
    store
        .set_last_ask(&LastAsk {
            code: "rate_limited".into(),
            at: at(3),
        })
        .unwrap();
    let mut desk = RequestDesk::new(store, Duration::ZERO);
    desk.run_due(&api, Duration::from_secs(1), t0(), None);
    assert_eq!(
        desk.status(Lang::En).message.as_deref(),
        Some("You've asked a lot today. Talk to your parent.")
    );
}

// ── D2 (CR1b-6): one client_request_id per request, reused by every resend ───────────────

#[test]
fn d2_every_request_carries_its_own_client_request_id_and_resends_reuse_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("requests.sqlite");
    let (api, t, s) = setup();
    // Sent at once: a fresh id each time.
    let mut store = RequestStore::open(&path).unwrap();
    ask(
        &api,
        &mut store,
        &unblock_site("a.example", None),
        Some(true),
        t0(),
    );
    ask(
        &api,
        &mut store,
        &unblock_site("b.example", None),
        Some(true),
        t0(),
    );
    let p = posts(&t);
    let id = |v: &Value| uuid::Uuid::parse_str(v["client_request_id"].as_str().unwrap()).unwrap();
    assert_ne!(id(&p[0]), id(&p[1]));

    // The server stored it but its 201 was lost (a timeout): queued with the same id, kept
    // across a restart, refused once more by a 503, then sent: one id throughout.
    s.lock().unwrap().offline = true;
    let out = ask(
        &api,
        &mut store,
        &unblock_site("c.example", None),
        Some(true),
        t0(),
    );
    assert_eq!(out, AskOutcome::Queued);
    drop(store);
    let mut desk = RequestDesk::new(RequestStore::open(&path).unwrap(), Duration::ZERO);
    {
        let mut s = s.lock().unwrap();
        s.offline = false;
        s.post_answers
            .push((503, json!({"error": {"code": "unavailable"}})));
    }
    desk.run_due(&api, Duration::from_secs(1), t0(), None);
    assert_eq!(desk.status(Lang::En).pending, 1);
    desk.reconnected(Duration::from_secs(2));
    desk.run_due(&api, Duration::from_secs(2), t0(), None);
    assert_eq!(desk.status(Lang::En).pending, 0);
    let p = posts(&t);
    assert_eq!(
        p.len(),
        5,
        "two sent, then the lost one, the 503 and the 201"
    );
    let c = id(&p[2]);
    assert!(p[2..].iter().all(|b| id(b) == c), "{p:?}");
    assert_ne!(c, id(&p[1]));
    let body: DeviceRequestV1 = serde_json::from_value(p[4].clone()).unwrap();
    crate::contract::Validate::validate(&body).unwrap();
}

// ── D3 (CR1b-6): a time request from an earlier day is not sent ──────────────────────────

fn time_request_on(date: &str) -> DeviceRequestV1 {
    DeviceRequestV1 {
        minor: Some(1),
        local_date: Some(date.into()),
        ..more_time(15, None)
    }
}

#[test]
fn d3_a_queued_time_request_from_yesterday_is_dropped_and_the_child_is_told() {
    let (api, t, _) = setup();
    let today = NaiveDate::from_ymd_opt(2026, 11, 2);
    let mut store = RequestStore::in_memory().unwrap();
    store.enqueue(&time_request_on("2026-11-01"), t0()).unwrap();
    let mut desk = RequestDesk::new(store, Duration::ZERO);
    desk.run_due(&api, Duration::from_secs(1), t0(), today);
    assert!(posts(&t).is_empty(), "never sent");
    let st = desk.status(Lang::En);
    assert_eq!(st.pending, 0);
    assert_eq!(st.last_ask.unwrap().code, "request_stale");
    assert_eq!(
        st.message.as_deref(),
        Some("That request was from yesterday, so it wasn't sent.")
    );
    assert_ne!(
        AskOutcome::Stale.message(Lang::Fr),
        AskOutcome::Stale.message(Lang::En)
    );

    // Today's goes, with its date; a site request has none and is never judged by date.
    let mut store = RequestStore::in_memory().unwrap();
    store.enqueue(&time_request_on("2026-11-02"), t0()).unwrap();
    store
        .enqueue(
            &unblock_site("scratch.mit.edu", None),
            t0() - chrono::TimeDelta::days(2),
        )
        .unwrap();
    let mut desk = RequestDesk::new(store, Duration::ZERO);
    desk.run_due(&api, Duration::from_secs(1), t0(), today);
    let p = posts(&t);
    assert_eq!(p.len(), 2);
    assert_eq!(p[0]["local_date"], "2026-11-02");
    assert!(p[1].get("local_date").is_none());
}

#[test]
fn d3_the_servers_422_request_stale_is_treated_the_same() {
    let (api, _, s) = setup();
    s.lock()
        .unwrap()
        .post_answers
        .push((422, json!({"error": {"code": "request_stale"}})));
    let mut store = RequestStore::in_memory().unwrap();
    store.enqueue(&time_request_on("2026-11-02"), t0()).unwrap();
    let mut desk = RequestDesk::new(store, Duration::ZERO);
    // The agent can't tell (no child date yet): the server can.
    desk.run_due(&api, Duration::from_secs(1), t0(), None);
    let st = desk.status(Lang::En);
    assert_eq!(st.pending, 0);
    assert_eq!(st.last_ask.unwrap().code, "request_stale");
    assert_eq!(
        st.message.as_deref(),
        Some("That request was from yesterday, so it wasn't sent.")
    );
}

#[test]
fn d3_the_local_date_must_be_a_date() {
    use crate::contract::Validate;
    assert!(time_request_on("2026-11-02").validate().is_ok());
    for bad in ["2026-11-2", "02/11/2026", "2026-13-01", "2026-11-02T00:00"] {
        assert!(time_request_on(bad).validate().is_err(), "{bad}");
    }
}

// ── CCb-3 (code counsel Batch 2): the minor is declared, never guessed from an error text ─

#[test]
fn ccb3_a_minor_1_field_needs_minor_1() {
    use crate::contract::Validate;
    let with_date = |minor: Option<u32>| DeviceRequestV1 {
        minor,
        local_date: Some("2026-11-02".into()),
        ..more_time(15, None)
    };
    let with_id = |minor: Option<u32>| DeviceRequestV1 {
        minor,
        client_request_id: Some(uuid::Uuid::new_v4()),
        ..unblock_site("scratch.mit.edu", None)
    };
    for (r, name) in [(with_date(None), "date"), (with_id(None), "id")] {
        assert_eq!(r.required_minor(), 1, "{name}");
        let e = r.validate().unwrap_err();
        assert_eq!(e.path, "minor", "{name}: {e:?}");
    }
    assert!(with_date(Some(0)).validate().is_err());
    assert!(with_date(Some(1)).validate().is_ok());
    assert!(with_id(Some(1)).validate().is_ok());
    // No minor-1 field: minor 0 (or none) is right.
    assert_eq!(more_time(15, None).required_minor(), 0);
    assert!(more_time(15, None).validate().is_ok());
    // `declared` sets what the fields need, and never lowers a minor.
    assert_eq!(with_date(None).declared().minor, Some(1));
    assert_eq!(with_date(Some(2)).declared().minor, Some(2));
    assert_eq!(more_time(15, None).declared().minor, None);
}

#[test]
fn ccb3_unsupported_minor_is_a_hard_error_never_queued_never_resent() {
    let (api, t, s) = setup();
    s.lock().unwrap().post_answers.push((
        400,
        json!({"error": {"code": "unsupported_minor", "message": "This server reads device-request.v1 up to minor 0.",
               "details": {"max_minor": 0}}}),
    ));
    let mut store = RequestStore::in_memory().unwrap();
    let out = ask(&api, &mut store, &more_time(15, None), Some(true), t0());
    assert_eq!(out, AskOutcome::Failed("unsupported_minor".into()));
    assert_eq!(posts(&t).len(), 1, "never sent again without the fields");
    assert_eq!(store.pending_count().unwrap(), 0, "never queued");
    assert_eq!(store.last_ask().unwrap().unwrap().code, "unsupported_minor");
}
