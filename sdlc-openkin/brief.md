# Openkin brief

**Source of truth for this SDLC run.** It condenses the existing documents and adds the owner's decisions. Read these for detail:
- `docs/plan.md`, especially §3 (safeguards, including §3.5 on what activity parents see), §5 (new pieces), §6 (phases) and §9 (decisions);
- `docs/research/recon.md`, the market and platform research;
- `docs/research/brand.md`, for voice and palette;
- `docs/origin.md`, for what the codebase already has.

## Problem
Parents want to manage their children's screen time and keep them safe online, across phones, tablets and computers. Existing tools (Qustodio, Bark and others) are seen by children as spying. They are unreliable (kids bypass them, apps break) and confusing to set up.

## Product
Openkin offers transparent parental controls: the child always sees exactly what the parent sees. It covers daily screen-time budgets, routines (bedtime, school), app and web rules, requests for more time, and activity reports. Location (places and alerts) is in the paid plan only. The product is in English and French and is hosted in Canada.

## Users
- **Parents (account owners):** one or two per family; mostly use a phone.
- **Children:** under 13 (under 14 in Québec).
- **Teens:** up to 17. Profiles end at 18.

## Owner decisions (2026-10-31)
- **Name:** Openkin, a separate product and repository (seeded from RoundDigital Track).
- **Location:** paid plan only.
- **Activity visibility:**
  - Under 13: websites and the time on each, YouTube video titles, and time in each app (including social apps).
  - Teens: time by category only.
  - Never message, chat or post content.
  - The child sees the same list.
- **Design:** the "Openkin app designs" canvas (16 + 2 screens) is the UI reference. Parent screens are cream with orange actions (`#B4460C`); child screens are dark with amber (`#F5A524`); the font is Figtree.

## Scope of this run
- **Phases 0–3:** cover the whole product: parent web/PWA, child computer app, Android, iOS.
- **Phases 4–6:** implement and test the first epic only: **the parent web app** in `apps/web` (with the API it needs in `apps/api`), built to match the designs:
  - Today;
  - a child's day;
  - Rules (family and per-child);
  - Requests and alerts;
  - Activity (under-13 detail and teen categories);
  - Add a child;
  - Connect devices.

  Data that only the native and desktop clients will produce (YouTube titles, Android sites) comes through ingestion contracts and seeded demo data until those clients exist.

## Constraints
- Reuse the existing stack: Fastify + Postgres with RLS, Next.js 16, zod contracts, Rust/Tauri agent, AWS ca-central-1.
- Follow the safeguards in plan §3: always visible to the child, minors only, no message content, tamper means an alert.
- The repo's quality bar:
  - typecheck, lint, unit and integration tests and the build all green;
  - EN/FR catalogue complete;
  - WCAG AA contrast.
