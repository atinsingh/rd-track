//! Openkin's signed site lists (`signed-list.v1`; OK-1001, OK-208; ADR-0005, ADR-0012).
//!
//! The rules name the version of each list to hold (`signed_lists`), and so does every
//! heartbeat, so a new list reaches the device even when the family's rules don't change. The
//! list itself comes from `GET /v1/device/lists/:name?version=` as an envelope signed with the
//! same pinned key set as the rules. This module verifies it (signature, `type`, `schema`,
//! name, a version not older than the one held, `sha256` over the domains, sorted unique
//! domains), keeps the newest good version on disk, re-verifies it at start-up, and answers
//! "is this site on a list the parent turned on?". A refused list never replaces a good one.
//!
//! A help line is never blocked (ADR-0012): the server filters protected domains out when it
//! serves a list, and [`ListStore::blocked_by`] lets the rules' `protected_domains` win over a
//! list held from before a help line was protected.

use std::collections::BTreeMap;
use std::path::PathBuf;

use chrono::{DateTime, Utc};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use thiserror::Error;

use crate::family_rules::{FamilyRulesError, KeySet, KeyStatus, SignedEnvelope, WebRules};

/// The payload `type` of a list (domain separation from the rules).
pub const SIGNED_LIST_TYPE: &str = "signed-list";
/// The only schema this agent reads.
pub const SIGNED_LIST_SCHEMA: &str = "signed-list.v1";
/// The lists the server serves (`SIGNED_LISTS` in the contracts).
pub const KNOWN_LISTS: [&str; 2] = ["gambling", "social"];
/// The most domains one list may hold (`MAX_LIST_DOMAINS`).
pub const MAX_LIST_DOMAINS: usize = 200_000;

/// Why a list was refused. The list held before stays in force.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum SignedListError {
    /// The signature doesn't verify against the pinned keys (or the envelope is malformed).
    #[error("signature: {0}")]
    Signature(#[from] FamilyRulesError),
    /// Signed by a retired key after it was retired.
    #[error("signed by a retired key")]
    RetiredKey,
    /// Not a `signed-list.v1` payload.
    #[error("not a signed-list.v1 payload: {0}")]
    Invalid(String),
    /// Another list than the one asked for.
    #[error("asked for {expected:?}, got {got:?}")]
    WrongList {
        /// The list asked for.
        expected: String,
        /// The list in the payload.
        got: String,
    },
    /// Older than the version held (a rollback).
    #[error("version {got} is older than the {held} held")]
    Older {
        /// The version held.
        held: i64,
        /// The version received.
        got: i64,
    },
    /// The domains don't match the signed `sha256`.
    #[error("the domains don't match their digest")]
    Digest,
    /// The list could not be stored.
    #[error("could not store the list: {0}")]
    Store(String),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Payload {
    #[serde(rename = "type")]
    doc_type: String,
    schema: String,
    list: String,
    version: i64,
    issued_at: DateTime<Utc>,
    sha256: String,
    #[allow(dead_code)]
    source: serde_json::Value,
    domains: Vec<String>,
}

/// A verified list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedList {
    /// `gambling` or `social`.
    pub name: String,
    /// Its version.
    pub version: i64,
    /// Sorted, unique domains; each also covers its subdomains.
    pub domains: Vec<String>,
}

impl SignedList {
    /// `domain` or one of its parent domains is on the list.
    pub fn contains(&self, domain: &str) -> bool {
        suffixes(domain).any(|s| self.domains.binary_search_by(|d| d.as_str().cmp(s)).is_ok())
    }
}

/// `a.b.example.com`, `b.example.com`, `example.com`, `com`.
fn suffixes(domain: &str) -> impl Iterator<Item = &str> {
    let d = domain.trim_end_matches('.');
    std::iter::successors(Some(d), |s| s.split_once('.').map(|(_, rest)| rest))
        .filter(|s| !s.is_empty())
}

/// A lowercase ASCII domain: labels of letters, digits and inner hyphens, at least two labels.
pub(crate) fn is_domain(d: &str) -> bool {
    d.len() <= 253
        && d.contains('.')
        && d.split('.').all(|l| {
            !l.is_empty()
                && l.len() <= 63
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

/// Verifies `env` as the list `name`. `held`: the version already held (an older one is refused).
/// `fetched`: it just came from the server, which signs with the current key whenever it serves,
/// so a retired key is refused outright; a list already held on disk may still carry one it
/// signed before it retired.
pub fn verify_signed_list(
    keys: &KeySet,
    name: &str,
    held: Option<i64>,
    env: &SignedEnvelope,
    fetched: bool,
) -> Result<SignedList, SignedListError> {
    let (key, bytes) = keys.verify(env)?;
    let p: Payload =
        serde_json::from_slice(&bytes).map_err(|e| SignedListError::Invalid(e.to_string()))?;
    if p.doc_type != SIGNED_LIST_TYPE || p.schema != SIGNED_LIST_SCHEMA {
        return Err(SignedListError::Invalid(format!(
            "{} {}",
            p.doc_type, p.schema
        )));
    }
    if p.list != name {
        return Err(SignedListError::WrongList {
            expected: name.into(),
            got: p.list,
        });
    }
    // The server signs a list with the key current when it is served; a retired key is trusted
    // only for what it signed before it retired (as for the rules).
    if key.status == KeyStatus::Retired
        && (fetched || key.retired_at.is_none_or(|r| p.issued_at > r))
    {
        return Err(SignedListError::RetiredKey);
    }
    if p.version < 1 {
        return Err(SignedListError::Invalid("version below 1".into()));
    }
    if let Some(held) = held.filter(|&h| p.version < h) {
        return Err(SignedListError::Older {
            held,
            got: p.version,
        });
    }
    if p.domains.is_empty() || p.domains.len() > MAX_LIST_DOMAINS {
        return Err(SignedListError::Invalid("1 to 200000 domains".into()));
    }
    if let Some(bad) = p.domains.iter().find(|d| !is_domain(d)) {
        return Err(SignedListError::Invalid(format!("not a domain: {bad:?}")));
    }
    if p.domains.windows(2).any(|w| w[0] >= w[1]) {
        return Err(SignedListError::Invalid(
            "domains not sorted and unique".into(),
        ));
    }
    let digest = Sha256::digest(p.domains.join("\n").as_bytes());
    if hex(&digest) != p.sha256 {
        return Err(SignedListError::Digest);
    }
    Ok(SignedList {
        name: p.list,
        version: p.version,
        domains: p.domains,
    })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The lists the parent turned on in `web`.
pub fn lists_turned_on(web: &WebRules) -> Vec<&'static str> {
    let mut on = Vec::new();
    if web.block_gambling {
        on.push("gambling");
    }
    if web.block_social {
        on.push("social");
    }
    on
}

/// The lists held, newest good version of each, kept in `dir` (one envelope per list).
#[derive(Debug, Default)]
pub struct ListStore {
    dir: Option<PathBuf>,
    lists: BTreeMap<String, SignedList>,
}

impl ListStore {
    /// A store kept in memory only (tests).
    pub fn in_memory() -> Self {
        Self::default()
    }

    /// A store in `dir`: each list held there is re-verified against `keys`; one that no longer
    /// verifies is dropped and fetched again.
    pub fn open(dir: impl Into<PathBuf>, keys: &KeySet) -> Self {
        let dir = dir.into();
        let mut lists = BTreeMap::new();
        for name in KNOWN_LISTS {
            let path = dir.join(format!("{name}.json"));
            let Ok(bytes) = std::fs::read(&path) else {
                continue;
            };
            let restored = serde_json::from_slice::<SignedEnvelope>(&bytes)
                .map_err(|e| SignedListError::Invalid(e.to_string()))
                .and_then(|env| verify_signed_list(keys, name, None, &env, false));
            match restored {
                Ok(list) => {
                    lists.insert(name.to_owned(), list);
                }
                Err(e) => log::warn!("held list {name} not restored: {e}"),
            }
        }
        Self {
            dir: Some(dir),
            lists,
        }
    }

    /// The version held of `name`.
    pub fn held(&self, name: &str) -> Option<i64> {
        self.lists.get(name).map(|l| l.version)
    }

    /// The domains held of `name` (empty when none is held).
    pub fn domains(&self, name: &str) -> &[String] {
        self.lists.get(name).map_or(&[], |l| &l.domains)
    }

    /// Holds `domains` as `name` without a signature (tests of what reads the store).
    #[cfg(test)]
    pub(crate) fn hold_for_test(&mut self, name: &str, domains: &[&str]) {
        let mut domains: Vec<String> = domains.iter().map(|d| (*d).to_owned()).collect();
        domains.sort();
        let list = SignedList {
            name: name.to_owned(),
            version: 1,
            domains,
        };
        self.lists.insert(name.to_owned(), list);
    }

    /// The versions held.
    pub fn versions(&self) -> BTreeMap<String, i64> {
        self.lists
            .iter()
            .map(|(n, l)| (n.clone(), l.version))
            .collect()
    }

    /// The lists to fetch: those the server has a newer version of than the one held. Lists this
    /// agent doesn't know are ignored. A list turned off is still fetched, so turning it on
    /// blocks at once, even offline; a list the server stops naming stays held (fail closed).
    pub fn due(&self, wanted: &BTreeMap<String, i64>) -> Vec<(&'static str, Option<i64>)> {
        KNOWN_LISTS
            .into_iter()
            .filter_map(|name| {
                let target = *wanted.get(name)?;
                let held = self.held(name);
                (held.is_none_or(|h| h < target)).then_some((name, held))
            })
            .collect()
    }

    /// Verifies `env` as `name` and, if it is good and not older, holds and stores it.
    pub fn apply(
        &mut self,
        keys: &KeySet,
        name: &str,
        env: &SignedEnvelope,
    ) -> Result<i64, SignedListError> {
        let list = verify_signed_list(keys, name, self.held(name), env, true)?;
        // A list that verified is held even if it can't be stored (disk full): it is enforced
        // now and fetched again after a restart.
        if let Some(dir) = &self.dir {
            let stored = std::fs::create_dir_all(dir)
                .map_err(|e| e.to_string())
                .and_then(|()| serde_json::to_vec(env).map_err(|e| e.to_string()))
                .and_then(|bytes| {
                    crate::family_rules::write_atomic(&dir.join(format!("{name}.json")), &bytes)
                });
            if let Err(e) = stored {
                log::warn!("list {name} held but not stored: {e}");
            }
        }
        let version = list.version;
        self.lists.insert(name.to_owned(), list);
        Ok(version)
    }

    /// The list that blocks `domain` among those `turned_on`, or `None`. A domain under one of
    /// `protected` (help lines, FR-77) is never blocked, whatever a list held says.
    pub fn blocked_by(
        &self,
        domain: &str,
        turned_on: &[&str],
        protected: &[String],
    ) -> Option<&str> {
        let domain = normalise(domain);
        // As the server's overlap check: the help line itself, a page under it, or a domain it
        // sits under (its landing page or redirect target) is never blocked.
        let spared = protected
            .iter()
            .map(|p| normalise(p))
            .any(|p| suffixes(&domain).any(|s| s == p) || p.ends_with(&format!(".{domain}")));
        if spared {
            return None;
        }
        turned_on
            .iter()
            .filter_map(|n| self.lists.get(*n))
            .find(|l| l.contains(&domain))
            .map(|l| l.name.as_str())
    }
}

fn normalise(d: &str) -> String {
    d.trim().trim_end_matches('.').to_ascii_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::family_rules::PinnedSigningKey;
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use ed25519_dalek::{Signer, SigningKey};
    use serde_json::{json, Value};

    fn key(byte: u8) -> SigningKey {
        SigningKey::from_bytes(&[byte; 32])
    }

    fn keys() -> KeySet {
        KeySet {
            keys: vec![PinnedSigningKey {
                key_id: "k1".into(),
                public_key: STANDARD.encode(key(1).verifying_key().to_bytes()),
                status: KeyStatus::Current,
                retired_at: None,
            }],
        }
    }

    fn payload(list: &str, version: i64, domains: &[&str]) -> Value {
        json!({
            "type": "signed-list", "schema": "signed-list.v1", "list": list, "version": version,
            "issued_at": "2026-11-24T12:00:00.000Z",
            "sha256": hex(&Sha256::digest(domains.join("\n").as_bytes())),
            "source": { "name": "UT1 (Université Toulouse Capitole) and Clearkin", "license": "CC BY-SA 4.0", "url": "https://dsi.ut-capitole.fr/blacklists/" },
            "domains": domains,
        })
    }

    fn sign(p: &Value, by: u8) -> SignedEnvelope {
        let bytes = serde_json::to_vec(p).unwrap();
        SignedEnvelope {
            payload_b64: STANDARD.encode(&bytes),
            signature_b64: STANDARD.encode(key(by).sign(&bytes).to_bytes()),
            key_id: "k1".into(),
        }
    }

    const SOCIAL: [&str; 3] = ["facebook.com", "instagram.com", "tiktok.com"];

    #[test]
    fn verifies_a_good_list_and_matches_subdomains() {
        let l = verify_signed_list(
            &keys(),
            "social",
            None,
            &sign(&payload("social", 2, &SOCIAL), 1),
            true,
        )
        .unwrap();
        assert_eq!((l.name.as_str(), l.version), ("social", 2));
        assert!(l.contains("tiktok.com") && l.contains("www.m.tiktok.com"));
        assert!(!l.contains("nottiktok.com") && !l.contains("com") && !l.contains("example.org"));
    }

    #[test]
    fn refuses_a_forged_mislabelled_older_or_tampered_list() {
        let k = keys();
        let good = payload("social", 2, &SOCIAL);
        assert!(matches!(
            verify_signed_list(&k, "social", None, &sign(&good, 9), true),
            Err(SignedListError::Signature(
                FamilyRulesError::InvalidSignature
            ))
        ));
        assert!(matches!(
            verify_signed_list(&k, "gambling", None, &sign(&good, 1), true),
            Err(SignedListError::WrongList { .. })
        ));
        assert_eq!(
            verify_signed_list(&k, "social", Some(3), &sign(&good, 1), true),
            Err(SignedListError::Older { held: 3, got: 2 })
        );
        let mut tampered = good.clone();
        tampered["domains"] = json!(["facebook.com", "tiktok.com"]);
        assert_eq!(
            verify_signed_list(&k, "social", None, &sign(&tampered, 1), true),
            Err(SignedListError::Digest)
        );
        let mut rules = good.clone();
        rules["type"] = json!("family-rules");
        assert!(matches!(
            verify_signed_list(&k, "social", None, &sign(&rules, 1), true),
            Err(SignedListError::Invalid(_))
        ));
        let unsorted = payload("social", 2, &["tiktok.com", "facebook.com"]);
        assert!(matches!(
            verify_signed_list(&k, "social", None, &sign(&unsorted, 1), true),
            Err(SignedListError::Invalid(_))
        ));
        let bad = payload("social", 2, &["-x.com"]);
        assert!(matches!(
            verify_signed_list(&k, "social", None, &sign(&bad, 1), true),
            Err(SignedListError::Invalid(_))
        ));
    }

    #[test]
    fn holds_the_newest_good_version_and_keeps_it_across_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let k = keys();
        let mut s = ListStore::open(dir.path(), &k);
        let wanted = BTreeMap::from([("social".to_owned(), 2), ("unknown".to_owned(), 1)]);
        assert_eq!(s.due(&wanted), vec![("social", None)]);
        assert_eq!(
            s.apply(&k, "social", &sign(&payload("social", 2, &SOCIAL), 1)),
            Ok(2)
        );
        assert!(s.due(&wanted).is_empty());
        // A refused list never replaces the good one.
        assert!(s
            .apply(&k, "social", &sign(&payload("social", 1, &["a.com"]), 1))
            .is_err());
        assert!(s
            .apply(&k, "social", &sign(&payload("social", 3, &SOCIAL), 9))
            .is_err());
        assert_eq!(s.held("social"), Some(2));
        let restarted = ListStore::open(dir.path(), &k);
        assert_eq!(
            restarted.versions(),
            BTreeMap::from([("social".to_owned(), 2)])
        );
        // A file that no longer verifies is dropped, to be fetched again.
        std::fs::write(dir.path().join("social.json"), b"{}").unwrap();
        assert_eq!(ListStore::open(dir.path(), &k).held("social"), None);
    }

    #[test]
    fn blocks_only_lists_turned_on_and_never_a_help_line() {
        let k = keys();
        let mut s = ListStore::in_memory();
        s.apply(
            &k,
            "social",
            &sign(&payload("social", 1, &["discord.gg", "facebook.com"]), 1),
        )
        .unwrap();
        s.apply(
            &k,
            "gambling",
            &sign(&payload("gambling", 1, &["bet365.com"]), 1),
        )
        .unwrap();
        let none: Vec<String> = Vec::new();
        assert_eq!(
            s.blocked_by("WWW.Facebook.com.", &["social"], &none),
            Some("social")
        );
        assert_eq!(s.blocked_by("bet365.com", &["social"], &none), None);
        assert_eq!(
            s.blocked_by("bet365.com", &["social", "gambling"], &none),
            Some("gambling")
        );
        // A help line protected after the list was signed still opens.
        let protected = vec!["discord.gg".to_owned()];
        assert_eq!(
            s.blocked_by("help.discord.gg", &["social"], &protected),
            None
        );
    }

    #[test]
    fn a_fetched_list_signed_by_a_retired_key_is_refused_but_one_held_from_before_restores() {
        let dir = tempfile::tempdir().unwrap();
        let mut k = keys();
        let mut s = ListStore::open(dir.path(), &k);
        s.apply(&k, "social", &sign(&payload("social", 2, &SOCIAL), 1))
            .unwrap();
        k.keys[0].status = KeyStatus::Retired;
        k.keys[0].retired_at = Some("2026-11-25T00:00:00Z".parse().unwrap());
        // Backdated to before it retired, a new version from the network is still refused.
        assert_eq!(
            s.apply(&k, "social", &sign(&payload("social", 3, &SOCIAL), 1)),
            Err(SignedListError::RetiredKey)
        );
        assert_eq!(ListStore::open(dir.path(), &k).held("social"), Some(2));
    }

    #[test]
    fn a_help_line_is_spared_however_it_is_written_and_so_is_the_domain_it_sits_under() {
        let k = keys();
        let mut s = ListStore::in_memory();
        s.apply(
            &k,
            "social",
            &sign(&payload("social", 1, &["example.org", "tiktok.com"]), 1),
        )
        .unwrap();
        let protected = vec!["Chat.Example.org.".to_owned()];
        assert_eq!(
            s.blocked_by("chat.example.org", &["social"], &protected),
            None
        );
        assert_eq!(
            s.blocked_by("www.chat.example.org", &["social"], &protected),
            None
        );
        assert_eq!(s.blocked_by("example.org", &["social"], &protected), None);
        assert_eq!(
            s.blocked_by("other.example.org", &["social"], &protected),
            Some("social")
        );
        assert_eq!(
            s.blocked_by("tiktok.com", &["social"], &protected),
            Some("social")
        );
    }

    #[test]
    fn turned_on_follows_the_web_rules() {
        let mut web: WebRules = serde_json::from_value(json!({
            "block_adult": true, "safe_search": true, "blocked_domains": [], "allowed_domains": []
        }))
        .unwrap();
        // A document without the fields: gambling is on by default, social media off (minor 2).
        assert_eq!(lists_turned_on(&web), vec!["gambling"]);
        web.block_social = true;
        web.block_gambling = false;
        assert_eq!(lists_turned_on(&web), vec!["social"]);
    }
}
