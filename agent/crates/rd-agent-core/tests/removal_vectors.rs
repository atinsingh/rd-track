//! OK-163a: the shared removal-protection vectors (`tests/fixtures/removal-*.v1.json`), also run
//! by the TypeScript reference (`packages/contracts`, `apps/api`): the release table and the
//! parent code (RFC 6238, HMAC-SHA-256, 8 digits, 600-s step).

use std::path::PathBuf;

use rd_agent_core::removal::{
    code_counter, removal_code, OffReason, ProtectionState, ProtectionView,
};
use serde::Deserialize;
use serde_json::Value;

fn fixture(name: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name);
    let raw = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    serde_json::from_str(&raw).expect("fixture JSON")
}

#[derive(Deserialize)]
struct Expect {
    state: String,
    #[serde(default)]
    reason: Option<OffReason>,
}

#[test]
fn the_release_table_matches_the_shared_vectors() {
    let v = fixture("removal-protection.v1.json");
    let base = v["base"].as_object().expect("base").clone();
    let cases = v["cases"].as_array().expect("cases");
    assert!(cases.len() >= 15);
    for c in cases {
        let name = c["name"].as_str().expect("name");
        let mut doc = base.clone();
        for (k, x) in c["doc"].as_object().expect("doc") {
            if x.is_null() {
                doc.remove(k);
            } else {
                doc.insert(k.clone(), x.clone());
            }
        }
        let view: ProtectionView =
            serde_json::from_value(Value::Object(doc)).unwrap_or_else(|e| panic!("{name}: {e}"));
        let now = rd_agent_core::ts::parse(c["trusted_now"].as_str().expect("trusted_now"))
            .expect("trusted_now");
        let want: Expect = serde_json::from_value(c["expect"].clone()).expect("expect");
        let expected = match (want.state.as_str(), want.reason) {
            ("on", None) => ProtectionState::On,
            ("off", Some(r)) => ProtectionState::Off(r),
            other => panic!("{name}: bad expectation {other:?}"),
        };
        assert_eq!(view.state(now), expected, "{name}");
    }
}

fn hex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).expect("hex"))
        .collect()
}

#[test]
fn the_parent_code_matches_the_shared_vectors() {
    let v = fixture("removal-code.v1.json");
    assert_eq!(v["algorithm"], "HMAC-SHA-256");
    assert_eq!(v["digits"], 8);
    assert_eq!(v["step_seconds"], 600);
    for row in v["vectors"].as_array().expect("vectors") {
        let t = rd_agent_core::ts::parse(row["time"].as_str().expect("time")).expect("time");
        let counter = row["counter"].as_u64().expect("counter");
        assert_eq!(code_counter(t), counter, "{row}");
        assert_eq!(
            removal_code(&hex(row["secret_hex"].as_str().expect("secret")), counter),
            row["code"].as_str().expect("code"),
            "{row}"
        );
    }
    // RFC 6238 appendix B, SHA-256 (the counter is the RFC's 30-s step; the HOTP is the same).
    for row in v["rfc6238"].as_array().expect("rfc6238") {
        let counter = row["counter"].as_u64().expect("counter");
        assert_eq!(
            removal_code(&hex(row["secret_hex"].as_str().expect("secret")), counter),
            row["code"].as_str().expect("code"),
            "{row}"
        );
    }
}
