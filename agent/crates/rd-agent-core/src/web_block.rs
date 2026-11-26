//! What the browser extension blocks (OK-208, OK-1001), in four sets the extension applies in
//! this order, the first that matches deciding:
//!
//! 1. `help`: the help lines (ADR-0012), always let through, whatever else says;
//! 2. `deny`: the parent's blocked sites;
//! 3. `allow`: the parent's always-allowed sites;
//! 4. `block`: the signed lists the parent turned on.
//!
//! So a parent who allows `google.com` and blocks `mail.google.com` gets exactly that, and a
//! parent's allowed site opens even if a list has it. A help line, a page under it, and the
//! domain it sits under (its landing page or redirect target) are taken out of `deny` and
//! `block`, as the server does for lists.
//!
//! The native messaging host builds it from the rules and lists held on this computer, both
//! re-verified, and sends it to the extension in parts (a host message is at most 1 MB).

use sha2::{Digest, Sha256};

use crate::family_rules::WebRules;
use crate::signed_lists::{is_domain, lists_turned_on, ListStore};

/// The largest part of `block` sent to the extension, in bytes of domains (the browser's limit
/// is 1 MB per host message; part 0 also carries the three small sets).
pub const MAX_PART_BYTES: usize = 512 * 1024;

/// What the extension blocks and lets through (see the module docs for the order).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebBlock {
    /// Changes whenever any set changes: the extension fetches only a new one.
    pub rev: String,
    /// Help lines: always let through.
    pub help: Vec<String>,
    /// The parent's blocked sites.
    pub deny: Vec<String>,
    /// The parent's always-allowed sites.
    pub allow: Vec<String>,
    /// The lists' domains. Each set is sorted and unique; each domain covers its subdomains.
    pub block: Vec<String>,
}

/// A domain the browser's rules can hold, or `None`: a path, a port, a wildcard or a space
/// would make the browser refuse every rule at once. `www.` is dropped.
/// ponytail: non-ASCII names are dropped, not converted to punycode; convert them (the `idna`
/// crate) or have the parent's entry screen refuse them.
fn normalise(d: &str) -> Option<String> {
    let d = d.trim().trim_end_matches('.').to_ascii_lowercase();
    let d = d.strip_prefix("www.").unwrap_or(&d).to_owned();
    is_domain(&d).then_some(d)
}

/// `true` when `d` is `p` or under it.
fn under(d: &str, p: &str) -> bool {
    d == p || d.ends_with(&format!(".{p}"))
}

fn sorted(mut v: Vec<String>) -> Vec<String> {
    v.sort();
    v.dedup();
    v
}

/// The block set for `web`, with `protected` (the help lines in the rules document).
pub fn compile(web: &WebRules, protected: &[String], lists: &ListStore) -> WebBlock {
    let help = sorted(protected.iter().filter_map(|p| normalise(p)).collect());
    let spared = |d: &String| help.iter().any(|p| under(d, p) || under(p, d));
    let deny = sorted(
        web.blocked_domains
            .iter()
            .filter_map(|d| normalise(d))
            .filter(|d| !spared(d))
            .collect(),
    );
    let allow = sorted(
        web.allowed_domains
            .iter()
            .filter_map(|d| normalise(d))
            .collect(),
    );
    let mut block = Vec::new();
    for name in lists_turned_on(web) {
        block.extend(lists.domains(name).iter().filter(|d| !spared(d)).cloned());
    }
    let block = sorted(block);
    let mut h = Sha256::new();
    for set in [&help, &deny, &allow, &block] {
        for d in set {
            h.update(d.as_bytes());
            h.update(b"\n");
        }
        h.update(b"--\n");
    }
    let rev = h.finalize()[..8]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    WebBlock {
        rev,
        help,
        deny,
        allow,
        block,
    }
}

impl WebBlock {
    /// `block` cut into parts of at most [`MAX_PART_BYTES`]; at least one part, maybe empty.
    pub fn parts(&self) -> Vec<&[String]> {
        let mut parts = Vec::new();
        let (mut start, mut bytes) = (0, 0);
        for (i, d) in self.block.iter().enumerate() {
            if bytes + d.len() + 3 > MAX_PART_BYTES && i > start {
                parts.push(&self.block[start..i]);
                (start, bytes) = (i, 0);
            }
            bytes += d.len() + 3; // the quotes and the comma
        }
        parts.push(&self.block[start..]);
        parts
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn web(json: serde_json::Value) -> WebRules {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn sorts_the_parents_sites_and_drops_what_the_browser_would_refuse() {
        let w = web(serde_json::json!({
            "block_adult": true, "safe_search": true,
            "blocked_domains": ["WWW.Example.com.", "tiktok.com", "x.com/path", "*.bad.com", "a b.com", "x.com:443", "b\u{fc}cher.de"],
            "allowed_domains": ["khanacademy.org", "http://y.com"],
        }));
        let b = compile(&w, &["kidshelpphone.ca".into()], &ListStore::in_memory());
        assert_eq!(b.deny, ["example.com", "tiktok.com"]);
        assert_eq!(b.allow, ["khanacademy.org"]);
        assert_eq!(b.help, ["kidshelpphone.ca"]);
        assert!(b.block.is_empty());
        assert_eq!(b.rev.len(), 16);
    }

    #[test]
    fn a_help_line_is_spared_from_the_parents_blocked_sites_too() {
        let w = web(serde_json::json!({
            "block_adult": true, "safe_search": true,
            "blocked_domains": ["988.ca", "chat.988.ca", "other.ca"], "allowed_domains": [],
        }));
        let b = compile(&w, &["chat.988.ca".into()], &ListStore::in_memory());
        assert_eq!(b.deny, ["other.ca"]);
    }

    #[test]
    fn the_revision_changes_with_what_is_blocked() {
        let a = web(
            serde_json::json!({ "block_adult": true, "safe_search": true, "blocked_domains": ["a.com"], "allowed_domains": [] }),
        );
        let b = web(
            serde_json::json!({ "block_adult": true, "safe_search": true, "blocked_domains": [], "allowed_domains": ["a.com"] }),
        );
        let none = ListStore::in_memory();
        assert_eq!(compile(&a, &[], &none).rev, compile(&a, &[], &none).rev);
        assert_ne!(compile(&a, &[], &none).rev, compile(&b, &[], &none).rev);
    }

    #[test]
    fn lists_block_only_when_turned_on_and_never_a_help_line() {
        let mut lists = ListStore::in_memory();
        lists.hold_for_test(
            "social",
            &[
                "instagram.com",
                "kidshelpphone.ca",
                "ca",
                "chat.988.ca",
                "tiktok.com",
            ],
        );
        lists.hold_for_test("gambling", &["bet365.com"]);
        let off = web(
            serde_json::json!({ "block_adult": true, "safe_search": true, "blocked_domains": [], "allowed_domains": [] }),
        );
        assert_eq!(
            compile(&off, &[], &lists).block,
            ["bet365.com"],
            "gambling is on by default, social off"
        );
        let on = web(
            serde_json::json!({ "block_adult": true, "safe_search": true, "block_gambling": true, "block_social": true, "blocked_domains": [], "allowed_domains": [] }),
        );
        let help = ["kidshelpphone.ca".to_owned(), "988.ca".to_owned()];
        // The help line itself, a page under it and the domain it sits under are all spared.
        assert_eq!(
            compile(&on, &help, &lists).block,
            ["bet365.com", "instagram.com", "tiktok.com"]
        );
    }

    #[test]
    fn parts_stay_under_the_message_limit_and_keep_every_domain() {
        let block: Vec<String> = (0..60_000)
            .map(|i| format!("site-number-{i:06}.example"))
            .collect();
        let b = WebBlock {
            rev: "r".into(),
            help: vec![],
            deny: vec![],
            allow: vec![],
            block: block.clone(),
        };
        let parts = b.parts();
        assert!(parts.len() > 1);
        for p in &parts {
            assert!(serde_json::to_vec(p).unwrap().len() <= MAX_PART_BYTES);
        }
        assert_eq!(parts.concat(), block);
        let empty = WebBlock {
            rev: "r".into(),
            help: vec![],
            deny: vec![],
            allow: vec![],
            block: vec![],
        };
        assert_eq!(empty.parts().len(), 1);
    }
}
