# Milestone 15 | Staging runbook

## Deployment boundary

The Dockerfile builds the TypeScript apps and native matcher and includes Python. One unprivileged Kubernetes pod shares loopback between Next and the API. Only the migration init container and API read the application secret. Kubernetes manifests are the infrastructure as code for application resources on an existing cluster. Recreate intentionally trades availability for single ownership of local sockets, scanners and demo feeds. The embedded relay is the default. Do not add replicas before moving those responsibilities into shared services.

## Staging exercise

1. Use an isolated staging cluster with NetworkPolicy, an nginx ingress class in ingress-nginx, a private PostgreSQL instance, and a stratovex namespace. Set DNS to the ingress. Supply a valid TLS keypair as stratovex-tls. Allow the service account to pull the private image. Use a managed secret store to populate the stratovex Secret with DATABASE_URL (verified TLS), BETTER_AUTH_SECRET (independent random value), and optional Google credentials. Do not enable the local mailbox. Password signup requires a production email delivery adapter which is still missing. Use a preverified staging account.
2. Set the GitHub staging environment variable PUBLIC_HOST to the bare DNS name and secret KUBECONFIG_BASE64 to a namespace-scoped deployment credential. Protect the environment with review. Run CI first. The manual Staging release workflow on main checks dependencies, builds and scans the image, pushes to GHCR, validates the manifest on the server and waits for rollout and HTTPS. No automatic deployment on push.
3. To rehearse locally on a Docker host, run `docker build --build-arg PUBLIC_HOST=demo.example.org -t stratovex:test .`. The host is compiled into secure socket URLs. Render APP_HOST and APP_IMAGE in ops/cluster.yaml as in the workflow. Check HTTP redirects to HTTPS, certificate chain and expiration, /api/health, login and both WebSocket upgrades. Verify /internal/metrics is inaccessible from the public origin.
4. On failure inspect pod events, init container logs and database readiness. Never paste secrets into tickets. For compatible schemas run `kubectl -n stratovex rollout undo deployment/stratovex` and check rollout status. For incompatible changes stop writers, restore into a new database, point the previous release at it and verify counts and replay before reopening. Reapply the previous network and ingress manifests separately.

## Observability and recovery

Use Prometheus pod annotation discovery in monitoring. Load ops/alerts.yaml and import ops/dashboard.json into Grafana with Prometheus as default source. Compare 5-minute error and slow-request ratios against 1% and 5% goals. Check the operator report for event lag. Investigate missing targets via probes, database pool saturation and ingress health. Slow or interrupted requests log an ID returned in X-Request-ID. Metrics include long-lived responses. These are diagnostic counters, not distributed traces.

For local physical backup, stop PostgreSQL cleanly and keep it offline during `node ops/snapshot.mjs PGDATA NEW_BACKUP`. Run again from NEW_BACKUP to a new restore directory on the same platform and engine version. Use a private encrypted volume, the original database OS owner and no external tablespaces or linked WAL. Discard any failed copy. Start the restored instance on an isolated port, compare counts and event IDs, then test replay. Production requires managed snapshots and point-in-time recovery, with retention, encryption and periodic restore verification. A volume alone is not a backup.

Local PostgreSQL 19 drill copied and restored a migrated test database in 3.11 seconds including restart and verification after shutdown. Counts matched for 3 workspaces, 26 exchange entries and 155 processed events. The sorted outbox UUID digest matched. This is a small fixture, not a production recovery objective.

YAML was parsed locally. Image build, container scan, TLS termination, cluster policies, dashboard rendering and rollout require a deployment environment and remain unverified. No cloud resources were created.
