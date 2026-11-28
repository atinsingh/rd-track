//! `rd-agent`: the Openkin desktop agent (headless) and developer CLI.
//!
//! ```text
//! rd-agent login                         # sign in from the browser (the built-in server, if any)
//! rd-agent login --server https://track.example.com   # … to another server
//! rd-agent enroll --server https://track.example.com --code ABCDEFGHJK
//! rd-agent run --project <id>            # native collectors (Windows, macOS)
//! rd-agent run --project <id> --simulate # simulated platform (any OS, CI)
//! rd-agent status
//! rd-agent ask --minutes 15 --note "Finishing my build"   # family device: ask for more time
//! rd-agent ask --site scratch.mit.edu                     # … or to unblock a site
//! rd-agent chrome-extension://<id>/     # started by a browser: the extension's native host
//! ```

use std::io::BufRead;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use clap::{Parser, Subcommand};
use rd_agent::config::{self, Paths};
use rd_agent::setup::{credential_store, open_outbox};
use rd_agent::{browser_host, family, http, native, setup, simulated};
use rd_agent_core::browser::BrowserAware;
use rd_agent_core::clock::SystemClock;
use rd_agent_core::events::StopReason;
use rd_agent_core::platform::{secret_names, ForegroundApp, InputCounter, ScreenCapturer};
use rd_agent_core::runtime::{
    stored_status, AgentConfig, AgentHandle, Command, RunOptions, Runtime, RuntimeDeps,
};

/// Openkin desktop agent.
#[derive(Debug, Parser)]
#[command(name = "rd-agent", version, about)]
struct Cli {
    /// Data directory (default: $RD_AGENT_DATA_DIR or the platform data directory).
    #[arg(long, global = true, value_name = "DIR")]
    data_dir: Option<PathBuf>,

    #[command(subcommand)]
    command: Cmd,
}

#[derive(Debug, Subcommand)]
enum Cmd {
    /// Connect this device by signing in from the browser (no code needed).
    Login {
        /// Server base URL (default: the one built in with OPENKIN_DEFAULT_SERVER_URL).
        #[arg(long)]
        server: Option<String>,
        /// Device name shown to administrators (default: host name).
        #[arg(long)]
        device_name: Option<String>,
        /// Re-enroll even if this device is already enrolled (wipes local data).
        #[arg(long)]
        force: bool,
    },
    /// Enroll this device with a one-time code from your administrator.
    Enroll {
        /// Server base URL, e.g. https://track.example.com
        #[arg(long)]
        server: String,
        /// One-time enrollment code.
        #[arg(long)]
        code: String,
        /// Device name shown to administrators (default: host name).
        #[arg(long)]
        device_name: Option<String>,
        /// Re-enroll even if this device is already enrolled (wipes local data).
        #[arg(long)]
        force: bool,
    },
    /// Start a work session and track until interrupted (Ctrl-C stops the session).
    Run {
        /// Project to book the session to.
        #[arg(long)]
        project: Option<String>,
        /// Task to book the session to.
        #[arg(long)]
        task: Option<String>,
        /// Use the simulated platform instead of the native collectors (required on
        /// Linux, which has no native collectors).
        #[arg(long)]
        simulate: bool,
        /// Seed for the simulated platform and screenshot slots.
        #[arg(long)]
        seed: Option<u64>,
        /// With --simulate: report this app in the foreground all the time (e.g.
        /// `com.google.Chrome`, to try the browser extension).
        #[arg(long, value_name = "APP_ID", requires = "simulate")]
        foreground_app: Option<String>,
        /// Stop the session and exit after this many seconds.
        #[arg(long, value_name = "SECS")]
        duration: Option<u64>,
        /// Do not start a session automatically (use --stdin-control to start one).
        #[arg(long)]
        no_auto_start: bool,
        /// Read commands from stdin: `start [project]`, `pause`, `resume`, `stop`, `quit`.
        #[arg(long)]
        stdin_control: bool,
    },
    /// Family device: ask your parent for more time today (or to unblock a site). Sent now,
    /// or kept and sent when the computer is back online; the answer shows in `status`.
    Ask {
        /// 15, 30 or 60 more minutes today.
        #[arg(long, value_parser = ["15", "30", "60"], required_unless_present = "site", conflicts_with = "site")]
        minutes: Option<String>,
        /// A site to unblock (its domain, e.g. scratch.mit.edu).
        #[arg(long)]
        site: Option<String>,
        /// A note for your parent (at most 140 characters).
        #[arg(long)]
        note: Option<String>,
        /// Print JSON.
        #[arg(long)]
        json: bool,
    },
    /// Show enrollment, session and outbox status.
    Status {
        /// Print JSON.
        #[arg(long)]
        json: bool,
    },
}

fn main() -> ExitCode {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info"))
        .format_target(false)
        .init();
    // Started by a browser as the extension's native messaging host.
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(family) = browser_host::host_family(&args) {
        return match browser_host::run(&config::data_dir(None), family) {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => {
                log::error!("browser host: {e}");
                ExitCode::from(1)
            }
        };
    }
    let cli = Cli::parse();
    let paths = Paths::new(config::data_dir(cli.data_dir));
    let result = match cli.command {
        Cmd::Login {
            server,
            device_name,
            force,
        } => match server.or_else(|| rd_agent_core::api::default_server_url().map(String::from)) {
            Some(server) => login(&paths, &server, device_name, force),
            None => Err("no server built in: pass --server <url>".into()),
        },
        Cmd::Enroll {
            server,
            code,
            device_name,
            force,
        } => enroll(&paths, &server, &code, device_name, force),
        Cmd::Run {
            project,
            task,
            simulate,
            seed,
            foreground_app,
            duration,
            no_auto_start,
            stdin_control,
        } => run(
            &paths,
            RunArgs {
                project,
                task,
                simulate,
                seed,
                foreground_app,
                duration,
                auto_start: !no_auto_start,
                stdin_control,
            },
        ),
        Cmd::Ask {
            minutes,
            site,
            note,
            json,
        } => ask(&paths, minutes, site, note, json),
        Cmd::Status { json } => status(&paths, json),
    };
    match result {
        Ok(code) => code,
        Err(e) => {
            eprintln!("error: {e}");
            ExitCode::from(1)
        }
    }
}

fn enroll(
    paths: &Paths,
    server: &str,
    code: &str,
    device_name: Option<String>,
    force: bool,
) -> Result<ExitCode, String> {
    let creds = credential_store(paths);
    let identity = setup::enroll(paths, creds.as_ref(), server, code, device_name, force)?;
    println!(
        "Enrolled device {} (organization {}).",
        identity.device_id, identity.organization_id
    );
    Ok(ExitCode::SUCCESS)
}

/// Signs in from the browser: prints the page and the code to check, opens the browser
/// when it can, waits for the confirmation and then enrolls with the code it brings.
fn login(
    paths: &Paths,
    server: &str,
    device_name: Option<String>,
    force: bool,
) -> Result<ExitCode, String> {
    let creds = credential_store(paths);
    if setup::is_enrolled(paths, creds.as_ref())? && !force {
        return Err("this device is already enrolled (use --force to re-enroll)".into());
    }
    let lang = rd_agent_core::i18n::Lang::En;
    let os = rd_agent_core::api::Os::current();
    let start = setup::start_sign_in(server, device_name, os, lang)?;
    // CCc-3: re-linking a computer connected to a family, this device first says (signed with
    // its key) that the computer is leaving for this request; without that the old family keeps
    // it protected until one of its parents allows it to go.
    if force {
        match setup::announce_leaving(paths, creds.as_ref(), &start.request_id) {
            Ok(true) => println!("This computer told its current family it is leaving."),
            Ok(false) => {}
            Err(e) => eprintln!(
                "Couldn't tell this computer's current family it is leaving ({e}); a parent there will need to allow it."
            ),
        }
    }
    println!(
        "To connect this computer, sign in at:\n\n    {}\n",
        start.approve_url
    );
    println!(
        "Your browser will show the code {} \u{2014} check they match, then confirm.",
        start.user_code
    );
    if !open_browser(&start.approve_url) {
        println!("(Open the address above in your browser.)");
    }
    println!("Waiting for you to confirm in the browser… (Ctrl-C to stop)");
    let end = setup::wait_for_sign_in(
        &start,
        || setup::poll_sign_in(&start, lang),
        |d| {
            std::thread::sleep(d);
            true
        },
        chrono::Utc::now,
    );
    match end {
        setup::SignInEnd::Approved(code) => {
            // A linked computer enrols with its own device key (OK-157).
            let identity = setup::enroll_linked(
                paths,
                creds.as_ref(),
                &start.server,
                &code,
                Some(start.device_name.clone()),
                force,
                lang,
            )?;
            println!(
                "Connected device {} (family {}).",
                identity.device_id, identity.organization_id
            );
            Ok(ExitCode::SUCCESS)
        }
        other => {
            Err(setup::sign_in_end_message(&other, lang)
                .unwrap_or_else(|| "signing in stopped".into()))
        }
    }
}

/// Opens `url` in the default browser, best effort (only web pages).
fn open_browser(url: &str) -> bool {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return false;
    }
    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = std::process::Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", url]);
        c
    } else if cfg!(target_os = "macos") {
        let mut c = std::process::Command::new("open");
        c.arg(url);
        c
    } else {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(url);
        c
    };
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .is_ok()
}

struct RunArgs {
    project: Option<String>,
    task: Option<String>,
    simulate: bool,
    seed: Option<u64>,
    foreground_app: Option<String>,
    duration: Option<u64>,
    auto_start: bool,
    stdin_control: bool,
}

fn run(paths: &Paths, args: RunArgs) -> Result<ExitCode, String> {
    let creds = credential_store(paths);
    let (identity, credential) = setup::load_for_run(paths, creds.as_ref())?;
    if identity.is_family() {
        // A family device: the sync loop; Track capture never starts (OK-115b AC4).
        return run_family(paths, creds.as_ref(), &identity, credential, &args);
    }
    let seed = args.seed.unwrap_or_else(rand::random);
    type Collectors = (
        Box<dyn InputCounter>,
        Box<dyn ForegroundApp>,
        Arc<dyn ScreenCapturer>,
        &'static str,
    );
    let (input, foreground, capturer, platform_name): Collectors = if args.simulate {
        (
            Box::new(simulated::SimInput::new(seed)),
            Box::new(match &args.foreground_app {
                Some(id) => simulated::SimForeground::pinned(id),
                None => simulated::SimForeground::new(seed),
            }),
            Arc::new(simulated::SimCapturer::new(seed)),
            "simulated platform",
        )
    } else {
        let n = native::platform().ok_or(
            "this OS has no native collectors (Linux is a development target); pass --simulate",
        )?;
        (n.input, n.foreground, n.capturer, "native collectors")
    };
    let outbox = open_outbox(paths, creds.as_ref())?;
    let cfg = AgentConfig::new(identity.clone());
    let (runtime, handle) = Runtime::new(
        cfg,
        RuntimeDeps {
            clock: Arc::new(SystemClock::new()),
            input,
            foreground: Box::new(BrowserAware::new(foreground, &paths.root)),
            capturer,
            transport: Arc::new(http::UreqTransport::new()),
            credentials: creds.clone(),
            outbox,
            device_credential: credential,
            seed: Some(seed),
            signer: setup::load_signer(paths, creds.as_ref())?.map(Arc::new),
        },
    )
    .map_err(|e| e.to_string())?;

    let ctrl = handle.clone();
    ctrlc::set_handler(move || {
        log::info!("interrupted; stopping the session");
        ctrl.send(Command::Shutdown(StopReason::User));
    })
    .map_err(|e| format!("cannot install signal handler: {e}"))?;
    if args.stdin_control {
        spawn_stdin_control(handle);
    }

    let mut opts = RunOptions::new();
    if args.auto_start {
        opts.auto_start = Some((args.project, args.task));
    }
    opts.max_duration = args.duration.map(Duration::from_secs);
    log::info!("agent running ({platform_name}, seed {seed})");
    let summary = runtime.run(opts).map_err(|e| e.to_string())?;
    if summary.revoked {
        setup::mark_revoked(paths, &identity)?;
        eprintln!("This device was revoked by your organization. Tracking has stopped and local data was erased.");
        return Ok(ExitCode::from(3));
    }
    if let Some(block) = summary.license_block {
        eprintln!(
            "{}. Your credential and {} queued event(s) are kept; tracking resumes when the licence is restored.",
            block.message(),
            summary.outbox_depth
        );
        return Ok(ExitCode::from(4));
    }
    if summary.outbox_depth > 0 {
        println!(
            "Stopped. {} event(s) are queued and will be sent next time the agent runs.",
            summary.outbox_depth
        );
    } else {
        println!("Stopped. All events were delivered.");
    }
    Ok(ExitCode::SUCCESS)
}

/// Family mode: the signed rules, the long-poll and the heartbeat until Ctrl-C, the duration,
/// or 401 `device_revoked` (exit code 3; the rules keep applying).
fn run_family(
    paths: &Paths,
    creds: &dyn rd_agent_core::platform::CredentialStore,
    identity: &rd_agent_core::identity::DeviceIdentity,
    credential: String,
    args: &RunArgs,
) -> Result<ExitCode, String> {
    let duration = args.duration;
    let mut agent = family::open(paths, creds, identity, credential)?;
    // OK-117: the foreground app for usage.v1 (simulated in CI). Only the foreground source
    // is kept: input counts and screen capture never start on a family device.
    let mut foreground: Option<Box<dyn ForegroundApp>> = if args.simulate {
        let seed = args.seed.unwrap_or_else(rand::random);
        Some(Box::new(match &args.foreground_app {
            Some(id) => simulated::SimForeground::pinned(id),
            None => simulated::SimForeground::new(seed),
        }))
    } else {
        native::platform().map(|n| -> Box<dyn ForegroundApp> {
            Box::new(BrowserAware::new(n.foreground, &paths.root))
        })
    };
    if foreground.is_none() {
        log::info!("no foreground collector on this OS: no usage is counted (pass --simulate)");
    }
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let flag = stop.clone();
    ctrlc::set_handler(move || {
        log::info!("interrupted; stopping");
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
    })
    .map_err(|e| format!("cannot install signal handler: {e}"))?;
    let opts = family::FamilyRun {
        duration: duration.map(Duration::from_secs),
        ..family::FamilyRun::default()
    };
    let fg = foreground
        .as_mut()
        .map(|b| -> &mut dyn ForegroundApp { b.as_mut() });
    let exit = family::run_with_foreground(&mut agent, paths, &stop, &opts, fg);
    match exit {
        family::FamilyExit::Stopped => {
            println!(
                "Stopped. Family rules revision {} applies.",
                agent.applied_revision()
            );
            Ok(ExitCode::SUCCESS)
        }
        family::FamilyExit::Disconnected => {
            eprintln!("{}", agent.status().message.unwrap_or_default());
            Ok(ExitCode::from(3))
        }
    }
}

fn spawn_stdin_control(handle: AgentHandle) {
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            let mut words = line.split_whitespace();
            let cmd = match words.next() {
                Some("start") => Command::Start {
                    project_id: words.next().map(str::to_owned),
                    task_id: words.next().map(str::to_owned),
                },
                Some("pause") => Command::Pause,
                Some("resume") => Command::Resume,
                Some("stop") => Command::Stop(StopReason::User),
                Some("quit") | Some("exit") => Command::Shutdown(StopReason::User),
                Some(other) => {
                    eprintln!("unknown command {other:?} (start [project] [task] | pause | resume | stop | quit)");
                    continue;
                }
                None => continue,
            };
            let quit = matches!(cmd, Command::Shutdown(_));
            if !handle.send(cmd) || quit {
                break;
            }
        }
    });
}

/// `rd-agent ask` (OK-125): one request now, beside the running family loop. Exit 0 when sent
/// or kept for later, 2 when the server (or the signed rules) said no, 3 when this device is no
/// longer connected, 1 on any other failure.
fn ask(
    paths: &Paths,
    minutes: Option<String>,
    site: Option<String>,
    note: Option<String>,
    json: bool,
) -> Result<ExitCode, String> {
    use rd_agent_core::family_requests::{more_time, unblock_site, AskOutcome};
    let creds = credential_store(paths);
    let (identity, credential) = setup::load_for_run(paths, creds.as_ref())?;
    let req = match (minutes, site) {
        (Some(m), _) => more_time(
            m.parse().map_err(|_| "--minutes is 15, 30 or 60")?,
            note.as_deref(),
        ),
        (None, Some(site)) => unblock_site(&site, note.as_deref()),
        (None, None) => return Err("pass --minutes 15|30|60 or --site <domain>".into()),
    };
    let (out, lang) = family::ask(paths, creds.as_ref(), &identity, credential, &req)?;
    let message = out.message(lang);
    if json {
        let v = serde_json::json!({
            "code": out.code(),
            "message": message,
            "request_id": match &out { AskOutcome::Sent(c) => Some(c.id.to_string()), _ => None },
        });
        println!(
            "{}",
            serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?
        );
    } else {
        println!("{message}");
    }
    Ok(match out {
        AskOutcome::Sent(_) | AskOutcome::Queued => ExitCode::SUCCESS,
        AskOutcome::Revoked => ExitCode::from(3),
        AskOutcome::Failed(_) => ExitCode::from(1),
        _ => ExitCode::from(2),
    })
}

/// The family lines of `rd-agent status`: today's time from the signed rules and bonus, and the
/// latest request ("Your parent said yes: +15 min · +15 min from Ana").
fn print_family_requests(f: &serde_json::Value) {
    let b = &f["budget"];
    if b.is_object() {
        let mins = |v: &serde_json::Value| {
            v.as_u64()
                .map_or("no limit".to_owned(), |m| format!("{m} min"))
        };
        let mut line = format!("Today:          {}", mins(&b["daily_minutes"]));
        if b["bonus_minutes"].as_u64().unwrap_or(0) > 0 {
            line.push_str(&format!(
                " + {} min bonus = {}",
                b["bonus_minutes"],
                mins(&b["effective_budget"])
            ));
        }
        if let Some(left) = b["time_left_minutes"].as_u64() {
            line.push_str(&format!(" · {left} min left"));
        }
        println!("{line}");
    }
    let r = &f["requests"];
    if let Some(msg) = r["message"].as_str() {
        let detail = r["latest"]["detail"]
            .as_str()
            .map(|d| format!(" · {d}"))
            .unwrap_or_default();
        println!("Requests:       {msg}{detail}");
    }
    if let Some(n) = r["pending"].as_u64().filter(|n| *n > 0) {
        println!("                {n} waiting to be sent");
    }
}

fn status(paths: &Paths, json: bool) -> Result<ExitCode, String> {
    let identity = config::load_identity(&paths.identity())?;
    let creds = credential_store(paths);
    let enrolled = creds
        .get(secret_names::DEVICE_CREDENTIAL)
        .map_err(|e| e.to_string())?
        .is_some();
    let stored = if paths.outbox().exists()
        && creds.get(secret_names::OUTBOX_KEY).ok().flatten().is_some()
    {
        let outbox = open_outbox(paths, creds.as_ref())?;
        Some(stored_status(&outbox).map_err(|e| e.to_string())?)
    } else {
        None
    };
    if json {
        let v = serde_json::json!({
            "data_dir": paths.root,
            "enrolled": enrolled && identity.as_ref().is_some_and(|i| !i.revoked),
            "identity": identity.as_ref().map(|i| serde_json::json!({
                "server_url": i.server_url,
                "device_id": i.device_id,
                "user_id": i.user_id,
                "organization_id": i.organization_id,
                "policy_key_id": i.policy_signing_key.key_id,
                "revoked": i.revoked,
            })),
            "local": stored,
            "family": identity.as_ref().filter(|i| i.is_family()).and(family::load_status(paths)),
        });
        println!(
            "{}",
            serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?
        );
        return Ok(ExitCode::SUCCESS);
    }
    println!("Data directory: {}", paths.root.display());
    if let Some(f) = identity
        .as_ref()
        .filter(|i| i.is_family())
        .and(family::load_status(paths))
    {
        println!(
            "Family rules:   revision {} (floor {}){} · protection {} (policy {}) · {}",
            f["applied_policy_revision"],
            f["revision_floor"],
            if f["stale"] == true { " · STALE" } else { "" },
            f["protection"].as_str().unwrap_or("?"),
            f["protection_policy"].as_str().unwrap_or("?"),
            f["message"].as_str().unwrap_or(if f["online"] == true {
                "online"
            } else {
                "offline"
            })
        );
        print_family_requests(&f);
    }
    match &identity {
        None => println!("Enrollment:     not enrolled"),
        Some(i) if i.revoked => println!("Enrollment:     REVOKED (device {})", i.device_id),
        Some(i) => {
            println!(
                "Enrollment:     device {} · organization {} · {}",
                i.device_id,
                i.organization_id,
                if enrolled {
                    "credential present"
                } else {
                    "credential MISSING"
                }
            );
            println!("Server:         {}", i.server_url);
        }
    }
    let Some(s) = stored else {
        println!("Local data:     none");
        return Ok(ExitCode::SUCCESS);
    };
    if let Some(a) = &s.agent {
        println!(
            "Session:        {}{}{}",
            a.state,
            a.session_id
                .map(|id| format!(" · {id}"))
                .unwrap_or_default(),
            a.project_id
                .as_deref()
                .map(|p| format!(" · project {p}"))
                .unwrap_or_default()
        );
        println!(
            "Policy:         revision {} ({}) · idle threshold {} s · screenshots {}",
            a.policy_revision,
            a.policy_source,
            a.idle_threshold_seconds,
            if a.screenshots_enabled { "ON" } else { "off" }
        );
        if let Some(msg) = &a.tracking_unavailable_message {
            println!("Notice:         {msg}");
        }
        if let Some(l) = &a.license {
            println!(
                "Licence:        {}{}",
                serde_json::to_value(l.status)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_owned))
                    .unwrap_or_default(),
                l.grace_ends_at
                    .map(|t| format!(" (grace ends {})", rd_agent_core::ts::format(&t)))
                    .unwrap_or_default()
            );
        }
        println!(
            "Last update:    {}",
            rd_agent_core::ts::format(&a.updated_at)
        );
    }
    if let Some(sync) = &s.sync {
        println!(
            "Sync:           last success {} · {}",
            sync.last_success_at
                .map(|t| rd_agent_core::ts::format(&t))
                .unwrap_or_else(|| "never".into()),
            sync.last_error.as_deref().unwrap_or("no errors")
        );
    }
    println!(
        "Outbox:         {} event(s) queued · last sequence {}",
        s.outbox_depth, s.last_sequence
    );
    for (t, n) in &s.outbox_by_type {
        println!("                {n:>6} {t}");
    }
    if !s.recent_rejections.is_empty() {
        println!("Recent rejections:");
        for r in &s.recent_rejections {
            println!("  {} {} {}", r.at, r.event_type, r.reason);
        }
    }
    Ok(ExitCode::SUCCESS)
}
