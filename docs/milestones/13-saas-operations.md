# Milestone 13 — SaaS operations

## Run locally

Follow the [workspace setup](../../README.md#local-setup). Set LOCAL_MAILBOX=true for account verification and closure. From the repository root run `npm run migrate -w @stratovex/api` to apply migration 010, then `npm run build` and restart both servers. No provider account or external payment service is required.

1. Sign in and choose a workspace. Open [Settings](http://127.0.0.1:3000/#Settings). The plan applies to that workspace. The privacy controls apply to the signed-in account.
2. As owner, choose **Start test checkout**. The current plan stays active while checkout is pending. Confirm to simulate a paid event or cancel to abandon it. No payment credentials are collected and no charges occur.
3. Expand **Configure daily caps**. Set API calls to one, issue a usage key and copy it before hiding it. Call the endpoint twice. The second call returns HTTP 429 if the first used the last slot. Refresh usage to inspect the count. Restore the cap and try rotation and revocation.
4. Expand **Workspace audit** to see the most recent 60 entries. Actions include membership changes, invitations, billing, limits, key lifecycle, successful API usage and privacy requests. The table shows actor IDs and local timestamps. UUID references are abbreviated. Existing simulation journals retain order and settlement details.
5. Use **Export my data** to download a private JSON file. Test deletion only with a disposable account.

## Tier policy and metering

| Workspace plan | Successful API key reads per UTC day | Backtest submissions per UTC day | Active keys |
| --- | ---: | ---: | ---: |
| Starter | 100 | 20 | 2 |
| Plus | 1,000 | 100 | 10 |

These are local test defaults. Custom limits may lower either daily quota to zero. Explicit caps persist across tier changes and are bounded by the current tier. Downgrades require revoking excess keys. A plan change does not reset usage. The existing four-pending-job limit still applies. Accepted submissions, including automation and explicit job retries, consume a slot even if later cancelled. Replaying the same job request ID does not. Counters begin with migration 010. The workspace row lock serializes quota checks and increments with the corresponding database writes. Rollbacks do not consume slots.

## Test billing protocol

The API holds one pending ten-minute checkout per workspace. Confirming as the owner invokes the local test signer and the same verification and settlement code as an authenticated test callback. Browser navigation alone cannot change a tier. The stored checkout supplies the workspace, purchaser and plan.

For a separate test harness, configure TEST_BILLING_SECRET on the API with a dedicated random value of at least 32 characters. An unset or shorter value selects an ephemeral server secret for the built-in simulator. POST /v1/operations/billing accepts checkout and event UUIDs plus stamp as Unix milliseconds. X-Test-Signature must be the lowercase hexadecimal HMAC-SHA256 over `test.paid.<checkout>.<event>.<stamp>`. Verification accepts a five-minute timestamp window. A unique event ID and a locked checkout prevent duplicate grants. Cancelling, replacing or transferring ownership invalidates outstanding checkout. This is a local protocol without recurring invoicing, taxes, payment retries or production billing.

## API keys and roles

Only owners can set limits, change plans and issue or rotate a key. Admins can review recent audit events and revoke keys. Researchers and viewers see plan usage only. Transfer invalidates active keys. The API returns a 256-bit random bearer credential once and stores its SHA-256 verifier, scope, owner, workspace and usage metadata. Rotation revokes the previous credential in the same transaction. Keep tokens out of URLs, screenshots, shell history and source control.

Send an Authorization header with the Bearer scheme to the local API on port 4000. Substitute the workspace UUID shown in Settings. A key permits one read-only endpoint.

- `GET /v1/operations/data/<workspace>/usage` returns plan and counters.
- `GET /v1/operations/data/<workspace>/backtests` returns IDs, states and creation times for up to 25 recent jobs.

These credentials do not authorize browser session routes. The design follows the [OWASP REST guidance](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html) and [logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html). Local HTTP is for loopback development only.

The [Operations page](http://127.0.0.1:3000/#Operations) retains public health checks. To enable aggregate platform reporting, set OPERATIONS_USER_ID to one verified user's internal ID and restart the API. Leave it empty to disable. Each successful report read writes an operator_log entry. The report contains counts of workspaces, active jobs, dead letters and daily key calls. Operator status does not confer membership, key management or research access.

## Privacy and retention

Export includes profile, current memberships, key metadata, accessible alert preferences and inbox, workflow summaries, the user's audit actions, accessible authored research entries and files, paper events and backtest job metadata. File bytes are Base64. This is an account activity export. It excludes credentials, key verifiers, session secrets, external logs, full simulation artifacts and other members' private data. Exports are assembled in memory for local datasets.

To close an account, first transfer every owned team and clear pending paper orders. Request a deletion code from Settings. In the same signed-in browser session open the link from the matching JSON file under apps/api/.mailbox, or paste the portion after `closure=` into the form. Type DELETE and confirm. The single-use challenge expires after ten minutes. New challenges have a one-minute cooldown.

Closure removes sessions, connected login accounts, MFA credentials, personal research projects, personal files, personal Solana watches, preferences and inbox data. It removes team memberships, disables workflows, cancels pending backtests, invalidates pending checkouts and revokes credentials. The profile is replaced with a tombstone under its original internal ID. Simulation history, immutable experiment versions, team contributions, shared watches, usage, billing, disabled workflow records and append-only audit history remain for the lifetime of the local database to preserve attribution and replay. Shared content can still include personal information. Local mail, exported copies and backups require separate retention management. There is no automated purge schedule or compliance certification.

## Verification

Run `npm run check`. Set TEST_DATABASE_URL to a disposable PostgreSQL database for the integration suite. It tests signed, forged and duplicate callbacks, scope and tenant substitution, revocation, key rotation, concurrent quota races, admin restrictions, transfer invalidation, operator isolation, audit immutability, private export and confirmed account closure. A blocked checkout, unauthorized key read or failed deletion must leave the preceding state intact.
