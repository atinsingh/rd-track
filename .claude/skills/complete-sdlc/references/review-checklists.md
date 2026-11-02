# Review checklists

Severity: **Critical** (must fix before the next phase), **Major** (should fix), **Minor** (nice to have).
Each review outputs a findings table (ID, severity, location, finding, recommendation) and a verdict.

## PRD review 1: product and technical consistency
- Every brief goal and constraint appears in the PRD.
- Requirements are atomic, unambiguous and testable.
- NFRs are measurable (numbers, not adjectives).
- There are no conflicts between requirements.
- Edge cases and error journeys are covered.
- Legal and privacy constraints are captured.

## PRD review 2: business value and feasibility
- MoSCoW is applied, and the MVP is the smallest valuable slice.
- Success metrics are measurable and tied to goals.
- Scope is realistic for the team and timeline.
- Stakeholders and dependencies are identified.

## Architecture review 1: technical soundness
- Every FR and NFR is addressed, with a traceable component.
- Responsibilities are clear and coupling is low.
- Data ownership is explicit; contracts are versioned.
- Failure modes and degradation are defined.

## Architecture review 2: ops, security and scalability
- STRIDE threats are mitigated; authn/authz is correct.
- PII is minimised, encrypted, and retention is enforced.
- Observability covers the SLOs; alerts are actionable.
- Cost and scaling limits are known; CI/CD and rollback are defined.

## Stories review 1: completeness and traceability
- Every FR maps to at least one story; there are no orphan stories.
- Epics cover the MVP journeys end to end.

## Stories review 2: testability and estimability
- Acceptance criteria are measurable and specific.
- Stories are INVEST: independent, negotiable, valuable, estimable, small, testable.
- Estimates are consistent; dependencies are explicit.

## Code review 1: quality and tests
- Tests were written first and cover every acceptance criterion.
- Code is the simplest thing that passes, with no dead code.
- Errors and edge cases are handled; naming is clear.

## Code review 2: architecture alignment and maintainability
- The code matches the components, contracts and ADRs.
- Security: input validation, authz on every route, no secrets.
- Performance: no N+1 queries or unbounded lists; accessibility and i18n are in place.
