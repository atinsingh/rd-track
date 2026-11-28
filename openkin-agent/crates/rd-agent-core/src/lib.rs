//! Platform-independent core of the Openkin desktop agent.
//!
//! The agent records **aggregated** computer activity while — and only while — an
//! employee has an explicitly started work session in the `Active` state. It never
//! records key identities, typed text, clipboard contents, window titles or URLs; the
//! platform traits in [`platform`] are shaped so that such data cannot even be passed in.
//!
//! Module map (see `docs/design/01-system-design.md` §8):
//!
//! | Module | Responsibility |
//! |---|---|
//! | [`state`] | Session state machine, emits lifecycle events |
//! | [`activity`] | Per-second samples → UTC-minute buckets with idle attribution |
//! | [`apps`] | Foreground-app samples → `app_usage` segments |
//! | [`browser`] | Website domains from the approved browser extension (Pro) |
//! | [`screenshot`] | Randomised screenshot slots and the capture/upload pipeline |
//! | [`policy`] | Signed policy verification, typed settings, work hours |
//! | [`family_usage`] | Family mode: the `usage.v1` producer (per-day app minutes, SQLite store, `seq`) |
//! | [`contract`] | The checks the zod contracts make, mirrored for the wire types (OK-118) |
//! | [`family_requests`] | Family mode: asking for more time, the offline queue, the answer and the day's budget |
//! | [`signed_lists`] | Openkin's signed site lists (`signed-list.v1`): verify, hold, match |
//! | [`family_rules`] | The signed `family-rules.v1` document: key set, floor, verify and store |
//! | [`removal`] | Removal protection: the release table, trusted time, the parent code |
//! | [`removal_guard`] | The one device-side façade for removal protection, with its state file |
//! | [`limits`] | Work-limit warnings at 80% / 100% (local only) |
//! | [`reminders`] | Start / stop / "still tracking?" reminders (local only) |
//! | [`outbox`] | Encrypted SQLite outbox with a persistent sequence counter |
//! | [`sync`] | Batching, per-event result handling, backoff |
//! | [`clock`] | Wall + monotonic clock, suspend / clock-change detection |
//! | [`device_key`] | Family mode: the install fingerprint, the device key and the request signer |
//! | [`describe`] | Plain-language "what this session collects" (session-start notice) |
//! | [`platform`] | OS integration traits |
//! | [`api`] | Wire types and a client for the agent endpoints |
//! | [`events`] | The event envelope and strict payload types |
//! | [`runtime`] | The [`runtime::Agent`] tick logic and the 1 Hz run loop |

pub mod activity;
pub mod api;
pub mod apps;
pub mod browser;
pub mod clock;
pub mod contract;
pub mod describe;
pub mod device_key;
pub mod events;
pub mod family_agent;
pub mod family_requests;
pub mod family_rules;
pub mod family_usage;
pub mod i18n;
pub mod identity;
pub mod limits;
pub mod outbox;
pub mod platform;
pub mod policy;
pub mod reminders;
pub mod removal;
pub mod removal_guard;
pub mod runtime;
pub mod screenshot;
pub mod signed_lists;
pub mod state;
pub mod sync;
pub mod ts;
pub mod web_block;

#[cfg(test)]
pub(crate) mod testing;

/// Version string reported to the server in enrollment and heartbeats.
pub const AGENT_VERSION: &str = env!("CARGO_PKG_VERSION");
