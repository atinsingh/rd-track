---
name: complete-sdlc
description: "Orchestrates a full Software Development Life Cycle from a brief .md file: PRD with dual reviews and counsel, system architecture with reviews and ADRs, JIRA-style user stories with reviews, TDD-based implementation with reviews, multi-platform functional testing (Playwright web + mobile emulation, iOS/Android guidance), and UAT. Use when the user provides a product brief and wants end-to-end SDLC artifacts and process."
type: workflow
lifecycle: active
---

# Complete SDLC — End-to-End from Brief to UAT

Orchestrate a modern hybrid Agile + XP + DevOps SDLC from a single product brief markdown file. Produce gated, reviewed artifacts for PRD, Architecture, Stories, TDD Implementation, Functional Testing, and UAT.

Adopt best practices from Agile/Scrum, Extreme Programming (TDD, continuous testing), DevOps, Architecture Decision Records (ADRs), and shift-left quality. Use dual independent reviews + structured counsel at key gates to reduce rework (the 1:10:100 rule).

## When to Use

Trigger on requests such as:
- "Run full SDLC on this brief.md"
- "Create PRD, architecture, stories, and implement with TDD from this brief"
- "Complete software development lifecycle starting from this product idea"
- Provide a path to a .md brief or paste the brief content

## Core Workflow

Create a project folder `sdlc-<short-name>/` in the working directory. Save all artifacts there. Use the brief as the single source of truth; reference it throughout.

### Phase 0: Ingest Brief
1. Read the provided brief.md (or user-pasted content).
2. Extract: problem, users, goals, constraints, non-functionals, success metrics, out-of-scope.
3. Note open questions. Surface them early.
4. Output: `00-brief-summary.md` (concise restatement + assumptions + questions).

### Phase 1: PRD Creation + Reviews
1. Create `01-prd.md` using the structure in `references/prd-template.md`. Include functional requirements, non-functionals, user journeys, success metrics, open issues.
2. **Review 1 (Product/Technical Consistency)**: Critically review the PRD against the brief. Check completeness, clarity, testability, conflicts, missing NFRs. Output `01-prd-review1.md` with findings, severity, and recommended fixes. Apply fixes to PRD.
3. **Review 2 (Business Value & Feasibility)**: Second pass focused on value, scope realism, stakeholder alignment, prioritization (MoSCoW). Output `01-prd-review2.md`. Apply material fixes.
4. **Counsel**: Structured third-party critique (play the role of a senior product + engineering counsel). Focus on risks, alternative approaches, missing discovery. Output `01-prd-counsel.md`. Incorporate high-value suggestions.

### Phase 2: System Architecture Creation + Reviews
1. Create `02-architecture.md` (high-level design, components, data model, APIs, deployment, security, scalability). Use `references/architecture-template.md`.
2. Generate key ADRs in `02-adrs/` using `references/adr-template.md` for major decisions (tech stack, data store, auth, etc.).
3. **Review 1 (Technical Soundness)**: Check against PRD requirements, single responsibility, coupling, failure modes. Output `02-arch-review1.md`. Iterate.
4. **Review 2 (Ops, Security, Scalability)**: Review for production readiness, observability, security threats, cost, maintainability. Output `02-arch-review2.md`. Iterate.
5. **Counsel**: Senior architect critique on trade-offs, alternatives considered, long-term evolution. Output `02-arch-counsel.md`. Incorporate.

### Phase 3: JIRA Stories Creation + Reviews
1. Break the PRD + Architecture into epics and user stories in `03-stories.md` (or individual files). Use format from `references/user-story-template.md`. Include acceptance criteria in Given/When/Then or clear bullet form, priority, estimate (story points), dependencies.
2. **Review 1 (Completeness & Traceability)**: Ensure every PRD requirement maps to stories; no orphans. Output `03-stories-review1.md`.
3. **Review 2 (Testability & Estimability)**: Check acceptance criteria are measurable, stories are independently deliverable, estimates reasonable. Output `03-stories-review2.md`. Iterate.

### Phase 4: TDD-based Implementation + Reviews
For prioritized stories (start with MVP / highest value):
1. For each story, create failing tests first (unit + relevant integration). Place in appropriate test directories (e.g., `tests/unit/`, `tests/integration/`).
2. Implement the minimal code to make tests pass (Red-Green-Refactor).
3. Add code in a clean structure matching the architecture (e.g., `src/`).
4. After a batch of stories or per epic: **Review 1 (Code Quality & Tests)**: Review for correctness, coverage of acceptance criteria, TDD adherence, simplicity. Output review notes.
5. **Review 2 (Architecture Alignment & Maintainability)**: Check against architecture, ADRs, security, performance. Output notes.
6. **Counsel**: Expert code review focusing on edge cases, design improvements, future extensibility.
7. Iterate until green and reviews pass. Document in `04-implementation-notes.md`.

Prefer languages/frameworks appropriate to the brief (ask if ambiguous). Generate runnable project structure with README, dependencies, and CI-friendly test commands.

### Phase 5: Functional Testing (Multi-platform)
1. Create Playwright-based functional/E2E tests for web in `tests/e2e/` covering critical user journeys from the PRD/stories.
2. Configure projects for desktop + mobile emulation (iPhone, Pixel/Android viewports) using Playwright device descriptors.
3. Provide guidance and example skeletons for native iOS/Android if the product has native apps (recommend Appium, Mobilewright, or XCUITest/Espresso as appropriate). Note that pure Playwright covers web and mobile-web well; native requires additional tooling.
4. Output `05-functional-tests.md` summarizing coverage, how to run, and gaps.
5. Run tests if the environment supports it; otherwise deliver the suite.

### Phase 6: UAT Preparation
1. Create `06-uat-checklist.md` and `06-uat-scripts.md` derived directly from acceptance criteria and user journeys.
2. Include roles, environments, pass/fail criteria, and sign-off template.
3. Map tests back to stories for traceability.

### Phase 7: Final Package
1. Generate `README.md` in the project root summarizing the SDLC run, how to navigate artifacts, open items, and next steps.
2. Optional: create a traceability matrix (`07-traceability.md`) linking Brief → PRD → Arch → Stories → Tests → UAT.

## Review and Counsel Principles
- Reviews are independent: do not carry forward unfixed issues silently.
- Use checklists from `references/review-checklists.md`.
- Severity: Critical (must fix), Major (should fix), Minor (nice-to-have).
- Counsel is advisory but high-value suggestions should be incorporated or explicitly deferred with rationale.
- Always update the primary artifact after each review/counsel before proceeding.

## Output Conventions
- All documents in Markdown.
- Use clear headings, tables for requirements/stories, diagrams in Mermaid where helpful.
- Version key documents (v1 after creation, v1.1 after reviews).
- Keep files under control; split large ones if needed.

## References
- `references/prd-template.md` — PRD structure
- `references/architecture-template.md` — Architecture document structure
- `references/adr-template.md` — ADR template (Nygard/MADR hybrid)
- `references/user-story-template.md` — Story format with acceptance criteria
- `references/review-checklists.md` — Checklists for all review gates
- `references/testing-guidelines.md` — TDD, Playwright, multi-platform, UAT guidance

## Common Issues
| Issue | Fix |
|-------|-----|
| Brief too vague | Generate questions in Phase 0; make explicit assumptions and flag them |
| Scope explosion | Enforce MoSCoW; prioritize MVP stories first |
| Reviews find critical gaps | Iterate the artifact fully before next phase; do not proceed with open Criticals |
| Implementation too large | Deliver vertical slices; focus on one epic at a time |
| Testing environment limits | Deliver complete test code + clear run instructions |

Start by reading the brief, then execute phases sequentially, presenting key outputs and asking for approval only if the user indicates they want interactive gates. Otherwise run autonomously to completion.
