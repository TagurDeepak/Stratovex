# Milestone 16 | Final local evaluation

## Guided tour

Use the local URL supplied with the build. Sign in under Workspace and select **Demo · owner**. Personal is an independent workspace. The seeded account is for synthetic data only. Use Ctrl+K to find a page.

1. **Markets** shows a deterministic six-asset feed. Choose SOL, change interval and expand OHLCV. Check freshness before trading. The overview is illustrative.
2. **Trade** uses virtual cash. The sample portfolio Browser already owns 1 SOL. Enter a small quantity, check the side and type, and place a paper order. Review fills, cash and historical risk in **Portfolio**. Edit limits before trying a resting limit order. Cancel it and inspect the released reservation.
3. **Strategy Lab** has Trend versions. Verify replay and save a new version to compare changes. In **Backtests** choose a saved experiment, run it and export trades CSV or report JSON. Results reflect the selected data and cost assumptions.
4. **Solana Intelligence** is read-only with demo observations. Expand the watched account history. **Team Research** contains Signals with a shared notebook, revisions, messages, comments and a CSV. Open two tabs to try collaboration.
5. **Exchange Lab** uses separate simulated accounts. Cancel the sample resting order or cross it from the other account. **Automations** contains Review notes. Run it and mark the notification read.
6. **Settings** includes test checkout, usage, event counts, scoped keys, audit and personal export. The demo is already on the test Plus tier. Never paste production secrets into it. **Operations** is separately restricted to the configured platform operator.

## Repeatable validation

Use Node and npm versions from package.json, Python and a fresh, migrated, disposable local PostgreSQL. From the root run npm ci, npm run exchange:build with g++, npm run check and python -B -m unittest discover -s services/quant-worker. Set TEST_DATABASE_URL only to a disposable database for the full integration test. Install Chromium with npx playwright install chromium --only-shell. The standard npx playwright test starts servers on free ports 3000 and 4000.

For the signed-in walkthrough use these additional PowerShell commands after setup. Start the API from apps/api with DATABASE_URL, a random BETTER_AUTH_SECRET and the local mailbox. Use a separate terminal for the web build. The environment variables below are local to their respective terminals.

```powershell
# API from the repository root
$env:PORT='4100'
$env:WEB_ORIGIN='http://127.0.0.1:3100'
$env:LOCAL_MAILBOX='true'
npm run start -w @stratovex/api

# Web from the root
$env:STRATOVEX_BUILD_DIR='.next-demo'
$env:STRATOVEX_API_ORIGIN='http://127.0.0.1:4100'
$env:NEXT_PUBLIC_MARKET_SOCKET='ws://127.0.0.1:4100/v1/markets/stream'
npm run build -w @stratovex/web
npm run start -w @stratovex/web -- -p 3100

# Third terminal from the root
node ops/demo.mjs
$env:PORT='4100'
node ops/load.mjs
```

The browser script creates a new verified test account and retains sample data. SAVE_DEMO=1 optionally writes its disposable credentials in plaintext to ignored .npm-cache/demo-login.json. Keep this private. The load script uses loopback only. Close market tabs first because the API caps market sockets at 250.

## Results and security assessment

- Local Windows host, Intel Core i7-1355U, 12 logical processors, approximately 14 GiB usable RAM. Node 24, PostgreSQL 19, one API and synthetic six-symbol feed with 720 bars per symbol. 250 sockets acquired in batches of 25. 100 staggered readers issued one database-backed readiness GET every 500 ms with at most one outstanding request each.
- 60.50 seconds, 11,875 successful reads (196/s), zero failed requests, 5,250 frames including snapshots, zero dropped sockets. Client p95 21.18 ms and p99 35.30 ms. Peak sampled API RSS 217.52 MiB. Load driver CPU 7.61 s user and 1.59 s system. The small-read p95 goal of 500 ms was met for this endpoint only. No long soak, internet latency, authenticated load mix or production capacity claim.
- 16 ordinary API tests, one separate real-database integration suite and five Python tests passed. Four Playwright checks passed across 360, 820 and 1440 pixels and an injected sequence gap. The signed-in script also checked 375-pixel layouts, two-tab edits, persisted positions, exports and API key rotation/revocation. A second browser session confirmed saved positions and reports.
- Authorization tests cover workspace isolation, denied file access, revoked sessions and socket access. Other tests include signed callbacks, unsafe webhook rejection, duplicate delivery, order races, replay and immutable records. npm audit --omit=dev reported zero known findings at test time. This does not cover base images or all application vulnerabilities.
- See [failure drills](14-streams.md) for worker termination, duplicate messages, Redis interruption and database restart. See [deployment](15-deployment.md) for the physical restore drill. No public deployment, external penetration test, comprehensive injection testing or container scan was performed. CSP still permits inline scripts. Replace with nonces, add production mail, configure trusted proxy rate limiting and validate TLS, backups and secrets before public use.

## Interview examples

**Why separate the relay?** An unavailable broker should not prevent settlement. The database transaction records the outbox entry alongside the fill. A worker can crash between broker acknowledgement and local confirmation. The inbox ID makes a replay harmless for activity counts. Explain the ten-event restart experiment and the remaining shared database dependency.

**What did the load test prove?** A single process served the small database probe while streaming updates to the configured connection ceiling. It did not measure order contention or slow clients. The next experiment should mix authenticated portfolio reads and simulated orders, compare tail latency to pool saturation and check ledger conservation.

**Why practise restoration?** A backup file alone cannot demonstrate recovery. The drill booted a separate restored cluster and compared durable records. Larger datasets, point-in-time recovery and recovery objectives need independent rehearsal.
