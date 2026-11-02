//! What the zod contracts in `packages/contracts` check, mirrored for the agent's wire types
//! (OK-117, OK-118; NFR-25, architecture §5.1 contract policy rule 5).
//!
//! serde alone checks shapes: the field names (`deny_unknown_fields` on every device → server
//! body, so a never-collected key such as `url` cannot even be built), the types and the enum
//! values. [`Validate`] adds what zod checks beyond that: the canonical domain and app id
//! forms (`targets.ts`), the length caps, the literal `schema`, the dates. The cross-language
//! contract test (`tests/contract_fixtures.rs`) runs every shared fixture through both, and
//! the producers ([`crate::family_usage`]) validate what they build before sending it.

use serde::{Deserialize, Deserializer};

/// A body the contract refuses: the first offending path (dotted, as zod prints it) and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContractError {
    /// `days.0.sites.1.domain`; `''` for the object itself.
    pub path: String,
    /// What was expected.
    pub message: String,
}

impl std::fmt::Display for ContractError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.path, self.message)
    }
}

impl std::error::Error for ContractError {}

/// A contract check beyond serde.
pub trait Validate {
    /// `Ok` when the zod schema of the same contract would accept this value.
    fn validate(&self) -> Result<(), ContractError>;
}

/// A failed check at `path`.
pub fn fail(path: impl Into<String>, message: impl Into<String>) -> ContractError {
    ContractError {
        path: path.into(),
        message: message.into(),
    }
}

/// `ok` or a failure at `path`.
pub fn check(ok: bool, path: impl Into<String>, message: &str) -> Result<(), ContractError> {
    if ok {
        Ok(())
    } else {
        Err(fail(path, message))
    }
}

/// `prefix.name`, or `name` at the top.
pub fn join(prefix: &str, name: impl std::fmt::Display) -> String {
    if prefix.is_empty() {
        name.to_string()
    } else {
        format!("{prefix}.{name}")
    }
}

/// For a field zod declares `.nullable()` but not `.optional()`: present, possibly `null`.
/// (serde would otherwise treat a missing `Option` field as `None`.)
pub fn required<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d)
}

/// Anything a bare host never has: `/ ? # @ : \` or white space inside (`targets.ts` `isUrlShaped`).
pub fn is_url_shaped(input: &str) -> bool {
    input
        .trim()
        .chars()
        .any(|c| matches!(c, '/' | '?' | '#' | '@' | ':' | '\\') || c.is_whitespace())
}

fn is_label(l: &str) -> bool {
    let b = l.as_bytes();
    !b.is_empty()
        && b.len() <= 63
        && b[0].is_ascii_alphanumeric()
        && b[b.len() - 1].is_ascii_alphanumeric()
        && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'-')
}

fn is_tld(l: &str) -> bool {
    if let Some(rest) = l.strip_prefix("xn--") {
        return (1..=59).contains(&rest.len())
            && rest.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-');
    }
    (2..=63).contains(&l.len()) && l.bytes().all(|c| c.is_ascii_lowercase())
}

/// `REGISTRABLE_DOMAIN` of `targets.ts`: lower-case ASCII labels, a TLD of letters (or an A-label).
pub fn is_registrable_domain(s: &str) -> bool {
    if s.is_empty() || s.len() > 253 || s.bytes().any(|b| b.is_ascii_uppercase()) {
        return false;
    }
    let labels: Vec<&str> = s.split('.').collect();
    let Some((tld, rest)) = labels.split_last() else {
        return false;
    };
    !rest.is_empty() && is_tld(tld) && rest.iter().all(|l| is_label(l))
}

/// The canonical form of a bare host (`targets.ts` `normalizeDomain`): trimmed, lower case, one
/// trailing dot removed; `None` when URL-shaped or not a registrable domain. Non-ASCII (IDN)
/// input is refused here: the agent has no IDNA mapper, so it never sends one (the API would
/// take the A-label form).
pub fn normalize_domain(input: &str) -> Option<String> {
    let s = input.trim();
    if s.is_empty() || is_url_shaped(s) || !s.is_ascii() {
        return None;
    }
    let s = s.strip_suffix('.').unwrap_or(s).to_ascii_lowercase();
    is_registrable_domain(&s).then_some(s)
}

/// `APP_ID` of `targets.ts`: `[a-z0-9]`, then `[a-z0-9._+ -]`, ending without a space; ≤ 200.
pub fn is_app_id(s: &str) -> bool {
    let b = s.as_bytes();
    let inner = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._+ -".contains(c);
    !b.is_empty()
        && b.len() <= 200
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(inner)
        && b[b.len() - 1] != b' '
}

/// The canonical form of an app id (`targets.ts` `normalizeAppId`), or `None`.
pub fn normalize_app_id(input: &str) -> Option<String> {
    let s = input.trim().to_lowercase();
    is_app_id(&s).then_some(s)
}

/// `MAJOR.MINOR.PATCH` with an optional `-…`/`+…` suffix (heartbeat `client_version`).
pub fn is_client_version(s: &str) -> bool {
    let (core, suffix) = match s.find(['-', '+']) {
        Some(i) => (&s[..i], Some(&s[i + 1..])),
        None => (s, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| (1..=6).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
        && suffix.is_none_or(|x| {
            (1..=40).contains(&x.len())
                && x.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        })
}

/// `[a-z0-9_]{1,40}`: a short code (a protection reason).
pub fn is_short_code(s: &str) -> bool {
    (1..=40).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// `z.iso.date()`: `YYYY-MM-DD`, a real date.
pub fn is_iso_date(s: &str) -> bool {
    s.len() == 10 && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

/// `z.iso.datetime({ offset: true })`: RFC 3339 with `Z` or an offset.
pub fn is_iso_datetime(s: &str) -> bool {
    s.contains('T') && chrono::DateTime::parse_from_rfc3339(s).is_ok()
}

/// Unicode code points (zod's notes count an emoji as one).
pub fn chars(s: &str) -> usize {
    s.chars().count()
}

/// C0 controls and DEL (a request note may not hold them).
pub fn has_control(s: &str) -> bool {
    s.chars().any(|c| (c as u32) < 0x20 || c == '\u{7f}')
}

/// What `cleanTitle` of `family-device.ts` keeps: no C0/C1 controls or bidi overrides/isolates,
/// trimmed, at most 200 code points.
pub fn clean_title(s: &str) -> String {
    let kept: String = s
        .chars()
        .filter(|c| {
            let u = *c as u32;
            !(u < 0x20
                || (0x7f..=0x9f).contains(&u)
                || (0x202a..=0x202e).contains(&u)
                || (0x2066..=0x2069).contains(&u))
        })
        .collect();
    kept.trim().chars().take(200).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn domains_take_the_canonical_form_and_refuse_url_shapes() {
        assert_eq!(
            normalize_domain("Scratch.MIT.edu").as_deref(),
            Some("scratch.mit.edu")
        );
        assert_eq!(
            normalize_domain(" roblox.com. ").as_deref(),
            Some("roblox.com")
        );
        assert_eq!(
            normalize_domain("www.kidshelpphone.ca").as_deref(),
            Some("www.kidshelpphone.ca")
        );
        assert_eq!(
            normalize_domain("xn--bcher-kva.example").as_deref(),
            Some("xn--bcher-kva.example")
        );
        for bad in [
            "scratch",
            "scratch.mit.edu/projects/1",
            "scratch.mit.edu?q=games",
            "https://scratch.mit.edu",
            "a@b.com",
            "b.com:443",
            "-a.com",
            "a-.com",
            "a..com",
            "a.c",
            "a.c0m",
            "bücher.example",
            "",
        ] {
            assert_eq!(normalize_domain(bad), None, "{bad}");
        }
    }

    #[test]
    fn app_ids_take_the_canonical_form() {
        assert_eq!(
            normalize_app_id("com.Mojang.Minecraft").as_deref(),
            Some("com.mojang.minecraft")
        );
        assert_eq!(
            normalize_app_id("Minecraft Launcher.exe").as_deref(),
            Some("minecraft launcher.exe")
        );
        for bad in [
            "",
            "/Applications/X.app",
            "a:b",
            "x@y",
            ".hidden",
            &"a".repeat(201),
        ] {
            assert_eq!(normalize_app_id(bad), None, "{bad}");
        }
    }

    #[test]
    fn versions_codes_dates_and_titles() {
        assert!(is_client_version("0.4.0"));
        assert!(is_client_version("0.4.1-beta.2"));
        assert!(!is_client_version("latest"));
        assert!(!is_client_version("1.2"));
        assert!(is_short_code("not_built"));
        assert!(!is_short_code("Settings > Apps"));
        assert!(is_iso_date("2026-11-02"));
        assert!(!is_iso_date("2026-02-30"));
        assert!(is_iso_datetime("2026-11-02T20:05:00Z"));
        assert!(is_iso_datetime("2026-11-02T20:05:00.000-05:00"));
        assert!(!is_iso_datetime("2026-11-02"));
        assert_eq!(clean_title("\u{202e} How to \u{7}build "), "How to build");
        assert_eq!(chars("🙂a"), 2);
    }
}
