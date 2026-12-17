# Milestone 1 — Repository foundation

## Working increment

The Next.js page links to a same-origin endpoint that forwards to the NestJS health controller. The apps start with just Node.js and npm. PostgreSQL runs independently through Compose, ready for the identity schema. See the [README](../../README.md) for setup and demo commands.

## Verification

A clean lockfile install and `npm run check` passed on Windows. The production web app rendered the landing page and returned the NestJS liveness response through the rewrite. Compose validated the database configuration. Database startup and the SQL query are configured in GitHub Actions and remain unverified on this host, which has no Docker Engine.

## Learning notes

- One workspace lockfile makes the web, API, and tooling dependency graph reproducible. Compare `npm install`, which can update the lockfile, with `npm ci`, which requires it to match the manifests.
- Trace the health request from the browser through the Next.js rewrite, Nest's global prefix, and the controller. The HTTP test exercises the Nest router and response serialization.
- Compare API liveness with PostgreSQL's Compose health check. Each signal measures one component. Once the API depends on the database, API readiness will need to account for that dependency.
- Follow the [ADRs](../adr/0001-workspaces-and-application-boundaries.md) and the [threat model](../threat-model.md) before introducing private endpoints and persisted data.

## Remaining work

Milestone 2 introduces the design system and responsive application shell. Identity, tenant authorization, migrations, and persistent application data start in milestone 3. Market data, portfolios, paper orders, research workflows, Solana intelligence, and deployment belong to later milestones.
