# Milestone 11 — Exchange Lab

## Run the sandbox

Follow [local setup](../../README.md#local-setup) for PostgreSQL and verified workspace accounts. From the repository root, install dependencies and run the following before starting the API and web servers.

```sh
npm run exchange:build
npm run migrate -w @stratovex/api
npm run check
```

The native build requires g++ with C++14 support on PATH. Restart the API after compiling. The API selects the binary at startup. The UI reports **Reference** when there is no binary. If a selected binary fails or diverges, the command fails and no settlement commits.

1. Sign in and select a workspace. Open [Exchange Lab](http://127.0.0.1:3000/#Exchange%20Lab). Look for **C++ + reference**.
2. On an empty book, submit Alpha's default limit sell of 5 SOL at 150 USD. Its available SOL decreases by 5 and its held SOL increases by 5.
3. Select Beta, buy, market and 2 SOL. The fill transfers 300 virtual USD to Alpha and 2 SOL to Beta. Check the depth and the remaining 3 held SOL.
4. Cancel the remaining ask, refresh, then choose **Verify replay**. Check the sequence and state digest. Other workspace members see updates within five seconds. Viewers can inspect and verify only.

## How it works

See [the accounting decision](../adr/0006-exchange-lab.md). One workspace owns one shared sandbox, isolated from paper trading and external markets. Orders use integer cents and whole SOL. API price zero means market. A workspace writer can control all three synthetic accounts.

POST /api/exchange forwards to /v1/exchange. Send the workspace UUID, action, session, allowed origin and X-Stratovex header. Order and cancel require a UUID Idempotency-Key. Orders take account (0–2), side, price and qty. Cancel takes the original account and cancel sequence. Read returns balances, depth inputs, recent commands and checkpoint. Replay verifies the entire journal without placing orders.

Under the workspace lock, the writer validates funds and earmarks a budget before either planner runs. No other command can spend that budget. The native process rebuilds price-ordered maps from the open orders and returns maker IDs, quantities and residual disposition. The reference planner independently sorts the opposite side. Settlement applies a matching plan once, checks conservation and open holds, and records the result before responding. No cross-service commit is required.

Each append-only version 1 event groups the command, executions and resulting state hash. Its identity is workspace plus sequence. A fill adds its one-based index. The actor and request key correlate retries. PostgreSQL commits synchronously. A checkpoint every 20 commands bounds normal recovery work. An absent or invalid checkpoint triggers replay from initial balances. Replay checks sequence, settlements and canonical SHA-256 state hashes. On disagreement, investigate the last verified sequence and restore a trusted database backup before resuming. Hashes detect inconsistent reconstruction and are not a defense against a privileged database rewrite.

## Reproduce the measurements

Run `services/exchange-engine/match bench` (on Windows, `.\services\exchange-engine\match.exe bench`). For the HTTP workload, set TEST_DATABASE_URL to a **disposable** PostgreSQL database, set EXCHANGE_BENCH=1 and run `npm test`. The integration suite creates test users and workspace data. Native parity tests run when the binary exists. CI builds it first.

Local run on Intel Core i7-1355U, 12 logical CPUs, 13.55 GiB usable RAM, Windows 10.0.26300, MinGW GCC 6.3.0 -O2, Node 24.16.0 and local PostgreSQL 19.0.

| Measurement | Rate | p50 | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| C++ plan only | 3.41 million plans/s | 300 ns | 400 ns | 500 ns |
| Authenticated loopback order | 38.83 orders/s | 24.910 ms | 31.166 ms | 35.436 ms |
| API queue and lock acquisition | same requests | 0.385 ms | 0.970 ms | 1.310 ms |

The single-threaded microbenchmark planned 200,000 market buys cycling through 1–64 lots against a prebuilt 32-ask book, producing 3,300,000 proposed fills in about 59 ms. This short run uses the Windows performance counter with approximately 100 ns steps. No input queue, book rebuild, settlement, process startup or persistence is timed there.

The API sample measured 120 sequential successful HTTP orders in about 3.09 seconds after initial test commands. It alternated two-lot limit sells and market buys at 150 USD, reversing accounts after each pair to keep inventory available. The measurement includes session checks, a native subprocess per request, replay, reference verification, settlement and commit. Queue time starts before acquiring a pooled connection and ends after workspace lock and role lookup. This is a local single-client sample. It does not establish capacity under contention or production performance.

## Verification and limits

Seeded tests generate 3,000 candidate commands, compare valid native and reference plans and replay all accepted commands. Fixtures exercise FIFO, price improvement, self-cross, cancellation, insufficient cash, precision and divergence. PostgreSQL tests race duplicate submissions and cancellations, interrupt a writer mid-transaction, recover in a fresh process and remove the checkpoint to force complete replay.

The lab has one instrument, 200 open orders, no fees and no external execution. The UI shows the last 40 commands. Full replay holds the writer lock and grows with history. Persistence depends on PostgreSQL durability settings. No replicated failover, host power-loss test, sustained load test or low-latency guarantee.
