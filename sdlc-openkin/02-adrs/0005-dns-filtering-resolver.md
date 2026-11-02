# ADR-0005: DNS category filtering through CIRA Canadian Shield (Family), with a self-hosted Canadian fallback

- **Status:** accepted, amended in v1.1 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead, product owner, counsel (LQ-6), privacy officer

## Context
Web rules block adult, gambling, malware and phishing categories plus parent lists and SafeSearch (FR-26). The PRD rules out a licensed URL-category database at launch (non-goal, A-3). Desktop R1 filters through the browser extension (FR-55), Android through a local DNS-only VpnService (FR-60), iOS through ManagedSettings (FR-69). Every processor that receives child data must be named, and data stays in Canada where possible (NFR-4, §7.2). Protected resources must never be blocked or recorded (FR-77). The plan suggested Cloudflare 1.1.1.3; that would send child lookups to a US operator.

## Decision drivers
- Canadian residency and a not-for-profit operator with a public no-PII posture (NFR-4).
- No account or child identifiers sent to the resolver.
- Low cost, low maintenance for R1.
- A fallback if the PIA or counsel rejects a third-party resolver (LQ-6).

## Options considered
1. **CIRA Canadian Shield, Family tier (DoH/DoT), endpoint in configuration.** Pros: Canadian, not-for-profit, free, covers malware/phishing/adult. Cons: binary block decision (no category labels); fixed category set; terms and logging to be verified in the PIA; the extension must call DoH itself on desktop.
2. **Cloudflare 1.1.1.3 / other US family resolvers.** Pros: fast, global. Cons: US processor for child browsing data; conflicts with the residency posture.
3. **Commercial DNS-filtering service with categories (e.g. per-profile APIs).** Pros: categories and reporting. Cons: account-linked logs at a third party; mostly US-hosted; cost.
4. **Self-hosted resolver in ca-central-1 (CoreDNS/Blocky on ECS + NLB, DoH) with an open family blocklist.** Pros: full control, no third party. Cons: we operate a public resolver (availability, abuse); blocklist quality and licensing to manage.

## Decision
Option 1 for R1, with option 4 designed and sized as the fallback. The resolver endpoint is `config_flags.resolver_endpoint`, so switching needs no client release. Desktop: the extension resolves top-level navigation hostnames through the family DoH endpoint, treats CIRA's block answer as "blocked", caches verdicts by TTL, and never queries DoH for protected domains (shipped in signed rules); the browser resolves those through the OS resolver and Openkin sends and stores nothing about them. Android: the VpnService forwards DNS to the family endpoint, and protected domains to the non-filtering tier. Parent lists apply on the client before DNS. Categories for activity display come from our own `category_map` (ADR-0011), not from DNS.

## Consequences
- Positive: Canadian processing; no Openkin identifiers at the resolver; free.
- Negative: no category labels from DNS; per-domain DoH queries from the extension add latency on first visit (mitigated by caching); availability depends on CIRA (fallback switch in failure modes).
- Follow-ups: verify CIRA terms, logging and permitted use for programmatic DoH from an extension in the PIA (LQ-6); size the self-hosted fallback (~US$150/month); RK-4 over/under-blocking monitored via unblock requests.

## Links
FR-26, FR-55, FR-60, FR-69, FR-77, NFR-4, LQ-6, RK-4, A-3; architecture §1, §11.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **Actual category set (R1-13):** CIRA Canadian Shield Family blocks malware, phishing and adult content. It has **no gambling category**. Gambling is blocked by the extension locally from a signed `gambling` list (UT1 blacklists, CC BY-SA 4.0, attribution shown) delivered through the `signed_lists` channel; the rules facts name the source of each category (`resolver` / `openkin_list`), and a test checks the summary wording against this set.
- **Protected lookups (R1-27):** one statement everywhere: the extension does not query DoH for protected domains; the browser resolves them through the OS resolver; Openkin sends nothing and stores nothing. Recorded in the PIA and ADR-0012.
- **Fallback built, not sized (R2-19):** the self-hosted resolver is built and load-tested **before the beta**, with no query logging and per-device authentication by an unlinkable rotating token (PIA entry). Clients choose the endpoint from a **signed, built-in list** (`resolver.endpoint_id` in the rules), not a free-form URL from configuration (R2-5). CIRA's written confirmation of permitted use and volume is a beta-gate item.
- **Degradation (R2-19):** category checks on uncached domains **fail open** after a short timeout; parent lists and the local known-bad cache still apply; facts say "filtering limited"; parents get `resolver_degraded`. v1's fail-closed choice would break browsing for every child during a CIRA incident.
- **On-device filtering (REC-7, Consider later):** a signed compact blocklist evaluated in the extension (and later VpnService and the desktop network extension), with CIRA as the online fallback, removes a third-party processor of children's lookups and the CIRA terms risk and works offline. **Decision point: before E2 builds the extension's DoH path**, after a spike comparing coverage, size, licensing and over/under-blocking (RK-4). The `signed_lists` channel built now carries it.
