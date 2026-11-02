# ADR-0011: A server-owned category map, signed and shipped to clients

- **Status:** accepted, amended in v1.1 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead, product owner

## Context
Teens' parents see time by category (Social, Video, Games, School, Creativity, Communication, Browsing, Other) on every surface (FR-5, FR-44); under-13 views show a category per site and app (FR-43); teen limit alerts must name a category, never the app (FR-37 v1.2); teen browsers send no domains (FR-55). A licensed URL-category database is out of scope (A-3), and the family DNS resolver returns block/allow, not a category (ADR-0005). So categories need another source, and for teens the categorisation must happen **on the device**, because the server must never receive a teen's domains.

## Decision drivers
- Category totals for teens without sending domains or apps (NFR-2).
- Consistent categories between parent, child and alerts (FR-45).
- No new processor; cheap to curate.

## Options considered
1. **Curated `category_map` (app ids per platform, registrable domains) owned by Openkin, versioned, signed and shipped to clients; unknown → Other.** Pros: no processor; works on device; one source. Cons: curation effort; long-tail lands in Other.
2. **Licensed URL-category database.** Pros: coverage. Cons: excluded at launch; licence cost; usually requires sending URLs to a vendor.
3. **Platform categories (Play Store, App Store categories).** Pros: free for apps. Cons: not available for domains; iOS categories only inside Screen Time; inconsistent across platforms. (Used as a seed source for curation.)

## Decision
Option 1. Global table `category_map(key_type, platform, key, category, source, version)`, readable by the app role, writable only by migrations or an operator tool. `GET /v1/device/category-map?version=` returns a signed copy (same Ed25519 envelope); the signed rules carry the current version. Clients categorise locally; detail-tier uploads include the category, and the server fills missing ones. The `alerts` module uses the map to turn a per-app limit, reported by **rule reference** rather than by app (v1.1, R1-3), into a category before writing a teen alert.

## Consequences
- Positive: teen category totals never require domains; categories identical everywhere.
- Negative: an initial curation of the top few thousand apps and domains for Canada (EN/FR); "Other" may be large at first.
- Follow-ups: seed from public store categories and the top-domain lists; monitor the `other` share; a licensed database can later replace the source behind the same module.

## Links
FR-5, FR-31, FR-37, FR-43, FR-44, FR-55, A-3; ADR-0005, ADR-0006; architecture §4.3.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **Buildable curation plan (R1-12):**
  - **Sources:** apps from Google Play and App Store categories mapped to the 8 product categories, plus the top Windows/macOS executables by hand; domains from the **UT1 blacklists** (Université Toulouse Capitole, CC BY-SA 4.0, attribution shown in the app's About and in the PIA) mapped to the 8, plus a hand-curated top 500 Canadian EN/FR domains.
  - **Owner:** the product owner, with a named curator; monthly review; SLI `category_other_share` (teen minutes in Other) < 25 %.
  - **Write path:** a migration loads the seed; afterwards a `/platform` editor (the `rd_platform` role; `rd_app` is SELECT-only) writes with an audit row and bumps the version.
  - **Budget:** ≤ 50k keys, ≤ 1 MB gzipped, deltas by version.
  - Track's org-scoped `app_categories` (migration 007) is **not** used for family orgs.
  - Under-13 site "meta" lines (e.g. "Search · SafeSearch on") come from the rules facts, not from the map.
- **Per-app teen limits without the app on the wire (R1-3):** devices report `limit_events: [{rule: 'app_limit', rule_index, revision, at}]`; the server resolves the index against the signed rules it issued, maps app → category, and writes `{rule_kind, category}`. A category-tier limit event with an `app_id` is rejected (400).
- **Signed lists channel:** the same signing path carries other lists (`gambling` now, an on-device blocklist if REC-7 is adopted).
