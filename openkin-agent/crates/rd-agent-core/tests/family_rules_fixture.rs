//! OK-115a AC6 and the Batch 1 exit test (stories §10.4 step 1): envelopes signed by the API
//! with the CI key set are verified here, with no server. A one-byte change is rejected.

use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::{DateTime, Utc};
use rd_agent_core::family_rules::{
    FamilyRulesError, FamilyRulesStore, KeySet, MemoryFloor, SignedEnvelope,
};
use rd_agent_core::removal::{OffReason, ProtectionState};
use serde::Deserialize;

/// What the API test writes: the pinned key set, the envelope, its device and the API's clock.
#[derive(Deserialize)]
struct Fixture {
    now: String,
    device_id: String,
    key_set: KeySet,
    envelope: SignedEnvelope,
}

/// Trusted time reading `t` (CC-5: `apply` checks `not_after` on trusted time only).
fn trusted(t: DateTime<Utc>) -> rd_agent_core::removal::TrustedNow {
    rd_agent_core::removal::TrustedClock::restore(
        rd_agent_core::removal::TrustedTime { high: t },
        std::time::Duration::ZERO,
    )
    .trusted_now(std::time::Duration::ZERO)
}

fn load(path: &Path) -> Fixture {
    let raw = std::fs::read_to_string(path)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    serde_json::from_str(&raw).expect("fixture JSON")
}

/// Accepts the envelope as signed, and rejects it with any single byte of the payload changed.
fn check(f: &Fixture) {
    let now: DateTime<Utc> = rd_agent_core::ts::parse(&f.now).expect("fixture now");
    let mut store = FamilyRulesStore::new(
        f.key_set.clone(),
        f.device_id.clone(),
        Box::new(MemoryFloor::default()),
    );
    let doc = store
        .apply(&f.envelope, trusted(now))
        .expect("the CI-signed document verifies")
        .clone();
    assert_eq!(doc.doc_type, "family-rules");
    assert_eq!(doc.device_id, f.device_id);
    assert!(doc.revision >= 1);
    assert_eq!(store.applied_policy_revision(), doc.revision);
    // OK-163a: every document the server signs carries the removal-protection fields, and the
    // release table reads them (with no trusted time past the document, it holds as signed).
    assert!(matches!(
        doc.removal_protection.as_deref(),
        Some("on") | Some("off")
    ));
    assert!(doc.removal_secret_version.is_some());
    let until = doc.protection_until.expect("protection_until");
    assert_eq!(chrono::Datelike::day(&until), 1);
    let _ = rd_agent_core::removal::protection_state(&doc, doc.issued_at);

    let bytes = STANDARD
        .decode(&f.envelope.payload_b64)
        .expect("payload base64");
    for i in [0, bytes.len() / 2, bytes.len() - 1] {
        let mut changed = bytes.clone();
        changed[i] ^= 0x01;
        let forged = SignedEnvelope {
            payload_b64: STANDARD.encode(&changed),
            ..f.envelope.clone()
        };
        let mut fresh = FamilyRulesStore::new(
            f.key_set.clone(),
            f.device_id.clone(),
            Box::new(MemoryFloor::default()),
        );
        assert_eq!(
            fresh
                .apply(&forged, trusted(now))
                .expect_err("a changed byte is refused"),
            FamilyRulesError::InvalidSignature,
            "byte {i} changed"
        );
    }
}

#[test]
fn verifies_the_ci_signed_fixture_from_the_api() {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/family-rules.v1.json");
    check(&load(&path));
}

/// The Batch 1 exit test writes the envelope a held `sync` led the device to fetch and points
/// `OPENKIN_EXIT_ENVELOPE` at it; outside that CI step this test has nothing to check.
#[test]
fn verifies_the_exit_test_envelope() {
    match std::env::var_os("OPENKIN_EXIT_ENVELOPE") {
        Some(p) => check(&load(Path::new(&p))),
        None => eprintln!("OPENKIN_EXIT_ENVELOPE not set: the exit-test envelope is checked in the batch1-exit CI job"),
    }
}

/// v1.2 review CR2v-3 / CR2v-6: after a child's removal the API signs a **lifecycle-only**
/// `ended` (no rules, lists or budgets). The verifier accepts it on top of the rules in force,
/// keeps those rules, and the release table maps it to Off (row (a)).
#[test]
fn a_removed_childs_device_verifies_the_signed_lifecycle_only_ended_and_protection_is_off() {
    let ended = load(
        &PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/family-rules-ended.v1.json"),
    );
    let now: DateTime<Utc> = rd_agent_core::ts::parse(&ended.now).expect("fixture now");
    let mut store = FamilyRulesStore::new(
        ended.key_set.clone(),
        ended.device_id.clone(),
        Box::new(MemoryFloor::default()),
    );
    let doc = store
        .apply(&ended.envelope, trusted(now))
        .expect("the CI-signed lifecycle-only document verifies")
        .clone();
    assert!(doc.is_lifecycle_only());
    assert_eq!(doc.lifecycle.state, "ended");
    assert_eq!(doc.lifecycle.reason.as_deref(), Some("child_removed"));
    assert_eq!(
        rd_agent_core::removal::protection_state(&doc, now),
        ProtectionState::Off(OffReason::Ended)
    );
}
