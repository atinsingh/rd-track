# ADR-0019: One backend for RoundDigital Track and Openkin, built so it can split again

- **Status:** proposed (2026-11-27). Supersedes "Openkin is its own app and repository" in rd-track `docs/design/08-family-plan.md` (2026-10-31) for the **backend only**.
- **Date:** 2026-11-27
- **Deciders:** product owner (decision), engineering

## Context
Openkin was forked from RoundDigital Track at `3deee55` on 2026-10-31, and Track reverted the family build (`62135e1`). Since then:
- Track has had 55 commits, changing 178 shared-code files: consent, work location, office-hours quits, the Next.js 16.4.6 security fix, and the agent self-window fix.
- Openkin has had 326 commits: family rules, signed site lists, removal protection, the RoundDigital theme, and more.

Fixes to shared code (sign-in, devices, signed rules, email, privacy) now have to be made twice. On 2026-11-27 the owner chose:
1. **Track's repository (`atinsingh/rd-track`) hosts the shared backend.**
2. **One running API service and one database** serve both products.
3. **It must stay possible to separate them again later.**

### What a trial merge showed
The trial ran in a scratch clone, with Openkin's seed `0a2000c` grafted onto `3deee55` to give git a real merge base.

| Result | Files | How it resolves |
|---|---|---|
| Track files that Openkin's seed deleted, which a merge would remove **silently** (money, expenses, SSO, SCIM, client portal, approvals, API tokens and others) | 141 | Restore Track's version. Mechanical, but it must be done or Track loses features. |
| Modify/delete: Track changed a file that Openkin's seed deleted | 42 | Keep Track's version |
| Modify/delete: Openkin changed a family file that Track reverted | 16 | Keep Openkin's version |
| Content conflicts in the API, contracts and agent | ~33 | Merge by hand |
| Content conflicts in `apps/web` | 73 | **Avoided**: the two web apps stay separate (see Decision) |
| Migrations with colliding numbers (Track's `030`–`032` against Openkin's `031`–`127`) | 3 + 95 | Renumber (see Decision) |

## Decision
### Shape of the merged repository (rd-track)
- `apps/api` is the single API, with Track's and Openkin's modules merged.
- `apps/web` stays Track's web app. Openkin's web app moves in as **`apps/openkin-web`**, unmerged, so the 73 web conflicts don't arise and each product keeps its own UI, theme and wording.
- `packages/contracts` is shared. Product-specific schemas live in their own files, `family-*.ts` and the workforce files, so either side can be lifted out later.
- `agent/`: `rd-agent-core` is shared. The desktop apps stay per product (Track's agent and Openkin's agent), built from one crate set with a product feature flag.

### One service, kept separable
- **Every route belongs to one product.** Route groups are registered as `track`, `openkin` or `shared`. `PRODUCTS=track,openkin` (the default) loads both. Setting `PRODUCTS=openkin` or `PRODUCTS=track` runs one product alone. **That setting is the future split**: deploy twice, each with its own database, and copy the family organisations across.
- **The server enforces organisation kind in both directions.** Today only the web navigation keeps families away from workforce pages. Under this decision:
  - every `track` route refuses `kind='family'` organisations, and every `openkin` route refuses `kind='business'`;
  - the gate sits in the route-group hook, not in each handler;
  - the existing route × auth × org audience snapshot test gains the kind dimension and is this ADR's acceptance test.
- **Data stays split by organisation.** The existing forced row-level security per `organization_id` stays. No table mixes the two kinds in one row, and there are no foreign keys from family tables to workforce tables or the other way. Shared tables (users, devices, sessions, audit) carry `organization_id`, so a future split can copy them with a `WHERE kind = …`.
- **Product modules don't import each other.** `modules/family/**` doesn't import workforce modules, and workforce modules don't import family ones. Both may import the shared modules: auth, devices, engine, audit, privacy and email. A lint rule (an `import/no-restricted-paths` zone) enforces this.
- **Email, branding and links are per product.** The sender domain, templates and app URLs are chosen by the organisation's kind, never from a global setting.

### Migrations
- Migrations are tracked by **file name** (`schema_migrations`). Track's `030_session_location`, `031_monitoring_consent` and `032_consent_snapshot` keep their names, because Track staging has applied them.
- Openkin's migrations from `030` onward are renumbered `033` onward, in their current order, with their content unchanged. Openkin has no deployed database, so only local databases are reset.
- Both products' seeds must pass on a fresh database. `test/rls.test.ts` covers every family table.

### Collisions git won't show (to resolve during the merge)
- Track's monitoring-consent gate (403 `consent_required`) must not apply to family devices. Openkin has its own consent and rule-delivery checks.
- MFA defaults: Openkin turns MFA off by default only in development. Track's rule must be checked, and one rule must result.
- The email sender and allowed domains (Track's SES configuration set; Openkin's sender).
- Database roles (`rd_app` and `rd_platform`) and the `SECURITY DEFINER` lookups (Openkin's `032_definer_lookups`).
- Track modules returning to the shared API (SSO, SCIM, money, API tokens, client portal) must be unreachable for family organisations through the kind gate, and must be covered by the audience test.
- Next.js: take Track's 16.4.6 security fix in both web apps.

## Consequences
- A shared fix ships once to both products.
- Families and employers share one database. The kind gate and row-level security are what separate them, so the audience test is a release blocker.
- App review: the Openkin web app and agents carry no workforce code. The shared API does, but it is server-side and unreachable for family organisations.
- Splitting later means changing `PRODUCTS`, adding a second database and running a copy script. No code change is needed, as long as the import rule and the kind gate hold.
- Openkin's repository becomes read-only once the merge lands. Its history stays reachable through the grafted merge.

## Rejected
- **Openkin's API as the host:** the owner chose Track's repository.
- **Two separate deploys from the start:** the owner wants one running service now. This ADR keeps the two-deploy option open through `PRODUCTS`.
- **Merging the two web apps:** 73 conflicts, and it would mix family and workforce UI and wording.
