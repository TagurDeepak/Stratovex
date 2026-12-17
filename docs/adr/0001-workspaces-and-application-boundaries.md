# ADR 0001 — npm workspaces and application boundaries

**Status** Accepted for milestone 1

Use a single npm workspace with Next.js App Router under `apps/web` and a modular NestJS backend under `apps/api`. Pin direct dependencies, Node.js and npm, and install from the shared lockfile in CI. Use REST under `/v1` for the API. A narrowly scoped Next.js rewrite exposes the health endpoint on the web origin. Future private endpoints require a separate authorization and session decision.

The pinned Node.js release is available on the development machine and satisfies the framework runtime requirements. It ships with the pinned npm version. [Node.js release notes](https://nodejs.org/en/blog/release/v24.16.0) · [Next.js installation](https://nextjs.org/docs/app/getting-started/installation) · [NestJS first steps](https://docs.nestjs.com/first-steps)

An npm workspace gives the two applications shared tooling and an atomic change history. A monorepo build tool would add configuration without useful execution savings for two small apps. Putting all backend logic in Next.js handlers would make the separate API a later migration. Starting with microservices would add network faults and deployment overhead before the domain boundaries are established.

The API owns domain logic and persistence. Keep code in its owning app until a second consumer needs a shared contract. Add specialized workers or extracted services when isolation, runtime requirements, or measured load justify them.
