# Milestone 8 — Portfolio risk and conditional orders

Follow the [paper setup](05-paper.md), apply migration 005 with `npm run migrate -w @stratovex/api` and restart both apps. In Trade, create a synthetic portfolio. Buy one SOL and inspect the allocation and risk figures. Set a buy limit below the current price, inspect the USD reservation, then cancel it. Set a sell stop below the current price to reserve units. Use Refresh valuation to see the latest snapshot and any background settlements.

## Decisions and assumptions

The owner can edit each portfolio's gross order and per-asset USD caps while the order book is empty. The default asset cap is 100,000 USD. The server's PAPER_MAX_ORDER_USD bounds the order cap. Existing positions can exceed their cap through price changes. Buys count marked holdings, outstanding same-symbol buys at their thresholds and the proposed purchase. Sells can reduce exposure. All orders respect the gross order cap and available balance. Each portfolio supports 50 pending orders.

POST /v1/paper accepts kind market (default), limit or stop with a positive six-decimal trigger string for conditional orders. Use action cancel with orderId or action policy with maxOrder and maxPosition. Send the workspace, portfolio and a fresh UUID Idempotency-Key. Existing paper events replay with zero outstanding holds.

Buy limits qualify at or below the trigger, sell limits at or above. Stops reverse those comparisons. Orders use the latest fresh closed minute price at submission or scan. A resting buy holds threshold value plus fees. A resting sell holds units. Stop gaps may require additional available cash. On eligibility, the service releases the hold and either settles at the observed price or rejects on failed checks, all under one transaction. Permission loss cancels pending orders on the next scan. Missing or stale data defers existing orders. A unique terminal reference and the workspace lock serialize cancellation and settlement. A retry returns the original submission result. Read the portfolio for current status.

The API scans batches of 25 once per second. Crossings between scans, during outages or inside candles can be missed. Fills assume unlimited liquidity, zero slippage and the existing 10 bps fee. Partial fills require a future liquidity model.

## Risk estimates

Invested exposure sums marked positions. Equity includes reserved cash and units. The current-weight model applies today's weights to 120 aligned one-minute simple returns, treating cash as flat. It reports one-minute sample standard deviation, Pearson asset correlations and peak-to-trough drawdown of the compounded current-weight path. Educational historical VaR is the nearest-rank 95th percentile of one-minute USD losses floored at zero. Constant series have undefined correlation. Stale prices, gaps and insufficient samples suppress estimates. These figures describe a short hypothetical window. They cannot predict losses.

## Verification

Run npm test with TEST_DATABASE_URL set to a disposable PostgreSQL database. The tests exercise conflicting buys, role checks, pending reservations, a cancellation race, duplicate scans, price improvement and ledger reconstruction. The analytical fixture alternates 90 and 100 for two perfectly correlated assets with half the portfolio in cash. The resulting 95% VaR is 50 USD on 1,000 USD equity.
