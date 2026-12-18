# Milestone 7 — Backtests

## Run a simulation

Follow the [Strategy Lab setup](06-strategy-lab.md). Run `npm run migrate -w @stratovex/api` to apply migration 004, then start the API and web app. Sign in and save a crossover, momentum, mean-reversion or RSI version with at least four bars. Open Backtests, select that version, choose whole basis points from 0 to 100 for each cost and run it. Compare the equity curves, inspect the trades, then download the CSV and JSON report. History displays the latest 50 runs. Workspace viewers have read access. Editors can cancel waiting or running jobs and retry failed or cancelled jobs.

## Execution and measurement

The API reconstructs synthetic OHLCV bars from the saved sampling interval and verifies every close against the version's input. It stores these bars, the immutable strategy reference, cost settings and Python engine hash. Pairs correlation and rebalance produce analysis values without directional trading instructions. Supported samples contain 4–720 bars drawn from the first 12 hours of the synthetic fixture.

The Python process consumes frozen signals. A buy at close i invests all available cash at open i+1, including the fee in sizing. A sell liquidates the full position at the next open. Redundant signals have no effect. The last signal expires. Slippage raises buy prices and lowers sell prices. Both costs are measured in virtual USD. Each run assumes unlimited liquidity, fractional sizes and a final close mark. There is no intrabar path or queue model. Gross buy-and-hold buys at the first open. The simulation uses its own 100,000 USD starting balance and has no paper-ledger side effects.

Returns use successive close equity values starting with initial capital. Volatility uses sample standard deviation. Sharpe uses mean return over that deviation. Sortino uses root mean squared negative returns over all periods. Both ratios assume zero risk-free rate and scale by the square root of 365 × 1,440 divided by bar minutes. Max drawdown is the largest relative decline from a running equity peak. Win rate counts profitable completed round trips after costs. Fills count both sides. A zero denominator yields N/A. Annualized compound return requires at least a year of observations. Annual volatility and ratios extrapolated from short samples are highly uncertain.

## Holdout exercise

The first floor(70% × bars) and remaining bars run independently from flat balances. Signals can use already observed warm-up history, including the previous close for the first holdout open. The split uses fixed parameters. To see selection bias, compare several lookbacks on the first window. Record the winner before inspecting the holdout. Repeatedly changing it after viewing holdout results contaminates that estimate. For a manual walk-forward exercise, advance the end date within the fixture, record the next unseen window and keep prior choices frozen. The current universe excludes delisted assets, so it cannot measure survivorship effects. Synthetic prices and volumes cannot establish real liquidity or forecast returns.

## Queue and failure behavior

PostgreSQL stores up to four pending jobs per workspace. Each API process claims one job at a time with row locking and SKIP LOCKED. A child runs the fixed Python file in isolated mode with a ten-second timeout and one-million-byte output cap. The 30-second lease allows another process to reclaim an interrupted attempt, up to three claims. Completion requires a matching running state and attempt number. Cancellation wins if committed first. A retry creates a separate run with the original inputs. Replaying the same actor and workspace request key returns the existing run. The API rechecks membership on submission, execution, report retrieval and each progress stream query.

POST /v1/backtests supports list, read, start, cancel and retry. Start and retry require a UUID Idempotency-Key. GET /v1/backtests/progress streams state and attempt changes for a workspace and run ID. The client falls back to polling on disconnect. Progress is stage-based. A fast job can complete between two observations.

Run `python -B -m unittest discover -s services/quant-worker` for calculation fixtures. In the four-bar case a signal at 60 buys at 100, sells at 90 and produces a 25% drawdown from 120,000 to 90,000. Run npm test with TEST_DATABASE_URL pointing to a disposable PostgreSQL database for queue recovery, failure, access, cancellation and replay checks.
