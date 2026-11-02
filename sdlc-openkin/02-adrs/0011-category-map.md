# ADR-0011: A server-owned category map, signed and shipped to clients

- **Status:** proposed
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
Option 1. Global table `category_map(key_type, platform, key, category, source, version)`, readable by the app role, writable only by migrations or an operator tool. `GET /v1/device/category-map?version=` returns a signed copy (same Ed25519 envelope); the signed rules carry the current version. Clients categorise locally; detail-tier uploads include the category, and the server fills missing ones. The `alerts` module uses the map to turn a per-app limit into a category before writing a teen alert.

## Consequences
- Positive: teen category totals never require domains; categories identical everywhere.
- Negative: an initial curation of the top few thousand apps and domains for Canada (EN/FR); "Other" may be large at first.
- Follow-ups: seed from public store categories and the top-domain lists; monitor the `other` share; a licensed database can later replace the source behind the same module.

## Links
FR-5, FR-31, FR-37, FR-43, FR-44, FR-55, A-3; ADR-0005, ADR-0006; architecture §4.3.
