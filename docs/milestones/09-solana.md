# Milestone 9 — Solana intelligence

## Try it

1. Follow the [workspace setup](../../README.md#local-setup). With the API database configured, run `npm run migrate -w @stratovex/api` from the repository root to apply migration 006. Restart both apps. Rebuild first with `npm run build` if using production servers.
2. Open [Solana Intelligence](http://127.0.0.1:3000/#Solana%20Intelligence). The default `SOLANA_NETWORK=demo` uses no external RPC. The local API is required. Expand Token accounts and click a finalized signature to inspect its fee, programs and accounts. Public lookup works without signing in.
3. Sign in with a verified account, select or create a workspace, then return to Solana Intelligence. Click **Watch account**. On an idle server, allow about 15–20 seconds for the first unread alert. Compare a confirmed row with its finalized version. Try **Mark all read**, **Mute** and **Enable alerts**. These controls affect the whole workspace. Viewers can inspect watches only.
4. The demo snapshot is fixed. The watch advances every scan through a finite sequence of 49 synthetic signatures. Removing a watch deletes its history. Re-add it to replay.
5. To opt into public RPC set `SOLANA_NETWORK=devnet` in `apps/api/.env` and restart the API. Inspect a public Devnet address. Queries disclose identifiers to the public endpoint. Use only public addresses and transaction IDs. Switching networks isolates watchlists and pauses indexing on the inactive network.

## How it works

The web app posts to /api/solana, forwarded to /v1/solana. Account inspection combines a confirmed account snapshot with recent signatures and separately sampled SPL Token and Token-2022 accounts. Each balance is per token account. The responses can span different slots. Transaction detail supports finalized legacy and version 0 transactions.

Each workspace can track ten addresses per network. The worker claims one due watch every two seconds using a database lease. The initial scan seeds up to 50 signatures silently. Later scans page back toward the previous cursor, persisting the page boundary and new head with the observations. This allows retries without moving the cursor past failed writes. The UI displays the latest 50 rows. Mark all read covers older alerts too.

A signature identifies an observation within a watch. Its slot and outcome can change. The worker rechecks up to 100 provisional observations per scan. Missing or processed results remain unresolved. The first finalized write freezes the record and raises one in-app alert when enabled, including for failed transactions. Replaying pages preserves acknowledgment. Muting suppresses future alerts while indexing continues.

The Devnet adapter allows 24 calls per rolling ten seconds per process, pauses for 30 seconds on HTTP 429, times out after six seconds and caps individual responses at 2 MB. Failed scans retain their cursor and retry when the lease expires. No automatic fallback to synthetic data.

## Verification and limits

Run `npm run check`. Set TEST_DATABASE_URL to a disposable PostgreSQL database for the integration suite. Tests cover offline mode, unsupported networks, public key lengths, RPC pagination parameters, throttling, changed and missing statuses, watch deduplication, alert controls and workspace access.

This is a polling index for selected addresses. Very busy accounts may outpace ingestion. History depends on RPC retention. There is no full archival import, automatic pruning, distributed quota or external alert delivery. No mainnet, wallet login, signing or transactions are enabled. No DEX analytics are exposed because there is no verified protocol adapter. AMM reserve models and order-book depth require distinct inputs.

RPC references include [signature history](https://solana.com/docs/rpc/http/getsignaturesforaddress), [status reconciliation](https://solana.com/docs/rpc/http/getsignaturestatuses) and [token accounts](https://solana.com/docs/rpc/http/gettokenaccountsbyowner).
