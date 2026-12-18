# Stratovex

Stratovex is a cryptocurrency research and paper-trading project. Markets and the Overview watchlist share a streaming feed. [Market setup and demo](docs/milestones/04-markets.md) covers deterministic replay, the optional local Kraken adapter, interval charts and alerts. Portfolio and recent activity are synthetic.

After building, run `npx playwright install chromium --only-shell` and `npx playwright test` with ports 3000 and 4000 free. See [milestone 2](docs/milestones/02-shell.md).

## Local setup

### Username-only group demo

For a new, isolated demo database set `DEMO_HANDLES=true` on the API. In this mode the email provider settings below are unnecessary. Create a username and password in Workspace. Usernames are case insensitive and internally mapped to reserved addresses ending in `@demo.invalid`. They carry no claim to a real email address. Anyone with the public URL can create a personal account. Use only test data and keep passwords somewhere safe because there is no email reset.

Have each friend register first. Create a team, enter their username, choose Researcher or Viewer, then Invite and Copy invitation. Send the link privately. It works once for that account within 48 hours. The recipient opens the link, signs in and selects Accept invitation. Both users should select the same workspace and project in Team Research. Cancel and reissue a lost invitation.

### Email-based alternative

Start with the [guided tour and validation report](docs/milestones/16-validation.md). The [staging runbook](docs/milestones/15-deployment.md) covers deployment, monitoring, rollback and database recovery.

For a small hosted demo, use one Render Free Docker web service from this repository. Set the Docker command to `node /srv/ops/cloud.mjs`, health path to `/api/ready`, and secrets DATABASE_URL (direct Neon TLS connection), BETTER_AUTH_SECRET (random, 32+ bytes), BREVO_API_KEY and MAIL_FROM (verified sender). Keep credentials out of Git. The launcher uses RENDER_EXTERNAL_URL, applies migrations, proxies both sockets through Next and skips synthetic market outbox events to conserve storage. Local mailbox delivery is disabled on Render. Missing mail credentials prevent email verification and invitations. Free hosting can sleep and suspend scheduled work.

Apply migration 011 for workspace activity. See the [durable streams guide](docs/milestones/14-streams.md) for the optional Kafka worker, operator metrics and recovery drills.

For test billing, workspace quotas, scoped API keys, audit and account privacy, apply migration 010 and see the [SaaS operations guide](docs/milestones/13-saas-operations.md).

For event and schedule triggers, a private notification inbox, paper orders, backtest jobs and signed webhooks, apply migration 009 and see the [Automations guide](docs/milestones/12-automations.md).

For the internal SOL/USD order book, run `npm run exchange:build` with g++ and apply migration 008. See [Exchange Lab](docs/milestones/11-exchange-lab.md) for the demo, replay and measured benchmarks.

For shared notebooks, chat, task assignments, files and search, see the [Team Research guide](docs/milestones/10-team-research.md). Install dependencies and apply migration 007.

For read-only account and transaction lookup, workspace watches and alerts, see the [Solana guide](docs/milestones/09-solana.md). Apply migration 006 for workspace watches.

For conditional paper orders, portfolio limits and historical risk estimates, follow the [risk guide](docs/milestones/08-risk.md). Existing databases require migration 005.

For queued Python simulations, benchmarks and exports, follow the [Backtests guide](docs/milestones/07-backtests.md). Existing databases require migration 004.

For Python templates and saved experiments, see [Strategy Lab setup](docs/milestones/06-strategy-lab.md). Existing databases require migration 003.

For simulated purchases, sales, positions and ledger history, follow the [paper trading setup](docs/milestones/05-paper.md). Existing local databases need migration 002.

For registration, sign-in, workspace management and session settings, follow [the identity setup](docs/milestones/03-identity.md) after starting PostgreSQL.

Use Node.js **24.16.0** and npm **11.13.0**. Git is needed to work on the repository. Docker with the Compose plugin is needed to run PostgreSQL locally.

```sh
npm ci
npm run dev:api
```

In a second terminal:

```sh
npm run dev:web
```

Open [the web app](http://127.0.0.1:3000) and select **Check API health**. The web app forwards the request to NestJS and displays `{"status":"ok"}`. The direct endpoint is [GET /v1/health](http://127.0.0.1:4000/v1/health). Both applications listen on loopback. The API command compiles TypeScript at startup. Restart it after editing the API.

For custom ports, copy `apps/api/.env.example` and `apps/web/.env.example` to `.env` in their respective app directories. Set the API's `PORT` and the web app's `STRATOVEX_API_ORIGIN` to match. Restart both dev processes or rebuild the web app before starting a production build.

### PostgreSQL

The web and API demo can run before PostgreSQL is started. The health endpoint reports API process liveness.

```powershell
Copy-Item .env.example .env
docker compose up --detach --wait
docker compose exec -T postgres psql -U stratovex -d stratovex -c "SELECT 1"
docker compose down
```

On Bash, use `cp .env.example .env` for the first command. The root `.env` configures only Compose. The example credentials are for loopback development. The named volume preserves data across `docker compose down`. PostgreSQL uses the configured user, database, and password to initialize a new volume, so editing those variables after initialization does not update existing roles or databases.

## Checks

```sh
npm run check
```

This runs ESLint, TypeScript checks in both apps, the HTTP integration test, and production builds. GitHub Actions also exercises the production web-to-API route and runs a query against PostgreSQL in Compose.

## Engineering notes

- [Milestone 1 learning notes and remaining work](docs/milestones/01-repository-foundation.md)
- Architecture decisions on [workspace boundaries](docs/adr/0001-workspaces-and-application-boundaries.md), [PostgreSQL](docs/adr/0002-postgresql-and-local-development.md), and [quality gates](docs/adr/0003-foundation-quality-gates.md)
- [Glossary](docs/glossary.md)
- [Threat-model outline](docs/threat-model.md)
