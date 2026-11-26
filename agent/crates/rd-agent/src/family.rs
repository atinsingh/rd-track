//! Family mode on this computer (OK-115b): opens the [`FamilyAgent`] from the data directory
//! and the credential store, and drives its loop — the timed work on this thread, the long-poll
//! on a short-lived worker thread so a stop request or a heartbeat never waits for it. Track
//! capture never starts on a family device (`rd-agent run` and the tray come here instead).
//!
//! Files (the service's data directory, `0700`): `rules-floor.json` (the revision floor),
//! `family-rules.json` (the last verified envelope), `removal-guard.json` (the guard's one state
//! file) and `family-status.json` (what `rd-agent status` prints). Secrets (the device key, the
//! credential, the removal secret) stay in the credential store. `usage.sqlite` holds the
//! per-day usage counters and the usage `seq` (OK-117): app ids and names with minutes per
//! day, and for the detail tier the domains; never a title, path or URL.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Arc;
use std::time::{Duration, Instant};

use rd_agent_core::api::{AccountType, ApiClient, DeviceRequestKind, DeviceRequestV1};
use rd_agent_core::clock::{Clock, SystemClock};
use rd_agent_core::family_agent::{
    FamilyAgent, FamilyAgentConfig, FamilyAgentDeps, FileEnvelopeCache,
};
use rd_agent_core::family_requests::{AskOutcome, RequestStore};
use rd_agent_core::family_rules::{FamilyRulesStore, FileFloor};
use rd_agent_core::family_usage::{UsageConfig, UsageStore, UsageUploader};
use rd_agent_core::i18n::Lang;
use rd_agent_core::identity::DeviceIdentity;
use rd_agent_core::platform::{secret_names, CredentialStore, ForegroundApp, HttpTransport};
use rd_agent_core::policy::decode_b64;
use rd_agent_core::removal_guard::{FileGuardState, RemovalGuard};

use crate::config::Paths;
use crate::{http, machine_id::MachineIdSource, machine_id::SystemSource, setup};

/// Logged when the family loop opens (CR2b-6): a known limitation until the desktop service
/// and daemon (OK-220, OK-221) keep the secrets in a service-only store.
pub const KEY_STORE_LIMITATION: &str = "known limitation (CR2b-6): the device key and credential are stored in this account's own data directory or keychain; on a standard account the child can copy them, so device-key binding is not effective on desktop until the service-only store (OK-220, OK-221)";

/// How [`run`] runs.
#[derive(Debug, Clone)]
pub struct FamilyRun {
    /// Stop after this long (CI).
    pub duration: Option<Duration>,
    /// How often the status file is rewritten.
    pub status_interval: Duration,
    /// The loop's timers.
    pub config: FamilyAgentConfig,
}

impl Default for FamilyRun {
    fn default() -> Self {
        Self {
            duration: None,
            status_interval: Duration::from_millis(250),
            config: FamilyAgentConfig::default(),
        }
    }
}

/// How [`run`] ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FamilyExit {
    /// Asked to stop (or the duration elapsed).
    Stopped,
    /// 401 `device_revoked`: "Openkin is no longer connected on this computer." The rules and
    /// removal protection stay as they are.
    Disconnected,
}

/// Opens the family loop for an enrolled family device, on the system clock and the `ureq`
/// transport.
pub fn open(
    paths: &Paths,
    creds: &dyn CredentialStore,
    identity: &DeviceIdentity,
    credential: String,
) -> Result<FamilyAgent, String> {
    open_with(
        paths,
        creds,
        identity,
        credential,
        Arc::new(http::UreqTransport::new()),
        Arc::new(SystemClock::new()),
        FamilyAgentConfig::default(),
    )
}

/// [`open`] with a given transport, clock and timers.
pub fn open_with(
    paths: &Paths,
    creds: &dyn CredentialStore,
    identity: &DeviceIdentity,
    credential: String,
    transport: Arc<dyn HttpTransport>,
    clock: Arc<dyn Clock>,
    config: FamilyAgentConfig,
) -> Result<FamilyAgent, String> {
    let keys = identity
        .signing_keys
        .clone()
        .ok_or("this device is not a family device")?;
    // CR2b-6: see `setup::credential_store`. Removed by OK-220/OK-221 (service-only store).
    log::warn!("{KEY_STORE_LIMITATION}");
    let signer = setup::load_signer(paths, creds)?
        .ok_or("the device key is missing; connect this computer again")?;
    let secret = creds
        .get(secret_names::REMOVAL_SECRET)
        .map_err(|e| e.to_string())?
        .and_then(|b64| decode_b64(String::from_utf8_lossy(&b64).trim()));
    // OK-1001: the signed site lists held here, re-verified against the pinned keys.
    let lists = rd_agent_core::signed_lists::ListStore::open(paths.lists_dir(), &keys);
    let rules = FamilyRulesStore::new(
        keys,
        identity.device_id.clone(),
        Box::new(FileFloor::new(paths.rules_floor())),
    );
    let guard = RemovalGuard::open(
        rules,
        Box::new(FileGuardState::new(paths.removal_guard())),
        secret,
        clock.monotonic(),
    )
    .map_err(|e| e.to_string())?;
    // D1: the signer dates requests on `clock` corrected by the server's clock as last learned
    // (`server-clock.json`, kept across restarts; see `setup::load_signer`).
    let api = ApiClient::new(&identity.server_url, transport)
        .with_credential(credential)
        .with_clock(clock.clone())
        .with_signer(Arc::new(signer));
    // OK-117: an unreadable usage store disables usage, never the rules.
    let usage = match UsageStore::open(&paths.usage_store()) {
        Ok(store) => Some(UsageUploader::new(
            store,
            UsageConfig::default(),
            rand::random(),
            clock.monotonic(),
        )),
        Err(e) => {
            log::error!("usage is off: {e}");
            None
        }
    };
    // OK-125: an unreadable requests store means the child can't ask here; the rules apply.
    let requests = match RequestStore::open(&paths.requests_store()) {
        Ok(store) => Some(store),
        Err(e) => {
            log::error!("asking for more time is off: {e}");
            None
        }
    };
    Ok(FamilyAgent::new(
        config,
        FamilyAgentDeps {
            clock,
            api,
            guard,
            cache: Box::new(FileEnvelopeCache::new(paths.rules_cache())),
            account_type: account_type(),
            seed: rand::random(),
            usage,
            requests,
            // CCb-1: nothing on a desktop holds protection until OK-220 (Windows service) and
            // OK-221 (macOS daemon); the heartbeat then says `unsupported`.
            platform_guard: Box::new(rd_agent_core::removal_guard::NoGuard),
            lists,
        },
    ))
}

/// Runs the loop until `stop`, the duration, or 401 `device_revoked`. The status file is kept
/// current; the guard is ticked by the loop (and once more on the way out). No usage is
/// counted (see [`run_with_foreground`]).
pub fn run(
    agent: &mut FamilyAgent,
    paths: &Paths,
    stop: &AtomicBool,
    opts: &FamilyRun,
) -> FamilyExit {
    run_with_foreground(agent, paths, stop, opts, None)
}

/// [`run`], sampling the foreground app once a second for `usage.v1` (OK-117): only the app's
/// identifier and name, and — for the detail tier, when the browser extension reports one —
/// the active tab's registrable domain. Input counts and screen capture are never started.
pub fn run_with_foreground(
    agent: &mut FamilyAgent,
    paths: &Paths,
    stop: &AtomicBool,
    opts: &FamilyRun,
    mut foreground: Option<&mut dyn ForegroundApp>,
) -> FamilyExit {
    let started = Instant::now();
    let mut last_sample: Option<Instant> = None;
    let (tx, rx) = mpsc::channel();
    let mut in_flight = false;
    let mut last_status: Option<Instant> = None;
    log::info!("family sync loop running");
    let exit = loop {
        if stop.load(Ordering::Relaxed) || opts.duration.is_some_and(|d| started.elapsed() >= d) {
            break FamilyExit::Stopped;
        }
        if let Some(fg) = foreground.as_deref_mut() {
            if last_sample.is_none_or(|t| t.elapsed() >= Duration::from_secs(1)) {
                last_sample = Some(Instant::now());
                sample_foreground(agent, fg);
            }
        }
        agent.run_due();
        if agent.is_stopped() {
            break FamilyExit::Disconnected;
        }
        if !in_flight {
            if let Some((api, revision)) = agent.sync_call() {
                let tx = tx.clone();
                let spawned = std::thread::Builder::new()
                    .name("rd-agent-sync".into())
                    .spawn(move || {
                        let _ = tx.send(api.device_sync(revision));
                    });
                match spawned {
                    Ok(_) => in_flight = true,
                    Err(e) => log::error!("could not start the sync thread: {e}"),
                }
            }
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(r) => {
                in_flight = false;
                agent.on_sync(r);
                if agent.is_stopped() {
                    break FamilyExit::Disconnected;
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => in_flight = false,
        }
        if last_status.is_none_or(|t| t.elapsed() >= opts.status_interval) {
            write_status(agent, paths);
            last_status = Some(Instant::now());
        }
    };
    if exit == FamilyExit::Stopped {
        agent.stop();
    }
    write_status(agent, paths);
    if exit == FamilyExit::Disconnected {
        let msg = agent.status().message.unwrap_or_default();
        log::warn!("{msg}");
    }
    exit
}

/// One foreground sample: the app in front and, for the detail tier only, the tab's domain.
fn sample_foreground(agent: &mut FamilyAgent, fg: &mut dyn ForegroundApp) {
    let now = chrono::Utc::now();
    let wants = agent.wants_domains();
    fg.want_domains(wants.then_some(now));
    let app = fg.current();
    let domain = match (&app, wants) {
        (Some(a), true) => fg.active_domain(a, now),
        _ => None,
    };
    agent.record_foreground(app.as_ref(), domain);
}

fn write_status(agent: &mut FamilyAgent, paths: &Paths) {
    let status = agent.status();
    let Ok(bytes) = serde_json::to_vec_pretty(&status) else {
        return;
    };
    if let Err(e) = write_file(&paths.family_status(), &bytes) {
        log::warn!("could not write the family status: {e}");
    }
}

fn write_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = path.with_extension("json.tmp");
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp)?;
    f.write_all(bytes)?;
    drop(f);
    std::fs::rename(tmp, path)
}

/// Asks the parents now (OK-125): `rd-agent ask` and the tray, beside the running loop.
pub fn ask(
    paths: &Paths,
    creds: &dyn CredentialStore,
    identity: &DeviceIdentity,
    credential: String,
    req: &DeviceRequestV1,
) -> Result<(AskOutcome, Lang), String> {
    ask_with(
        paths,
        creds,
        identity,
        credential,
        req,
        Arc::new(http::UreqTransport::new()),
    )
}

/// [`ask`] with a given transport. The child's language and the signed `allow_requests` come
/// from what the loop last reported (`family-status.json`); without it, English and the
/// server's answer.
pub fn ask_with(
    paths: &Paths,
    creds: &dyn CredentialStore,
    identity: &DeviceIdentity,
    credential: String,
    req: &DeviceRequestV1,
    transport: Arc<dyn HttpTransport>,
) -> Result<(AskOutcome, Lang), String> {
    if !identity.is_family() {
        return Err("this device is not a family device".into());
    }
    let signer = setup::load_signer(paths, creds)?
        .ok_or("the device key is missing; connect this computer again")?;
    let api = ApiClient::new(&identity.server_url, transport)
        .with_credential(credential)
        .with_signer(Arc::new(signer));
    let mut store = RequestStore::open(&paths.requests_store()).map_err(|e| e.to_string())?;
    let last = load_status(paths);
    let lang = last
        .as_ref()
        .and_then(|s| s["lang"].as_str())
        .map_or(Lang::En, Lang::from_tag);
    let allowed = last.as_ref().and_then(|s| s["requests_allowed"].as_bool());
    // The running loop's trusted time and the child's date (CR1b-10, D3), when its status is
    // fresh; else the wall clock and no date (the server judges the day).
    let age = std::fs::metadata(paths.family_status())
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .filter(|a| *a <= STATUS_FRESH);
    let fresh = last.as_ref().filter(|_| age.is_some());
    let now = fresh
        .and_then(|s| s["trusted_now"].as_str())
        .and_then(rd_agent_core::ts::parse)
        .and_then(|t| Some(t + chrono::TimeDelta::from_std(age?).ok()?))
        .unwrap_or_else(chrono::Utc::now);
    let mut req = req.clone();
    if req.kind == DeviceRequestKind::MoreTime && req.local_date.is_none() {
        req.local_date = fresh
            .and_then(|s| s["child_local_date"].as_str())
            .map(str::to_owned);
    }
    let out = rd_agent_core::family_requests::ask(&api, &mut store, &req, allowed, now);
    Ok((out, lang))
}

/// A one-off `rd-agent ask` trusts the loop's status written at most this long ago.
const STATUS_FRESH: Duration = Duration::from_secs(60);

/// What the loop last reported (`family-status.json`), if it ran.
pub fn load_status(paths: &Paths) -> Option<serde_json::Value> {
    serde_json::from_slice(&std::fs::read(paths.family_status()).ok()?).ok()
}

/// The account the agent runs as (FR-82): an OS administrator can always remove Openkin.
pub fn account_type() -> AccountType {
    account_type_with(&SystemSource)
}

/// [`account_type`] from a given source.
pub fn account_type_with(src: &dyn MachineIdSource) -> AccountType {
    if cfg!(target_os = "windows") {
        src.run("whoami", &["/groups"])
            .as_deref()
            .map_or(AccountType::Standard, parse_windows_groups)
    } else {
        src.run("id", &["-Gn"])
            .as_deref()
            .map_or(AccountType::Standard, parse_unix_groups)
    }
}

/// `id -Gn`: a member of `admin` (macOS), `sudo` or `wheel` is an administrator.
pub fn parse_unix_groups(output: &str) -> AccountType {
    if output
        .split_whitespace()
        .any(|g| matches!(g, "admin" | "sudo" | "wheel" | "root"))
    {
        AccountType::Admin
    } else {
        AccountType::Standard
    }
}

/// `whoami /groups`: the Administrators group (`S-1-5-32-544`), even as deny-only under UAC.
pub fn parse_windows_groups(output: &str) -> AccountType {
    if output.contains("S-1-5-32-544") {
        AccountType::Admin
    } else {
        AccountType::Standard
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_types_from_group_lists() {
        assert_eq!(
            parse_unix_groups("maya staff everyone"),
            AccountType::Standard
        );
        assert_eq!(
            parse_unix_groups("ana staff admin everyone"),
            AccountType::Admin
        );
        assert_eq!(parse_unix_groups("ana adm sudo users"), AccountType::Admin);
        assert_eq!(parse_unix_groups("sudoers-ish"), AccountType::Standard);
        assert_eq!(
            parse_windows_groups(
                "Everyone  Well-known group S-1-1-0\r\nBUILTIN\\Users Alias S-1-5-32-545"
            ),
            AccountType::Standard
        );
        assert_eq!(
            parse_windows_groups(
                "BUILTIN\\Administrators Alias S-1-5-32-544 Group used for deny only"
            ),
            AccountType::Admin
        );
    }
}
