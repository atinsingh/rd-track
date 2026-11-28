# Architecture template

**Version:** v1 · **PRD:** link

1. **Context**: a system context diagram (Mermaid C4-style) with actors and external systems.
2. **Quality attributes**: the NFRs that drive the design, with their targets.
3. **Containers and components**: responsibilities, technology, owned data.
4. **Data model**: entities, key fields, relationships, retention, PII classification.
5. **Interfaces**: APIs (method, path, auth, request/response, errors), events and contracts.
6. **Key flows**: sequence diagrams for the critical journeys.
7. **Deployment**: environments, infrastructure, CI/CD, configuration and secrets.
8. **Security and privacy**: threat model (STRIDE summary), authn/authz, data protection.
9. **Observability**: logs, metrics, traces, alerts, SLOs.
10. **Scalability and cost**: load assumptions, limits, cost drivers.
11. **Failure modes**: what breaks, how it is detected, how it degrades.
12. **Decisions**: links to ADRs.
13. **Evolution**: what changes next and where the seams are.
