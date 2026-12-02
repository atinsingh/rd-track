# RoundDigital Track — desktop agent

A Cargo workspace with the platform-independent agent core, the native collectors and
headless CLI, and the tray app employees install (Windows MSI/EXE, macOS DMG).
Design: [`docs/design/01-system-design.md`](../docs/design/01-system-design.md) §5–§8,
agent UI: [`docs/design/02-ux-design.md`](../docs/design/02-ux-design.md) §4.

```
agent/
├── Cargo.toml                 workspace (shared dependency versions, lints)
├── clippy.toml
└── crates/
    ├── rd-agent-core/         library: all agent logic, fully unit-tested
    │   └── src/
    │       ├── state.rs       SessionMachine: Idle/Active/Paused/Suspended/Stopped
    │       ├── activity.rs    per-second samples → UTC-minute buckets, idle attribution
    │       ├── apps.rs        foreground samples → app_usage segments
    │       ├── screenshot.rs  random slot per interval, capture gates, capture pipeline
    │       ├── policy.rs      Ed25519 signed policy, typed settings, work hours, cache
    │       ├── limits.rs      work-limit warnings at 80% / 100% (pure, local only)
    │       ├── reminders.rs   start / stop / "still tracking?" reminders (pure, local only)
    │       ├── outbox.rs      SQLite outbox sealed with ChaCha20-Poly1305, sequence counter
    │       ├── sync.rs        batching, per-event results, backoff, bisection
    │       ├── clock.rs       Clock trait (wall + monotonic), suspend / clock-change detection
    │       ├── platform.rs    InputCounter, ForegroundApp, ScreenCapturer, CredentialStore, HttpTransport
    │       ├── api.rs         wire types + client for every agent endpoint
    │       ├── events.rs      event envelope + strict payload types
    │       ├── identity.rs    persisted enrollment data
    │       ├── runtime.rs     Agent (tick logic) + Runtime (1 Hz loop, network thread,
    │       │                  LiveStatus observer for UIs)
    │       ├── describe.rs    "what this session collects" (same wording as the web)
    │       └── ts.rs          RFC 3339 UTC formatting
    ├── rd-agent/              library + binary: enroll / run / status
    │   └── src/
    │       ├── lib.rs         shared by the CLI and the tray app
    │       ├── main.rs        CLI (clap)
    │       ├── setup.rs       enrollment, opening the outbox, credential store choice
    │       ├── native/        native collectors behind cfg(target_os)
    │       │   ├── windows.rs low-level hooks (counts only), GetLastInputInfo, process image, GDI capture
    │       │   ├── macos.rs   CGEventSource counters/idle, NSWorkspace, CGDisplayCreateImage
    │       │   └── logic.rs   pure helpers unit-tested on every OS (counter wraparound, …)
    │       ├── http.rs        ureq + rustls transport, env proxies with NO_PROXY
    │       ├── credentials.rs 0600 file store (default) / OS keychain (feature `keychain`)
    │       ├── simulated.rs   seeded fake input, rotating fake apps, solid-colour screen
    │       └── config.rs      data directory layout, device.json
    └── rd-agent-desktop/      Tauri 2 tray app (see "Desktop app" below)
        ├── src/               main.rs (commands), controller.rs (runtime thread),
        │                      tray.rs, view.rs (pure view model, unit-tested)
        ├── ui/                popover: src/app.ts → public/app.js (committed), no framework
        ├── capabilities/      the web view's command allowlist
        ├── icons/             app + tray icons (idle / tracking / paused)
        ├── macos/             Info.plist (LSUIElement, usage text), entitlements
        └── tauri.conf.json    bundle (MSI, NSIS, DMG), identifier, updater
```

## Build and test

```sh
cd agent
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --check
cargo build --release -p rd-agent                 # target/release/rd-agent
cargo build --release -p rd-agent --features keychain
cargo build -p rd-agent-desktop                   # tray app (debug)
```

Requires a C compiler (SQLite is compiled in via `rusqlite/bundled`). MSRV 1.82 for the
core and CLI; the tray app needs Rust ≥ 1.85 and, on Linux, the WebKitGTK/tray
development packages:

```sh
sudo apt-get install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev
```

Because `rd-agent-desktop` is a workspace member, `cargo … --workspace` on Linux needs
those packages too. CI: [`.github/workflows/agent.yml`](../.github/workflows/agent.yml)
(clippy + tests on Ubuntu, Windows and macOS; installers on every push touching
`agent/**`, on `workflow_dispatch` and on `agent-v*` tags).

**Cross-checking from Linux.** `cargo check`/`clippy --target x86_64-pc-windows-msvc`
and `--target aarch64-apple-darwin` type-check every crate including the native modules
and the tray app, but the C build scripts (`ring`, bundled SQLite) need a C compiler for
the target. Without an MSVC/Apple SDK, point `CC_<target>`/`AR_<target>` at a stub that
writes empty objects — fine for `check`, which never links; never use it for builds.

## Using the binary

```sh
rd-agent login [--server https://track.example.com] [--device-name NAME] [--force]   # default server: https://rounddigital.co
rd-agent enroll --server https://track.example.com --code ABCDEFGHJK [--device-name NAME] [--force]
rd-agent run [--simulate] [--project ID] [--task ID] [--seed N] [--duration SECS] [--stdin-control] [--no-auto-start]
rd-agent status [--json]
```

* `login` connects by signing in from the browser: it prints the sign-in address and the
  code the browser will show (`ABCD-2345`), opens the browser when it can, waits for the
  person to confirm, then enrolls exactly as `enroll` does. `enroll --code` stays for
  codes from an administrator and for scripts.
* `run` starts a session immediately (unless `--no-auto-start`) and tracks until Ctrl-C /
  SIGTERM (session stopped with reason `user`), or until `--duration` elapses. On exit it
  attempts a final sync for up to 10 s; anything left stays in the outbox for next time.
* `--stdin-control` accepts `start [project] [task]`, `pause`, `resume`, `stop`, `quit`.
* Without `--simulate` the native collectors are used (Windows, macOS); Linux has none
  and requires `--simulate`.
* Exit codes: `0` ok, `1` error, `3` device revoked (local data wiped), `4` tracking
  unavailable for licensing reasons (credential and outbox kept).
* Data directory: `--data-dir`, else `$RD_AGENT_DATA_DIR`, else
  `~/.local/share/rd-agent` (Linux, honouring `$XDG_DATA_HOME`),
  `~/Library/Application Support/Clerwork` (macOS),
  `%APPDATA%\Clerwork` (Windows); an older install's `RoundDigital Track` folder is moved there on first launch. Contents: `device.json` (non-secret
  enrollment data, `0600`), `outbox.db` (encrypted outbox + signed-policy cache),
  `secrets/` (file credential store, dir `0700`, files `0600`).
* Logging: `RUST_LOG=debug rd-agent run …`. Logs contain event types and counts only —
  never payloads, credentials or presigned URLs.

CI end-to-end (design §10): enroll with a code from the API, then
`rd-agent run --simulate --project <id> --seed 1 --duration 120` and reconcile the report.
The simulated platform is deterministic per seed (seed `86` puts the first screenshot
slot within the first second when the project policy enables screenshots).

## How it works

* **One tick loop, one network thread.** `Runtime` ticks the `Agent` at 1 Hz on the
  calling thread. All HTTP (sync every 5 s, heartbeat every 60 s, policy every 5 min,
  screenshot uploads) runs on a worker thread, so a slow network can never stretch a tick
  (which would look like a suspend) or delay a stop. Commands arrive on a channel and are
  applied between ticks immediately — a stop takes effect in milliseconds.
* **Capture only in `Active`.** Collectors run only from `Active` ticks. Leaving `Active`
  removes input hooks (`InputCounter::set_capturing(false)`), flushes the last partial
  second, and closes every `CaptureGate`, which cancels any screenshot job that has not
  yet captured. After a stop, the next tick samples nothing.
* **Time comes from the monotonic clock** (one that includes suspend: `CLOCK_BOOTTIME` on
  Linux, `CLOCK_MONOTONIC` on macOS, QPC on Windows). A tick whose monotonic delta exceeds
  2× tick is a suspend → `data_gap.v1 {reason: suspended}` and no seconds for that span;
  a wall jump without a monotonic jump is `clock_change`.
* **Activity.** Each second is classified active / idle / pending / missing. When an
  inactive run reaches `idle.threshold_seconds`, the whole run becomes idle back to its
  first second; buckets holding pending seconds are held (≤ threshold) until the run
  resolves. A bucket is never emitted twice for the same minute (pause/resume within a
  minute continues the "parked" bucket; seconds that would land in an already-emitted
  minute after a backwards clock change are dropped).
* **Idle return** (Stage 4 F1). When input resumes after an idle run while the session is
  `Active`, the runtime publishes `Notice::IdleReturn` and keeps one pending `IdlePrompt`
  in `LiveStatus` (span = the run's first second → the first second with input, the same
  seconds the buckets count as idle). Pause, stop, suspend and clock changes end a run
  without a return, so they never prompt. A newer run replaces an unanswered prompt (the
  older span is kept; nothing is sent); so does a restart (prompts are not persisted).
  `Command::ResolveIdle` queues `idle.decision.v1` in the outbox for the session the run
  happened in. `idle.prompt_on_return = false` never prompts and never sends. The CLI
  never prompts, so its idle time is always kept.
* **Outbox.** Each envelope is sealed whole with ChaCha20-Poly1305 (AAD binds it to its
  `event_id`); the key is a 32-byte secret in the credential store. `sequence` is allocated
  in the same SQLite transaction as the insert. Over the cap (50 000 droppable events or
  `offline.metadata_buffer_days`), the oldest `activity_bucket`/`app_usage` events are
  dropped; `session.*`, `data_gap` and `idle.decision` events never are.
* **Crash recovery.** The open session is snapshotted every 10 s. On restart within 10
  minutes it is resumed with `data_gap {reason: offline_agent_stopped}`; otherwise it is
  closed with `session.stopped {reason: shutdown}` at the last time the agent was seen.
* **Work-limit warnings** (Stage 4 F4, `limits.rs`). While a session is `Active` the
  network thread fetches `GET /v1/device/work-limits?exclude_session_id=<running>` at
  start / resume and every 5 minutes. The server leaves the running session out; the
  agent adds its own count of it (active + idle seconds of its emitted buckets plus the
  open, not-yet-emitted minute — the same definition as the uploaded buckets) and of any
  session started after the copy was computed. Like the server, a session counts on the
  local day and ISO week it **started** on. At 80% and 100% of a daily or weekly limit
  the runtime raises `Notice::LimitWarning` once per threshold and period (daily keyed
  by `today.date`, weekly by `week.period_start`; when 100% is already reached only that
  one shows). Offline, the last good copy is kept until its `today.date` is no longer
  today in its `timezone`. A limit never stops or pauses anything, and nothing is
  checked while paused. `LiveStatus::limits` carries today's / this week's progress.
* **Reminders** (Stage 4 F3, `reminders.rs`). Employee-controlled settings (all on by
  default; "my hours" Mon–Fri 09:00–17:30 device-local time) are changed with
  `Command::SetReminderSettings`. `GET /v1/device/schedule-today` is fetched at startup,
  hourly and when the local date changes. Today's window: `day_off` → none; scheduled
  with a shift → the shift; scheduled without one → none (not a working day); not
  scheduled, never fetched, or `404` from an older server → my hours on my workdays.
  Reminders (`Notice::Reminder` + `LiveStatus::reminder`, at most one, answered with
  `Command::ResolveReminder`): **start** at window start + 10 min while inside the
  window, nothing tracking and no time tracked today ("Not today" suppresses it for the
  day); **stop** at window end + 10 min, the first `Active` moment from then on (a
  session started after that gets no stop reminder, its hourly check counts from its
  start); **still tracking?** every 60 min after that while the same session stays
  active (it follows the session past midnight). "Stop tracking" is the person's own
  stop (`reason: user`). A paused session gets nothing, and a reminder whose condition
  no longer holds (session started, paused or stopped; window over) is withdrawn.
* **Local nudge state.** Outbox metadata (sealed like the rest): `work_limits` (last good
  copy, uncounted sessions, highest warning shown per period) and `reminders` (settings,
  today's schedule, what was shown today and the "still tracking?" cadence), so a
  restart repeats nothing. Neither adds an event, a heartbeat field or any other request
  body: both endpoints are plain GETs.
* **Revocation** (`401 device_revoked` anywhere, or heartbeat `credential_status:
  "revoked"`): stop locally without an event, wipe the outbox, delete the credential and
  outbox key, mark `device.json` revoked, exit 3.
* **Licensing** (`403 subscription_inactive` / `403 seat_unavailable` from any agent
  endpoint, including screenshot upload intents): soft stop. The open session is stopped
  with `session.stopped {reason: policy}` (queued; delivered later or rejected), all
  collection stops, new sessions are refused, the credential and outbox are kept. The
  network thread then sends nothing but a heartbeat at most every 15 minutes; the first
  2xx heartbeat clears the block (headless `run` then starts a new session). The block is
  persisted, so a restart does not start collecting either; the first heartbeat after a
  process start is sent immediately. The heartbeat `license {status, grace_ends_at?}` is
  parsed leniently and shown by `rd-agent status`.

## Privacy guarantees enforced in code

* `InputCounter` can only return counts and seconds-since-last-input; `ForegroundApp`
  only an identifier and a name, plus a hostname from the browser extension (below). There
  is no API through which a key code, typed text, clipboard, window title, page or URL
  could reach the core.
* Payload structs are closed (`deny_unknown_fields`, no free-form maps). `domain` is set
  only as described in *Website domains*; `apps.capture_app_name = false` disables app
  usage entirely; `apps.capture_window_titles` is ignored.
* Screenshots are blurred on the computer, before encoding, when the policy has
  `screenshots.blur` (or the upload intent says so): `screenshot::blur` averages cells of
  about 1/80 of the width (at least 16 px) and blends them back to full size, so text
  can't be read but windows and colours can be told apart.
* Screenshots: only when the signed policy for the session's project enables them, only
  in `Active`, inside work hours, with no excluded app in front, and only after the server
  issued an upload intent — so never offline. Bytes go straight to the presigned URL (no
  device credential is sent there).
* Native collectors: the Windows hook procedures never dereference the event structure
  (no virtual-key or scan code is read), hooks exist only while `Active`; macOS uses
  aggregate HID counters, not an event tap. Foreground lookups return a process image /
  bundle id and display name — no API that returns a window title or URL is called.
  macOS capture refuses to run without Screen Recording rather than upload a
  wallpaper-only frame.
* Work limits and reminders are local nudges: no event, no telemetry, nothing about
  them is sent; the agent only reads its own user's limits and schedule.
* Tray app: the session-start notice is generated from the verified policy with the
  web's wording; the web view cannot reach the network, filesystem or shell (command
  allowlist + CSP); permission prompts are shown at most once per install.

## Website domains (Pro): the browser extension

Websites are a browser's business, not the operating system's, so the agent never reads a
URL itself. The Track extension (`browser-extension/`: Chrome, Edge, Brave and Chromium
from one build, Firefox from another) tells the app the hostname of the active tab, and
only when the app asks:

```text
extension ──native messaging──▶ host (the app's own binary, started by the browser)
                                   │ writes <data-dir>/browser/<family>.json  {domain, at, instance}
agent ── writes <data-dir>/browser/wanted (renewed every minute) ──▶ read by the host
```

* **Asked for, never pushed.** The agent writes `wanted` only while a session is `Active`
  and its signed policy has `apps.capture_domains` (Pro); the mark expires after two
  minutes unless renewed, and is deleted (with any stored domain) on pause, stop, or a
  policy without domains. Without it the host stores no domain and answers the
  extension `{"collect": false}`, so the extension sends none, only a check-in every 30
  seconds; a session therefore starts getting domains within about 30 seconds.
* **Only a hostname.** `domainOf` (`browser-extension/src/domain.js`) keeps the
  lowercased hostname of `http(s)` pages, without `www.`; browser pages, files,
  extension pages and IP-v6 literals give nothing. The host and the agent normalise it
  again (`[a-z0-9.-]`, ≤ 253), and the server refuses anything else.
* **Only the window in front.** A report is used only when the foreground app is a
  supported browser of that family (bundle ids / executables in `browser.rs`) and is at
  most 90 s old. Private windows are never looked at (`"incognito": "not_allowed"`, and
  an unfocused or private window counts as no site). Each browser profile is its own
  `instance`; one profile losing focus never clears another's report.
* **Segments split by domain**, so `app_usage` reads "Chrome · github.com 12 min".
* **Heartbeats** report which families were heard from in the last 5 minutes
  (`browser_extensions`), shown on Admin › Devices and My computers; the app shows a
  banner during a session that wants domains when no browser has the extension.

**Host registration.** The browser launches the host from a manifest naming the app's
executable (`digital.round.track`). The desktop app writes it at every start for the
current user, for each installed browser: `~/Library/Application Support/<browser>/NativeMessagingHosts/`
on macOS, `~/.config/<browser>/NativeMessagingHosts/` and `~/.mozilla/native-messaging-hosts/`
on Linux, and `HKCU\Software\{Google\Chrome,Microsoft\Edge,Chromium,Mozilla}\NativeMessagingHosts`
pointing at manifests in the data folder on Windows. Started with `chrome-extension://<id>/`
(or Firefox's manifest path and add-on ID), the binary runs as the host and nothing else.

**IDs.** Chromium: `gagmoddppfppofnboknnmkiakhjmacln`, fixed by the public `key` in
`manifest.chromium.json` (store builds get their own IDs: add them at build time with
`RD_CHROMIUM_EXTENSION_IDS=id1,id2` so the host accepts them). Firefox:
`browser@track.round.digital`.

**Deploying it.** Publish the zips CI builds (`browser-extension` artifact) to the Chrome
Web Store, Edge Add-ons and addons.mozilla.org, and set `BROWSER_EXTENSION_CHROME_URL`,
`BROWSER_EXTENSION_EDGE_URL`, `BROWSER_EXTENSION_FIREFOX_URL` on the API so My computers
links to them. Organizations force-install it with their browser policies
(`ExtensionInstallForcelist` for Chrome and Edge, `ExtensionSettings` for Firefox), using the
IDs shown on Admin › Devices.

```sh
cd browser-extension && node build.mjs     # dist/chromium, dist/firefox (load unpacked to try)
node --test test/*.test.mjs                 # domain extraction and the extension's logic
../../scripts/e2e-browser.sh                # real Chromium + extension + host + agent + API
```

On Linux (simulated collectors) `rd-agent run --simulate --foreground-app org.chromium.Chromium`
keeps a browser in front, so the whole chain can be tried; the e2e script does exactly that.

## Credential storage

Development and CI use `FileCredentialStore` (`secrets/`, `0600`). Production uses the OS
keychain: build with `--features keychain` (the `keyring` crate: Windows Credential
Manager, macOS Keychain, Linux kernel keyutils — the latter does not survive a reboot,
which is fine because Linux is a development target only). `RD_AGENT_CREDENTIAL_STORE=file`
forces the file store in a keychain build. The tray app always uses the keychain on
Windows and macOS (service `rd-agent:<data dir>`) and the file store on Linux.

## Native collectors

Implemented in `crates/rd-agent/src/native/` behind `cfg(target_os)`; the core needed no
new traits (only an optional `ScreenCapturer::capture_scaled` so the OS can scale while
capturing). "Compiles" = `cargo clippy -D warnings` passes for the target (cross-checked
from Linux and in CI on the real OS); "verified on hardware" = exercised by a person on a
real machine. **Nothing in this table has been verified on hardware yet** — CI runs the
unit tests on Windows and macOS runners but cannot generate real input or grant
permissions.

| | Windows (`windows-sys` 0.61) | macOS (`objc2-*` 0.3) | Linux |
|---|---|---|---|
| Input counts | `SetWindowsHookExW(WH_KEYBOARD_LL / WH_MOUSE_LL)` on a dedicated message-loop thread, installed on `set_capturing(true)` and removed on `false`. The hook procs read only `wParam` (message kind: key-down / any mouse message), bump an atomic and call `CallNextHookEx`; `lParam` (`KBDLLHOOKSTRUCT`, `MSLLHOOKSTRUCT`) is never dereferenced. | Deltas of `CGEventSourceCounterForEventType(HIDSystemState, …)` for key-down and mouse move/drag/button/scroll (wraparound-safe). No event tap. | simulated |
| Idle time | `GetLastInputInfo` vs `GetTickCount` (wraps every 49.7 days; handled) | `CGEventSourceSecondsSinceLastEventType(HIDSystemState, kCGAnyInputEventType)` | simulated |
| Foreground app | `GetForegroundWindow` → `GetWindowThreadProcessId` → `OpenProcess(QUERY_LIMITED)` → `QueryFullProcessImageNameW`. Identifier = exe file name (`Code.exe`), name = version-resource `FileDescription` (cached per path) or the exe stem. Window titles never read. | `NSWorkspace.sharedWorkspace.frontmostApplication` → `bundleIdentifier`, `localizedName`. The CLI ticks on the main thread and pumps the run loop for workspace notifications; the tray app's main thread runs it anyway. | simulated |
| Screen capture | GDI `StretchBlt` (HALFTONE) of the primary monitor straight into a DIB of `max_width_px` → BGRA→RGBA. Permission `not_required`. | `CGDisplayCreateImage(CGMainDisplayID())` drawn into an RGBA bitmap context of `max_width_px`. `CGPreflightScreenCaptureAccess()` before every capture (no permission → no capture, never the wallpaper-only image). | simulated |
| Permissions reported | all `not_required` | `screen_recording`: preflight result. `input_monitoring`: `granted` if `CGPreflightListenEventAccess`, `denied` if the counters were judged broken (below), else `not_required`. | simulated |
| Credential store | Windows Credential Manager (`keyring`) | Keychain (`keyring`) | file store (`0600`) in the tray app |
| Status | compiles · unit-tested pure logic · **not verified on hardware** | compiles · unit-tested pure logic · **not verified on hardware** | simulated, used by CI e2e |

**macOS Input Monitoring.** The counter approach needs no event tap, so we expect no
Input Monitoring prompt; Apple does not document whether `CGEventSourceCounterForEventType`
is gated on recent releases. The agent therefore self-checks: if the idle timer shows input
for 30 s while every counter stays flat, counts are reported unavailable (`partial` /
`permission_missing` buckets, `input_monitoring: denied` in the heartbeat) and the tray
offers the permission. **Verify on macOS 13/14/15 before the pilot.**

**Known gaps (follow-ups).** `primary_monitor_only = false` falls back to the primary
monitor on both OSes. `CGDisplayCreateImage` is deprecated (ScreenCaptureKit
`SCScreenshotManager`, macOS 14+, is the replacement; on macOS 15 the legacy API may show
the periodic "is capturing your screen" reminder). Windows DXGI Desktop Duplication would
be cheaper than GDI. The CLI process is not DPI-aware on Windows (it captures the scaled
desktop); the tray app is per-monitor DPI-aware through Tauri's manifest. The Windows
"secure desktop" (UAC, lock screen) yields no foreground app and a failed capture, which
is the intended outcome.

## Desktop app (`rd-agent-desktop`)

A Tauri 2 tray / menu-bar app embedding the same `Runtime` (native collectors; simulated
on Linux, or with `RD_AGENT_SIMULATE=1`). It matches the approved mockup (Agent.dc):

* **Language** (G27): English or French. The heartbeat says the person's language (their
  choice in the web app, else their organization's); the app remembers it in the data
  directory (`locale`) and otherwise follows the computer's language. Rust texts live in
  `rd_agent_core::i18n` (English and French side by side, checked by the compiler), the
  popover's own in `ui/src/i18n.ts`; `AppView.lang` tells the UI which one to use. The
  examples below are the English.

* **Popover** (dark, `#0B0C0F`): red tracking dot + `TRACKING` / `PAUSED` / `NOT TRACKING`
  and the session's active time `H:MM:SS`; camera badge "Screenshots on for this project ·
  about every N min" when the session's policy enables them; Project / Task pickers;
  Start (idle) or Pause|Resume / Stop (Pause|Resume only inside office hours); "Today 6h 42m · activity 71%" (this device, from
  emitted buckets); sync line ("Synced 12 s ago", "Offline · 3 queued"); "My dashboard →".
* **Session-start notice** (light): "Start a session on <project>?" listing what the
  session collects, generated from the project's *verified* policy with
  `rd_agent_core::describe::describe_collection` — a line-for-line port of
  `packages/contracts/src/describe.ts` (tests pin the strings). If the project's policy
  cannot be fetched within 4 s the notice says so (screenshots stay off until it arrives);
  if a later policy *expands* collection mid-session, a banner asks the employee to review.
* **Welcome back** (idle return, dark): "You were away for N min", the times and project,
  and three choices — keep it as working time, remove it, or move it to another project
  (picker from the device's project list; "Goes to your manager for approval, like any
  correction."). The popover opens near the tray icon without taking focus, so keys typed
  on returning stay in the person's app. Only the person answers (`resolve_idle`).
* **Work limits** (F4): a "Work limit · 5h 12m of 8h today" line under Today when a
  limit applies, and a banner at 80% / 100% — "80% of today's 8 h limit", "You've
  reached this week's 40 h limit" — with one line, "Tracking continues — this is a
  heads-up from your organization's work limits.", and one button, "Got it".
* **Reminders** (F3): a card at the top of the popover — "Ready to start tracking?" /
  "Your hours started at 09:00." with "Start tracking" (the usual start flow: project,
  then the session-start notice) and "Not today"; "Your hours ended at 17:30" / "This
  session is still tracking." and "Still tracking?" / "Your hours ended at 17:30." with
  "Stop tracking" and "Keep tracking" ("shift" instead of "hours" when the
  organization's schedule sets them). "Reminders" at the bottom opens the settings:
  master switch, start / end / hourly switches and "My hours" (start, end, workdays),
  or "Your organization's schedule sets these hours" when a schedule applies.
* There are no native OS notifications (none of the existing notices use one): for an
  idle return, a reminder or a limit warning the popover opens near the tray icon
  without taking focus. Nothing about limits or reminders is shown while paused.
* **Signing in** is the main way to connect (like the GitHub CLI or Slack's desktop app):
  *Sign in with your browser* → the app asks the server for a link request
  (`POST /v1/devices/link-requests`), opens the returned `approve_url` in the browser and
  shows the short code the web page shows too ("check they match"). The person signs in
  there with whatever their organization uses (password, MFA, SSO, SAML) and confirms; a
  single poller thread (`POST …/link-requests/{id}/token` with the poll secret only the app
  knows, every `interval_seconds` but never faster than 2 s, backing off on `429` and
  network errors, giving up at `expires_at`) collects the one-time enrollment code and
  enrolls with it. *Cancel* stops the poller (a generation counter, so a cancelled or
  replaced sign-in's answer is ignored); *Open the browser again* reopens the page;
  cancelling in the browser (`410 link_denied`) or running out of time (`410
  link_expired`) shows one line on the sign-in screen. The app connects to
  `https://rounddigital.co` (`rd_agent_core::api::PRODUCTION_SERVER_URL`) unless a build
  sets `RD_DEFAULT_SERVER_URL` (empty: no built-in server, so the field always shows) or
  the computer was connected to another server before; *Other server* in the footer picks
  another one, and a non-default server shows as a "Server · host · Change" line. The
  screens: a three-step welcome (sign in in the browser, check the code, connected) with a
  step bar; the wait screen with the code in tiles, a countdown to `expires_at`, *Open the
  browser again*, *Browser didn't open?* (shows the address) and *Cancel*; and, once the
  enrolled app starts, a one-time *You're connected* screen. The state
  machine is `signin.rs`; polling decisions are pure functions in `rd-agent`'s `setup.rs`.
* **Enrollment links.** The app registers `rdtrack://` (Tauri deep-link plugin; single
  instance, so on Windows and Linux a second launch hands the link to the running app).
  `rdtrack://enroll?server=…&code=…` — from My computers on the web or the admin's code
  dialog — fills in the enrollment form and opens it; the person checks the server
  address ("Filled in from a link…") and presses Connect. A link never enrolls on its own
  and is ignored once the computer is connected. Pasting the link into the code field
  works too. Parsing lives in `link.rs` (unit-tested).
* **Enrollment** screens (sign in; "I have a connection code" for the server URL +
  one-time code form, which an enrollment link also opens), **revocation** screen, and banners
  for licence refusal / grace, missing permissions ("Allow…" once, then "Fix in System
  Settings" — never a second prompt, `DEV-03`), work-hours pause, overlap stop, recovery.
* **Tray icon** states idle / tracking / paused, tooltip (and on macOS a title with the
  elapsed time). Left click toggles the popover; right click opens the menu (Open,
  Pause/resume, Stop, Quit). **Quit stops the session first** and waits for the bounded
  final sync. Closing the popover only hides it.
* **Security.** The web view gets no filesystem/shell/HTTP/opener permissions: only the
  app commands listed in `capabilities/main.json` (each an `allow-<command>`
  permission generated by `build.rs`) plus event listening. URLs are opened by Rust from a
  fixed allowlist (dashboard, System Settings panes) or, for signing in, the `approve_url`
  the server returned (only `https://`, or `http://localhost` in development). Strict CSP, no remote content, fonts
  (Inter, JetBrains Mono, OFL) and logos bundled. The device credential lives in the OS
  keychain (file store on Linux).
* **UI source** is `ui/src/app.ts` (TypeScript, no framework). The compiled
  `ui/public/app.js` is committed so `cargo build` needs no Node; rebuild with
  `npm --prefix agent/crates/rd-agent-desktop/ui run build` (CI fails if it is stale).

Run during development:

```sh
cd agent
cargo run -p rd-agent-desktop                      # data dir as for the CLI
RD_AGENT_DATA_DIR=/tmp/rd RD_AGENT_SIMULATE=1 cargo run -p rd-agent-desktop
RD_TRACK_DASHBOARD_URL=https://app.example.com/me cargo run -p rd-agent-desktop
```

"My dashboard" opens the `dashboard_url` the server returns at enrollment (falling back to
`<server>/me` for older servers); `RD_TRACK_DASHBOARD_URL` overrides both. The CLI and the tray app share the data directory layout; do not run both at once.

### Building installers

```sh
cd agent/crates/rd-agent-desktop
npx @tauri-apps/cli@2.12.4 build --bundles msi,nsis                                  # on Windows
npx @tauri-apps/cli@2.12.4 build --target universal-apple-darwin --bundles app,dmg   # on macOS
```

Output: `agent/target/[<target>/]release/bundle/{msi,nsis,dmg,macos}/`. Bundle identifier
`digital.round.track`, product name "RoundDigital Track", MSI upgrade code fixed in
`tauri.conf.json` (never change it — it is how upgrades find the installed product).
CI builds the same unsigned installers on every push touching `agent/**` and uploads them
as workflow artifacts; on `agent-v*` tags (version taken from the tag) they are also
attached to a draft GitHub release.

### Signing, notarization and updates — what you must provide

Without these the installers work but are unsigned: **Windows** SmartScreen shows "Windows
protected your PC" (More info → Run anyway) and IT tools may block the MSI; **macOS**
Gatekeeper refuses to open the app ("cannot be opened because the developer cannot be
verified"; right-click → Open, or `xattr -dr com.apple.quarantine`). Neither is acceptable
for the pilot. Store these as GitHub Actions **secrets** (S) / **variables** (V); each
signing step runs only when its secrets exist.

| Purpose | Name | What it is |
|---|---|---|
| macOS signing | `APPLE_CERTIFICATE` (S) | base64 of a **Developer ID Application** certificate + private key exported as `.p12` (Apple Developer Program, Account Holder creates it) |
| | `APPLE_CERTIFICATE_PASSWORD` (S) | the `.p12` password |
| | `APPLE_SIGNING_IDENTITY` (S) | e.g. `Developer ID Application: RoundDigital SIA (TEAMID1234)` |
| macOS notarization | `APPLE_ID` (S), `APPLE_PASSWORD` (S), `APPLE_TEAM_ID` (S) | Apple ID email, an **app-specific password** for it, and the 10-character team id. (An App Store Connect API key — `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_PATH` — also works with the Tauri bundler but is not wired into the workflow.) |
| Windows signing (certificate) | `WINDOWS_CERTIFICATE` (S), `WINDOWS_CERTIFICATE_PASSWORD` (S) | base64 `.pfx` of an **OV or EV Authenticode** code-signing certificate. Since 2023 CAs issue new OV/EV keys only on hardware tokens/HSMs, so an exportable PFX usually means a cloud HSM product; otherwise use Azure Trusted Signing |
| Windows signing (Azure Trusted Signing, recommended) | `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID` (S); `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE` (V) | a service principal with the "Trusted Signing Certificate Profile Signer" role on an Azure Trusted Signing account + certificate profile (organization identity validation required) |
| Updater signatures | `TAURI_SIGNING_PRIVATE_KEY` (S), `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (S) | generated once with `npx @tauri-apps/cli@2.12.4 signer generate -w ~/.tauri/rd-track.key` — keep the private key offline/backed up; losing it means installed agents can never update again |
| | `TAURI_UPDATER_PUBKEY` (V) | the matching public key (contents of `rd-track.key.pub`); CI writes it into the updater config, replacing the placeholder in `tauri.conf.json` |

No real keys are committed. Debug builds and builds with the placeholder key never install
updates.

**Where updates come from (G10).** The app asks the server it is enrolled with —
`GET /v1/device/update?target&arch&current_version` with its device credential, a minute
after start and then hourly. The API answers from `AGENT_VERSION` and
`AGENT_DOWNLOAD_BASE_URL` (the `agent-v*` release): the bundle URL (`RoundDigital.Track.app.tar.gz`
for macOS, the NSIS `…_x64-setup.exe` for Windows) and the `.sig` the release workflow
published next to it, fetched and cached for ten minutes. No signature, an up-to-date app,
Linux, or an organization that holds updates: `204`, nothing to install. Each organization
chooses under Admin › Devices › App updates: *people choose when* (default — "Version x is
ready", restart when it suits them), *automatically* (installed by itself, only while no
session is open; a running session is never interrupted) or *hold* (nothing offered — to
test a release first, or when IT deploys the MSI, which the updater does not replace). The
update server must be `https://`.

### Deploying with MDM (Pro)

Admin › Devices › *Deploy with MDM* creates a deployment key and the files to push with
the app (Jamf, Kandji, Intune, Group Policy):

* `deployment.json` — `{"server": "https://…", "deployment_key": "rddk_…"}` — placed at
  `/Library/Application Support/RoundDigital Track/deployment.json` (macOS) or
  `%ProgramData%\RoundDigital Track\deployment.json` (Windows); `RD_TRACK_DEPLOYMENT_FILE`
  overrides the path. The app ignores a file without an `https://` server or an `rddk_` key,
  and tolerates the byte-order mark Windows PowerShell writes.
* `rdtrack-deploy-macos.sh` writes that file (run as root after installing the DMG's app).
* `Install-RDTrack.ps1` installs the MSI next to it quietly (`/qn`) and writes the file.

On first launch the app offers signing in with the work account against the deployment's
server (no server field). Under "Other ways to connect" it asks for the person's work
email and calls `POST /v1/devices/enrollment-requests`; the server emails *that person*
an ordinary one-time code, which they type in. The key alone never connects a computer, the answer is
the same whether or not the email exists, and "I have a code from my administrator" keeps
the usual flow. Revoking a key stops new requests; computers already connected stay.

### First run on employee machines

* **macOS.** The DMG installs a menu-bar app (no Dock icon, `LSUIElement`). Requirements:
  macOS 12+. **Screen Recording** is needed only if the organization enables screenshots
  for a project: the tray shows a banner, "Allow…" triggers the system prompt **once per
  install** (`CGRequestScreenCaptureAccess`), after which the button opens System Settings
  → Privacy & Security → Screen Recording; macOS requires relaunching the app after
  granting. Until granted, no screenshots are taken (the heartbeat reports
  `screen_recording: denied`). **Input Monitoring** is not expected to be needed (see
  above); if the self-check finds the counters blocked, the same once-only flow is offered
  for Input Monitoring. **Accessibility** is not used. MDM can pre-grant Screen Recording
  only as "allow standard user to approve" (PPPC `ScreenCapture` cannot be silently
  granted); bundle id `digital.round.track`, team id from the Developer ID certificate.
* **Windows.** MSI (per-machine, for Intune/GPO) or NSIS `.exe`. No OS permission prompts:
  low-level hooks, `GetLastInputInfo` and GDI capture need none. Unsigned builds trigger
  SmartScreen; a signed build from a new certificate may still show it until the
  certificate builds reputation (EV and Azure Trusted Signing establish it fastest).
  Some EDR products flag processes that install low-level keyboard hooks — security teams
  may need to allow-list the signed binary.
* **Both.** The first window is the sign-in screen: *Sign in with your browser* opens it, the
  person signs in with their work account and confirms, and the computer connects by
  itself. A connection code from the administrator ("I have a connection code") and, on
  computers IT deployed, a code emailed to the person remain as alternatives. Nothing is recorded until the
  employee starts a session and confirms the notice. *Open when I sign in to this
  computer* (Settings in the app) is off until the person turns it on; it only opens the
  app in the menu bar or tray (a LaunchAgent on macOS, the Run key on Windows).

### Contract (API)

* `GET /v1/device/projects` → `{projects: [{id, name, tasks: [{id, name}]}]}`,
  device-authenticated: the active projects/tasks the device's user may book to (projects
  with members list only those members). On `404` (older servers) the tray offers
  "No project" only.
* `dashboard_url` in the enrollment and heartbeat responses.
* Signing in: `POST /v1/devices/link-requests` `{device_name, os}` → `201 {request_id,
  user_code, poll_secret, approve_url, expires_at, interval_seconds}` (public); `POST
  /v1/devices/link-requests/{id}/token` `{poll_secret}` → `{status: "pending"}` or
  `{status: "approved", enrollment_code}` (once), `410 link_denied`, `410 link_expired`,
  `404 not_found` (treated as expired), `429` (back off). A `404` on the first call means
  an older server: the app says to use a connection code.
* `GET /v1/device/work-limits[?exclude_session_id=]` → `{enabled: false}` or `{enabled:
  true, as_of, timezone, daily_minutes|null, weekly_minutes|null, today: {date,
  worked_seconds}, week: {period_start, worked_seconds}}`; `404` = no limits.
* `GET /v1/device/schedule-today` → `{date, timezone, scheduled, shift: {start_at,
  end_at}|null, day_off: holiday|cancelled|leave|null}` (an unknown `day_off` is still a
  day off); `404` = no schedules, "my hours" apply.
* Still open, optional: a device-authenticated "today" total across all of the user's devices; the
  tray currently shows this device's buckets only.

## Wire notes for the API

* JSON is snake_case; timestamps are UTC with `Z` and at most millisecond precision
  (`2026-10-28T09:41:00Z`, `…:01.234Z`). Event ids, session ids and batch ids are UUIDv4.
* Optional payload fields (`project_id`, `task_id`, `domain`) are **omitted**, never `null`
  (`idle.decision.v1` included).
  `session.resumed.v1` sends `"payload": {}`.
* `bucket_start` is the floor of the UTC minute, so the first bucket can start up to 59 s
  before the session's `started_at` and the last can end after `ended_at`: validate
  overlap with the session window, not containment. A bucket's `occurred_at` is
  `min(bucket_start + 60 s, emission time)`.
* A bucket for the minute in which a session was paused may arrive after
  `session.paused.v1` (it only contains seconds from before the pause); all buckets of a
  session precede its `session.stopped.v1`.
* `data_gap.v1`: `suspended` gaps run from the last tick before sleep to the first after;
  `occurred_at` = `gap_end`. `clock_change` gaps cover the jumped span (`gap_start ≤
  gap_end` always).
* `idle.decision.v1`: `session_id` is the session the idle run happened in, which may
  already be stopped (the person can answer after stopping), so the event can arrive
  after that session's `session.stopped.v1`. It can also arrive before the last bucket
  of the run (the minute in which the person came back is emitted when it ends).
  `occurred_at` is when the person answered. Spans over 12 h are sent as consecutive
  ≤ 12 h events with the same decision. Buckets are per minute, so a bucket at either
  edge of the span can also hold idle seconds of a neighbouring run: remove
  `min(idle_seconds, seconds of the span inside that minute)` per bucket.
* A recovered stale session's `session.stopped.v1` has `occurred_at` = last time the agent
  was seen, possibly hours before `received_at`.
* After an `overlapping_session` rejection the agent sends `session.stopped.v1 {reason:
  overlap}` for that session; expect to reject it `unknown_session`.
* Batch-level `400`/`413`/`422` responses are bisected; a single event that still fails is
  dropped and recorded locally with the error code. Events missing from `results`, or
  with an unknown status, are retried. Unknown heartbeat/response fields are ignored.
* Policy: base document via `GET /v1/device/policy` (no query), project via
  `?project_id=`. `payload_b64`/`signature_b64` are standard base64 (URL-safe and unpadded
  are accepted). The payload must carry this device's `organization_id`/`device_id` and
  the requested `project_id` (`null` for base); a lower `revision` than cached is refused.
  `key_id` must equal the key pinned at enrollment (rotation needs re-enrollment for now).
  Unknown settings are ignored, missing ones take the §6.4 defaults, numbers are clamped.
* `work_hours` (not specified in the design) is parsed as
  `{"timezone": "Europe/Riga", "days": [1,2,3,4,5], "start": "09:00", "end": "18:00"}` —
  IANA zone, ISO weekdays (or `"mon"`…), local `HH:MM`, `end ≤ start` = overnight, empty
  `days` = every day. An unparseable window rejects the whole document (last good kept).
  Inside the base policy's window, with no session open, the agent starts one by itself
  (no project; skipped when `session.require_project`), also right after a relaunch. Inside
  the window the employee cannot stop (the Stop command is refused with
  `AgentError::StopDuringWorkHours`; popover and tray hide / grey out Stop and say "Use
  Pause for a break"), only pause. "Switch project" (popover) ends the session
  (`reason: project_switch`) and starts one on the chosen project at the same instant,
  also inside the window. Quitting the app still ends the session, as
  `reason: quit_during_hours` inside the window (`user` outside it); the next launch
  starts a new one. The first automatic start of each
  work-hours day (persisted, `collection_notice_day`) carries the "what this session
  collects" notice, shown without blocking: tracking has already started. When the window
  ends the session is stopped (`session.stopped.v1 {reason: policy}`), so nothing stays
  open or paused overnight.
* `pause.max_minutes` (1–240, default 15): an employee's pause resumes by itself after
  that long (`session.paused.v1` / `session.resumed.v1` carry the real times; wall clock,
  persisted across restarts).
* Time with RoundDigital Track itself in front (`digital.round.track`,
  `rd-agent-desktop.exe`) counts nowhere: no app usage, no activity seconds, no tray
  time, no screenshot.
* Screenshots are uploaded as `image/jpeg` (quality 70); `complete.sha256` is lowercase
  hex of the uploaded bytes; `width`/`height` are after downscaling.
* Heartbeat `credential_status: "revoked"` is treated like `401 device_revoked`.

## Deviations from the design

* Network I/O runs on a second thread (the 1 Hz tick loop itself is single-threaded) —
  see "How it works".
* Screenshots are JPEG, not WebP: no pure-Rust WebP encoder; the contract allows both.
* The outbox seals the whole envelope, not just the payload.
* `data_gap.v1` and `idle.decision.v1` events are protected from the storage cap like
  lifecycle events.
* `idle_auto` pauses are never emitted (no policy field asks for them).
* For the tray app the runtime publishes a `LiveStatus` snapshot to a `RuntimeObserver`
  every tick, accepts `Command::Preview { project_id }` (fetch and expose the policy a
  session would run under, collecting nothing) and keeps "today" totals of this device's
  emitted buckets (outbox meta `today_totals`, local calendar day).
* `Notice::LicenseUnavailable` became a struct variant (`{ block }`) so notices serialize
  for the UI.
* Overnight shifts: the stop / "still tracking?" reminders follow today's schedule, so a
  shift that ends after midnight gets no stop reminder; "my hours" must end after they
  start on the same day.
