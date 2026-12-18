# Milestone 10 — Team Research

## Local demo

1. Follow the [workspace setup](../../README.md#local-setup) with PostgreSQL and a verified account. From the repository root run `npm ci`, then `npm run migrate -w @stratovex/api` for migration 007. Restart both apps. Production servers require a fresh `npm run build`.
2. Select a workspace and open [Team Research](http://127.0.0.1:3000/#Team%20Research). Create a project. Invite another researcher from Workspace and open the same project in a separate browser profile.
3. Write a hypothesis and save a revision. Edit different parts in both profiles and save in either order. Check History and restore an earlier revision as a draft. Save it to publish another revision.
4. Send a chat message, mention a member in a notebook comment, assign a task and mark it complete. Check the online member list. Times use your browser's local time.
5. Upload a small UTF-8 text file or unquoted CSV dataset. Try a file with the following contents.

```csv
day,price
1,100
2,105
```

6. Download from the other profile. Search for words in the notebook, comments, tasks, file names or messages. Results show up to 40 matching entries and open the corresponding project. Complete two backtests to compare metrics from the latest 20 successful workspace runs.
7. Change the second member to viewer and check read-only controls. Remove them and verify that access stops.

## How collaboration works

A workspace has up to 50 projects. Each project owns one shared plain-text notebook and a conversation. Every member can read all projects in that workspace. Owners, admins and researchers can contribute. A viewer can search and download. Membership is checked on every request. The workspace lock serializes writes, including membership changes.

The browser edits a Yjs text document. **Save revision** submits its state. The API applies the incoming update to the latest snapshot and appends the merged binary state and searchable plain text together. Restoring a revision edits the current draft and preserves the old entries. Two participants can save from the same base without replacing each other's whole document. Overlapping edits can still require human review. Unsaved edits live in the tab and can be saved after reconnecting. Keep the tab open until the save succeeds.

PostgreSQL sequences establish message order. A unique project, author and request key suppresses repeated submissions with the same key. The most recent 30 entries of each type load first. History uses earlier sequence numbers. Private file bytes are stored in PostgreSQL. A separate table holds one-use, user-bound download tickets valid for 60 seconds. Redemption checks current membership again. The worker validates files and CRDT updates with a time and heap limit.

The API accepts POST /v1/research through /api/research. WebSocket /v1/research/stream uses the same host as the market socket. It sends refresh signals only. Clients reload authorized state on connection and changes, with an eight-second fallback poll. The server checks active sessions and membership every five seconds. Presence is local to one API process.

## Limits and remaining work

- Save-based merging, one notebook per project, 16,000 UTF-16 units and 64 KiB encoded snapshot bytes. No keystroke streaming, shared cursors, offline disk queue or automatic history compaction.
- Comments apply to the notebook. Mentions identify a member in the thread. No email delivery, inline anchors or private subgroups.
- Files are limited to 64 KiB each and 5 MiB per workspace. Use simple ASCII filenames and rectangular CSV with a header, at least one data row and 2–100 columns. Quoting, formula-like cells and binary formats are rejected. Search covers filenames, not file contents. Sharing a dataset does not run it as a backtest.
- Local private database storage only. S3-compatible storage, malware scanning, file removal and production retention policies remain open. Worker threads limit parsing resources but share the API process. Per-user limits are process-local, with 12 upload attempts and 180 other research POSTs per minute.

## Verification

Run `npm run check`. Set TEST_DATABASE_URL to a disposable PostgreSQL database for the integration suite. It exercises two authenticated users, retry deduplication, tenant isolation, viewer restrictions, file validation, one-use and expired tickets, concurrent and disconnected edits, assignments, search and membership revocation during an active socket.
