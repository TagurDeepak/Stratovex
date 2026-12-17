# Threat-model outline

## Scope and assets

Milestone 1 exposes a public landing page and a process liveness endpoint on loopback. The database is available to local developers. Later milestones add user credentials and sessions, tenant research and files, simulated balances and orders, provider credentials, and chain observations. The product scope is simulation and read-only research.

## Trust boundaries

- Browser to web application. Treat request data as untrusted. The health rewrite targets a configured origin and forwards to a fixed API route.
- Web application to API. Future private endpoints must authorize their own requests, including workspace, role, and object.
- API and workers to PostgreSQL. Later schema and service decisions must define tenant ownership, transaction boundaries, and privileged database access.
- Providers and callbacks to application. Later adapters must validate incoming data, enforce resource limits, and track provenance.
- CI to source and dependency registries. The workflow uses read-only repository permissions, commit-pinned actions, and a dependency lockfile.

## Risks and evidence planned

| Risk | Planned mitigation and verification | Milestone |
| --- | --- | --- |
| Session spoofing or continued access after revocation | Document session and CSRF choices, then test expiration and revocation. | 3 |
| Cross-tenant disclosure or privilege escalation | Enforce role and object authorization at every entry point. Verify denied access across HTTP, streaming, jobs, search, and files as they land. | 3 onward |
| Stale or manipulated market observations | Validate and label observations, test disconnect and resynchronization, and reject orders when no usable price is available. | 4–5 |
| Duplicate orders or concurrent overspending | Use scoped idempotency and atomic ledger updates. Assert ledger balances and one effect per replay in integration tests. | 5 |
| Unauthorized or excessive background work | Scope, authorize, and bound jobs. Verify cancellation, quota enforcement, and recovery. | 7 onward |
| Credential disclosure and excessive access | Keep local environment values out of version control. Design secret storage, log redaction, and least-privilege database and operator roles before deployment. | 3 onward |

Before milestone 3, document the session lifecycle, authorization matrix, and the first tenant-scoped data flows. Before milestone 5, extend the model around order concurrency, ledger integrity, and reconciliation.
