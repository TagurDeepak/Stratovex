# Milestone 6 — Strategy Lab

Use Python 3.11 or newer with the standard library. The API launches python by default. Set STRATEGY_PYTHON to the interpreter path if needed. Follow the [identity setup](03-identity.md), run `npm run migrate -w @stratovex/api` for migration 003 and start both apps.

Sign in, select a workspace and open Strategy Lab. Name a crossover experiment, save it and choose Verify replay. Change the fast window and save a new version. Select the first version to inspect the original signals. Clone it under another name to branch from that version. All members can read shared versions. Owners, admins and researchers can create and replay them.

## Data and signals

The lab samples the last synthetic USD close of each complete 1, 5 or 15 minute interval from the first 720 minutes of 17 December 2026 UTC. Start and end must align with the interval. End is exclusive. Each version stores its parent, parameters, asset order, interval, time bounds, exact input closes, dataset hash, Python source hash and signals. The seed is null because these functions use no randomness. Replay requires matching worker source. Older versions retain their saved observations if the engine changes.

- Crossover compares the fast and slow simple moving averages and signals on a change of side.
- Momentum measures percentage change over the selected period.
- Mean reversion uses population standard deviation and a symmetric z-score threshold.
- RSI uses rolling sums of gains and losses. Lower and upper thresholds are inclusive.
- Pairs correlation computes Pearson correlation of aligned simple returns.
- Rebalance measures the percentage-point adjustment to restore the first asset's target weight after each full period.

Dashes denote warm-up or intervals between rebalance dates. Flat RSI, zero-variance z-scores and undefined correlations are labeled. Signals use information through the displayed close. Execution timing, costs, job scheduling and performance statistics belong to milestone 7.

## Learning and verification

Run `python -B -m unittest discover -s services/quant-worker` for hand-calculated examples, parameter failures and prefix invariance. Appending a future price must preserve all earlier observations. With TEST_DATABASE_URL set to a disposable PostgreSQL database, run `npm test` for immutable versions, replay and tenant isolation. The API bounds each isolated Python subprocess to eight seconds and three concurrent workers per API process. Workspace locking favors simple version ordering for short previews.
