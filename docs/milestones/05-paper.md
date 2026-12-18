# Milestone 5 — Paper trading

Follow the [identity setup](03-identity.md). Existing accounts need the new migration too. Run `npm run migrate -w @stratovex/api` and restart both apps. Select a workspace, open Trade and create a portfolio. Submit a buy, then a smaller sell. Refresh Portfolio to update marks and expand an event for its transfer pairs. Overview remains an independent synthetic illustration.

Owners, admins and researchers may create portfolios and trade. Viewers can read. Each workspace supports 20 portfolios. The API defaults to 100000 virtual USD per new portfolio and a gross order range from 0.01 to 100000 USD. Configure PAPER_CREDIT_USD and PAPER_MAX_ORDER_USD in the API environment. Use the same market source as the portfolio. The synthetic feed is for deterministic simulation. Kraken mode uses the latest closed minute. The API rejects stale and absent prices and reports unavailable equity when a holding lacks a mark.

POST /v1/paper accepts a workspace UUID and action. Use read with an optional portfolio UUID, create with name, or order with portfolio, symbol, side and decimal string quantity. Use a fresh UUID Idempotency-Key for each mutation and retain it across retries. Requests use the same origin, session and X-Stratovex header as workspace actions.

## Learning notes and evidence

The [accounting decision](../adr/0005-paper-accounting.md) defines rounding and settlement. In the PostgreSQL test, two buys of 600 SOL at 100 USD compete for 100000 USD. One fill costs 60060 USD including fees. Selling 200 at 120 yields 23976 USD after fees, releases 20020 USD of basis and realizes 3956 USD. The remaining 400 SOL show 7960 USD unrealized profit. Set TEST_DATABASE_URL to a disposable PostgreSQL database and run npm test to exercise the race, duplicate submission, key conflict, stale mark and membership checks.

Replay processes the entire portfolio under a workspace lock. The UI shows the latest 100 events and refreshes on request. Larger histories will need pagination and measured projection work. Open orders, partial fills, cancellation, advanced exposure limits and background settlement are future work.
