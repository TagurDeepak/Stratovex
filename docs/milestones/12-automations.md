# Milestone 12 — Automations and notifications

## Local demo

Follow [local setup](../../README.md#local-setup) with PostgreSQL and a verified account. Run `npm run migrate -w @stratovex/api` from the repository root. Restart both apps after rebuilding. No webhook or external email provider is needed.

1. Sign in, select a workspace and open [Automations](http://127.0.0.1:3000/#Automations).
2. Name a manual notification and select **Create workflow**. Use **Run now** once. Watch the inbox and bell, mark all read and reload. Pause or resume the workflow.
3. For a conditional rule, choose **My Exchange Lab fills** and set a minimum of 2 SOL. In the same workspace submit a resting sell from Alpha and a crossing buy of 2 SOL from Beta. A notification should appear for the incoming command. An order that only rests produces no alert.
4. Try **My backtest finishes** with a specific terminal outcome. A scheduled rule first fires after 15 minutes, one hour or one day. The API must be running. Overdue intervals coalesce into one run after downtime. The next interval begins at the scan, and resuming resets the timer.
5. Enable **Local email copies** with LOCAL_MAILBOX=true on a loopback origin. Inspect `apps/api/.mailbox/alert-<run id>.json` when running via npm. This is local development mail. In-app and local email preferences apply to notification actions only. Mark all read includes items outside the displayed 50.

## Behavior and design

Rules and notifications are private to their creator within a workspace. Owners, admins and researchers can create up to 20 enabled rules. Viewers cannot run or change rules. Removing a member or downgrading them to viewer pauses their rules and cancels queued work. Server-sent events refresh unread counts using current session and membership. The page also polls for history.

A rule has one trigger, an optional threshold or outcome filter and one action. Exchange fills count the summed filled quantity of the creator's incoming command. Backtest triggers watch the creator's terminal job transitions. Completion rules cannot submit another backtest. Paper actions submit simulated SOL market buys or sells of up to 1 SOL per run. Backtest actions queue a saved directional strategy version with 10 bps fees and 5 bps slippage. Success means the job was queued. Inspect its final result in Backtests.

Migration 009 inserts event-triggered runs in the source transaction. Unique rule and event pairs deduplicate runs. Manual retries must reuse their Idempotency-Key. Each invocation's UUID becomes the paper or backtest request ID. Those services check active execution and permissions inside the workspace lock and enforce their normal risk or job limits. The inbox uses a unique run key. File creation for local mail is exclusive.

The API scans once per second, claims one run per tick with a 30-second lease and recovers expired leases. The first two transient failures wait 5 and 20 seconds. A third failure or final lease expiry becomes a dead letter. Invalid inputs, denied webhook targets and rejected paper orders can terminate sooner. Queue capacity is 25 active runs per workflow. Overflow is recorded as dead. A pause prevents new runs and cancels outstanding work. It cannot undo a committed order or a delivery already sent.

## Optional outbound webhook

Keep the three WORKFLOW_WEBHOOK variables blank for offline work. Configure the API environment only for a receiver you control. Set WORKFLOW_WEBHOOK_WORKSPACE to the exact workspace UUID, WORKFLOW_WEBHOOK_URL to one canonical public HTTPS URL and WORKFLOW_WEBHOOK_SECRET to a dedicated random secret of at least 32 characters. Restart the API. The URL is visible to that workspace, so never put credentials in it. Existing rules fail closed if the configured target changes.

The worker sends only version, run ID, rule ID and event identifier. It accepts HTTPS on the default port, rejects credentials, URL queries, fragments and IP literals, validates all resolved IPv4 answers on each attempt and pins a checked address while preserving TLS hostname validation. IPv6 is unsupported. Redirects fail and the delivery deadline is five seconds. Only 2xx responses succeed. See [OWASP's SSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) and [IANA's IPv4 special-purpose registry](https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry.xhtml).

Receivers should check X-Stratovex-Time (Unix seconds), verify the hex HMAC-SHA256 in X-Stratovex-Signature after the sha256= prefix using a constant-time comparison, reject stale timestamps and durably deduplicate Idempotency-Key before applying effects. The signed bytes are the timestamp, a dot, the run UUID, a dot and the exact raw JSON body. Retries keep the same run UUID. A receiver can process an attempt before its response is lost.

## Tests and limits

Run `npm run check` and use TEST_DATABASE_URL pointing to disposable PostgreSQL for the integration suite. The webhook tests use mocked DNS and HTTPS. Coverage includes unsafe targets, mixed DNS answers, redirects, signature bytes, trigger predicates, duplicate paper runs, queue limits, local mail, retries and membership removal.

This local version supports one action per rule, one configured webhook destination, a single worker loop per API instance, 50 recent history rows and 50 inbox items. There is no external mail delivery, distributed broker, visual branching editor, automatic dead-letter redrive or production egress firewall. Network-level egress restrictions and managed secret storage remain deployment work.
