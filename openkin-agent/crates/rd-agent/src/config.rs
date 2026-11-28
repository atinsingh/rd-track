//! Data directory layout and the persisted device identity.
//!
//! ```text
//! <data-dir>/
//!   device.json     enrollment data (non-secret), 0600
//!   outbox.db       encrypted outbox + policy cache (SQLite, WAL)
//!   secrets/        file credential store (dev): device_credential, outbox_key
//! ```
//!
//! The data directory is the running account's. On a child's standard account the child owns
//! it, and so can copy the device key and credential: a known limitation (CR2b-6) until the
//! service-only store of OK-220/OK-221; see `setup::credential_store`.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use rd_agent_core::identity::DeviceIdentity;
use serde::Deserialize;

/// Resolves the data directory: `--data-dir`, then `RD_AGENT_DATA_DIR`, then the
/// platform default.
pub fn data_dir(explicit: Option<PathBuf>) -> PathBuf {
    if let Some(p) = explicit {
        return p;
    }
    if let Some(p) = std::env::var_os("RD_AGENT_DATA_DIR") {
        return PathBuf::from(p);
    }
    let home = std::env::var_os("HOME").map(PathBuf::from);
    if cfg!(target_os = "windows") {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            return PathBuf::from(appdata).join("Openkin");
        }
    } else if cfg!(target_os = "macos") {
        if let Some(h) = &home {
            return h.join("Library/Application Support/Openkin");
        }
    } else {
        if let Some(x) = std::env::var_os("XDG_DATA_HOME") {
            return PathBuf::from(x).join("rd-agent");
        }
        if let Some(h) = &home {
            return h.join(".local/share/rd-agent");
        }
    }
    PathBuf::from(".rd-agent")
}

/// Files inside the data directory.
#[derive(Debug, Clone)]
pub struct Paths {
    /// The directory itself.
    pub root: PathBuf,
}

impl Paths {
    /// Layout under `root`.
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }
    /// `device.json`
    pub fn identity(&self) -> PathBuf {
        self.root.join("device.json")
    }
    /// `outbox.db`
    pub fn outbox(&self) -> PathBuf {
        self.root.join("outbox.db")
    }
    /// `secrets/`
    pub fn secrets(&self) -> PathBuf {
        self.root.join("secrets")
    }
    /// Family mode: the revision floor of the family rules (OK-115a).
    pub fn rules_floor(&self) -> PathBuf {
        self.root.join("rules-floor.json")
    }
    /// Family mode: the last verified signed envelope, re-verified at start-up (OK-115b).
    pub fn rules_cache(&self) -> PathBuf {
        self.root.join("family-rules.json")
    }
    /// Family mode: Openkin's signed site lists, one envelope per list (OK-1001).
    pub fn lists_dir(&self) -> PathBuf {
        self.root.join("lists")
    }
    /// Family mode: the removal guard's one state file (CC-5).
    pub fn removal_guard(&self) -> PathBuf {
        self.root.join("removal-guard.json")
    }
    /// Family mode: the usage counters, their acknowledgement state and the `seq` (OK-117).
    pub fn usage_store(&self) -> PathBuf {
        self.root.join("usage.sqlite")
    }
    /// Family mode: requests waiting to be sent, the last ask and the last answers (OK-125).
    pub fn requests_store(&self) -> PathBuf {
        self.root.join("requests.sqlite")
    }
    /// The offset from this computer's clock to the server's, for request signatures only
    /// (D1, CR2b-1): learned from every response, kept across restarts.
    pub fn server_clock(&self) -> PathBuf {
        self.root.join("server-clock.json")
    }
    /// Family mode: what the sync loop last reported, for `rd-agent status`.
    pub fn family_status(&self) -> PathBuf {
        self.root.join("family-status.json")
    }
    /// Creates the directory (`0700` on Unix).
    pub fn ensure(&self) -> std::io::Result<()> {
        fs::create_dir_all(&self.root)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&self.root, fs::Permissions::from_mode(0o700))?;
        }
        Ok(())
    }
}

/// Loads `device.json`, if present.
pub fn load_identity(path: &Path) -> Result<Option<DeviceIdentity>, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| format!("{} is corrupt: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("cannot read {}: {e}", path.display())),
    }
}

/// Writes `device.json` atomically with `0600` permissions.
pub fn save_identity(path: &Path, id: &DeviceIdentity) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(id).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp).map_err(|e| e.to_string())?;
    f.write_all(&json).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    drop(f);
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Removes the family-mode state of an earlier enrolment (the floor, the cached document, the
/// removal guard and the status): they belong to another device id.
pub fn forget_family_state(paths: &Paths) {
    for p in [
        paths.rules_floor(),
        paths.rules_cache(),
        paths.removal_guard(),
        paths.family_status(),
    ] {
        match fs::remove_file(&p) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => log::warn!("could not remove {}: {e}", p.display()),
        }
    }
}

/// Best-effort host name for enrollment.
pub fn host_name() -> String {
    for var in ["RD_AGENT_DEVICE_NAME", "COMPUTERNAME", "HOSTNAME"] {
        if let Ok(v) = std::env::var(var) {
            if !v.trim().is_empty() {
                return v.trim().to_owned();
            }
        }
    }
    fs::read_to_string("/etc/hostname")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "rd-agent device".to_owned())
}

/// Best-effort OS version string.
pub fn os_version() -> String {
    if let Ok(s) = fs::read_to_string("/etc/os-release") {
        for line in s.lines() {
            if let Some(v) = line.strip_prefix("PRETTY_NAME=") {
                return v.trim_matches('"').to_owned();
            }
        }
    }
    format!("{} {}", std::env::consts::OS, std::env::consts::ARCH)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rd_agent_core::policy::PinnedKey;

    #[test]
    fn identity_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let p = Paths::new(dir.path().join("data"));
        p.ensure().unwrap();
        assert_eq!(load_identity(&p.identity()).unwrap(), None);
        let id = DeviceIdentity {
            server_url: "http://localhost:3000".into(),
            device_id: "d".into(),
            user_id: "u".into(),
            organization_id: "o".into(),
            policy_signing_key: PinnedKey {
                key_id: "k".into(),
                public_key_b64: "AA==".into(),
            },
            revoked: false,
            dashboard_url: None,
            signing_keys: None,
        };
        save_identity(&p.identity(), &id).unwrap();
        assert_eq!(load_identity(&p.identity()).unwrap(), Some(id));
        assert_eq!(data_dir(Some("/x".into())), PathBuf::from("/x"));
    }
}

/// The deployment file IT puts on managed computers (G26): which organization this
/// computer belongs to. It only lets the person ask for a code by email; it never
/// connects the computer on its own.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Deployment {
    /// The family's Openkin address.
    pub server: String,
    /// The organization's deployment key (`rddk_…`).
    pub deployment_key: String,
}

/// Where the deployment file lives: `RD_TRACK_DEPLOYMENT_FILE`, else the system-wide
/// folder IT tools write to.
pub fn deployment_file() -> PathBuf {
    if let Some(p) = std::env::var_os("RD_TRACK_DEPLOYMENT_FILE") {
        return PathBuf::from(p);
    }
    if cfg!(target_os = "windows") {
        let base = std::env::var_os("ProgramData")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
        base.join("Openkin").join("deployment.json")
    } else if cfg!(target_os = "macos") {
        PathBuf::from("/Library/Application Support/Openkin/deployment.json")
    } else {
        PathBuf::from("/etc/openkin/deployment.json")
    }
}

/// Reads the deployment file, if there is a valid one.
pub fn load_deployment(path: &Path) -> Option<Deployment> {
    parse_deployment(&fs::read_to_string(path).ok()?)
}

/// A deployment file with an https server (or http on this computer) and a key.
pub fn parse_deployment(raw: &str) -> Option<Deployment> {
    // Windows PowerShell writes UTF-8 files with a byte-order mark.
    let mut d: Deployment = serde_json::from_str(raw.trim_start_matches('\u{feff}')).ok()?;
    d.server = d.server.trim().trim_end_matches('/').to_owned();
    d.deployment_key = d.deployment_key.trim().to_owned();
    let server_ok = d.server.starts_with("https://")
        || d.server.starts_with("http://localhost")
        || d.server.starts_with("http://127.0.0.1");
    let key_ok = d.deployment_key.starts_with("rddk_")
        && (20..=200).contains(&d.deployment_key.len())
        && d.deployment_key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    (server_ok && key_ok && d.server.len() <= 2000).then_some(d)
}

#[cfg(test)]
mod deployment_tests {
    use super::*;

    #[test]
    fn reads_a_deployment_file() {
        let d = parse_deployment(
            r#"{ "server": "https://track.acme.com/", "deployment_key": "rddk_abcdefghijklmnopqrstuvwx" }"#,
        )
        .unwrap();
        assert_eq!(d.server, "https://track.acme.com");
        assert_eq!(d.deployment_key, "rddk_abcdefghijklmnopqrstuvwx");
        let with_bom = "\u{feff}{ \"server\": \"https://track.acme.com\", \"deployment_key\": \"rddk_abcdefghijklmnopqrstuvwx\" }";
        assert!(parse_deployment(with_bom).is_some());
    }

    #[test]
    fn refuses_insecure_servers_and_bad_keys() {
        let bad = [
            r#"{ "server": "http://track.acme.com", "deployment_key": "rddk_abcdefghijklmnopqrstuvwx" }"#,
            r#"{ "server": "https://track.acme.com", "deployment_key": "rdt_org_abcdefghijklmnopqrstu" }"#,
            r#"{ "server": "https://track.acme.com", "deployment_key": "rddk_short" }"#,
            r#"{ "server": "https://track.acme.com" }"#,
            "not json",
        ];
        for raw in bad {
            assert!(parse_deployment(raw).is_none(), "{raw}");
        }
    }
}
