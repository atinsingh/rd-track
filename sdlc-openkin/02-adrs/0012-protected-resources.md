# ADR-0012: Protected resources are enforced at the client, the API and the database

- **Status:** accepted, amended in v1.1 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Product owner, trust-and-safety advisor, engineering lead

## Context
FR-77 (safeguard): crisis and health resources (Kids Help Phone / Jeunesse, J'écoute, 988, Trevor Project, Interligne, 811, vetted sexual-health and LGBTQ+ youth sites) are never blocked, never counted against the budget, and never appear in activity, blocked attempts, alerts, who-looked, summaries, exports or emails. The list is server-maintained per region, in EN/FR, reviewed quarterly. A parent's attempt to block one is refused with a help-line message. LQ-8 may later require an aggregate count.

## Decision drivers
- A visit must leave no trace a parent can see (RK-16).
- Enforcement must hold offline and during bedtime, pause or a zero budget.
- The list must change without app releases.

## Options considered
1. **Client-only allow-list.** Cons: a client bug or an old build stores or reports visits.
2. **Server-only filtering.** Cons: the client would still block and count them offline.
3. **All three layers: signed list in the rules for clients; API refusal and ingestion drop; DB trigger.**

## Decision
Option 3. `protected_resources` (global, per region, EN/FR names, kind, `reviewed_at`). Signed family rules include `protected_domains`/`protected_apps`; clients never block or count them and resolve them through the non-filtering path (ADR-0005), sending nothing about them. `PUT` rules with a protected domain in `blocked_domains` → 422 `protected_resource`. `usage.v1` drops matching domains/apps before storage; a trigger rejects any insert of a protected domain. The rules facts always include the "Help lines and health sites are always open and private" line.

## Consequences
- Positive: defence in depth for the most harmful leak; list updates need no release.
- Negative: matching is by registrable domain or app id; sub-sites of general platforms (a help page on a big site) cannot be protected without URLs, which are never collected.
- Follow-ups: if LQ-8 requires it, add an aggregate counter without detail; quarterly review recorded via `reviewed_at`.

## Links
FR-2, FR-26, FR-30, FR-42, FR-44, FR-77, LQ-8, RK-16; ADR-0005, ADR-0006; architecture §5.4.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **Resolver wording (R1-27):** the extension does not query DoH for protected domains; the browser resolves them through the OS resolver; Openkin sends and stores nothing about them (same statement in ADR-0005 and the PIA).
- **Protected time on desktop (R1-26):** the extension sends the native host a local-only `protected_focus: on/off` (never uploaded) while a protected site has focus; the agent pauses budget counting while it is on (E2 scope).
