# Origin

Openkin was seeded from **RoundDigital Track** at commit `3deee55`
([github.com/atinsingh/rd-track](https://github.com/atinsingh/rd-track)), the commit that added
the family build (family organizations, child profiles, family rules and the parent web app).

What came across:
- the shared engine: accounts, two-factor, invites and resets, organizations with row-level
  security, devices and "sign in to connect", signed policy delivery, ingestion, app usage,
  insights, retention, privacy, audit, notifications and email, English and French;
- the Rust desktop agent and the browser extension, which become the child's computer app;
- the operator console, AWS Terraform, CI.

What was left behind: Track's workforce features (timesheets, approvals, corrections, payroll,
rates, budgets, invoices, clients and the client portal, expenses, scheduling and time off,
work limits, single sign-on and SCIM, API tokens and webhooks, screenshots and MDM in the UI,
teams and projects pages, and the role homes for finance, auditors and managers).

Not fully removed yet (no page in the web app uses them, so they're harmless, but the API still
has them):
- engine modules that other code still uses: `timesheets`, `scheduling`, `corrections`,
  `webhooks`, `screenshots`;
- some workforce routes in `people-routes.ts`, `admin-routes.ts`, `agent-routes.ts` and
  `workspaces-routes.ts`: corrections, teams and projects, exports, policies, the agent's
  screenshot, work-limit and schedule calls;
- unused calls in `apps/web/src/lib/api.ts`, and unused catalogue entries.

The Family plan already keeps screenshots, website domains and window titles off. Trim the rest
as those modules are reworked for families.
