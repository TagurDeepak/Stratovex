# Milestone 14 | Durable event delivery

## Setup and demo

Follow the root setup, configure the API database and run `npm run migrate -w @stratovex/api` before restarting the API and web app. Migration 011 captures new writes only. With the default embedded mode, submit a resting limit order in Exchange Lab. As a workspace manager open Settings, expand Workspace activity and select Refresh usage. OrderAccepted should increase. Cancel the order and refresh again. The platform operator can load a separate aggregate report for the relay, cache and queues.

For the separate [activity worker](../adr/0007-activity-worker.md), run `docker compose --profile streams up -d` locally. Use the following in apps/api/.env alongside the existing database settings.

```ini
STREAM_MODE=external
KAFKA_BROKERS=127.0.0.1:29092
KAFKA_TOPIC=stratovex.events.v1
REDIS_URL=redis://127.0.0.1:26379
```

Restart all API instances in external mode, then run `npm run stream -w @stratovex/api` from the root. Use a dedicated topic per database. Allow automatic topic creation locally or provision three partitions. Stop the worker, cancel another resting order and inspect pending events. Restart it and refresh. Embedded mode bypasses Kafka, so switching modes does not backfill previously published rows.

## Contract and failure handling

Each v1 JSON envelope carries a UUID id, version, UTC at, tenant (null for public market data), aggregate, decimal string sequence, type, correlation and causation. Correlation groups a request, run or watch. Causation identifies the source record or parent event. No message content, quotes, secrets or balances are included. These events support activity counts, not journal reconstruction. See 011.sql for mappings. BacktestCompleted covers all terminal outcomes. A successful market poll emits per received symbol. Market snapshots are in memory and observations during database downtime can be lost.

The aggregate key identifies a portfolio, exchange workspace, job, watch, rule, notification run or symbol. A locked sequence row serializes each aggregate within PostgreSQL. Only the earliest unpublished sequence can be claimed. Kafka routes matching keys to the same partition. Keep partition count fixed for a topic generation. There is no global order. Late duplicates can arrive after newer sequences. Counts and maximum timestamps tolerate reordering.

Delivery is at least once. A 30-second claim expires after a crash. Publication is recorded after broker acknowledgement. The worker commits offsets after committing the inbox ID and count together. A lost acknowledgement can repeat delivery without adding another count. Invalid messages leave a digest in stream_reject. Redis holds only a 60-second last-application marker. Its loss cannot change balances or delivery.

The operator report shows unpublished age, pending, parked, published without inbox receipt, processed and rejected counts. A relay heartbeat older than 45 seconds shows offline. Rising inflight counts warrant checking consumer connectivity even with a healthy relay. After five failed attempts, a parked head blocks its aggregate. Fix connectivity first. Inspect the affected row and redrive one reviewed ID with a bound parameter.

```sql
UPDATE event_outbox SET attempts=0, parked=false, available=now(), lease=NULL
WHERE id=$1 AND parked AND published IS NULL;
```

If broker retention expires before consumption, pause relays and requeue verified missing IDs by clearing published and resetting attempts and available only where no processed_event exists. Preserve the inbox. Local Compose is single-node plaintext. Replication, authenticated transport, monitoring, archiving and retention policies remain deployment work. Database history grows until managed.

## Drills and learning notes

- Run `npm run check`. Set TEST_DATABASE_URL to a disposable PostgreSQL database for the integration suite. It exercises rollback, lost acknowledgements, parking and recovery, tenant isolation and exchange replay. Market tests check socket reconnection and stale provider responses.
- From apps/api with a fresh migrated disposable database, set DATABASE_URL and TEST_DATABASE_URL to the same URL, export KAFKA_BROKERS and a unique KAFKA_TOPIC starting with drill-, then run `node test-support/stream-drill.mjs`. Keep other writers off this database. It checks duplicate and malformed delivery, kills its own worker and measures recovery of ten queued events.
- For dependency drills on isolated infrastructure, stop Redis while the worker is running, emit an event and verify counts advance with degraded cache. Restart Redis and verify online. Restart PostgreSQL and submit a new event after readiness. The harness also accepts a parent via Node IPC to perform these steps on redisDown, redisUp and postgresRestart, replying ready after each.
- In one local run against Kafka 4.1.2, Redis 7.0.15 and PostgreSQL 19, catch-up took 10.2 s, delivery with Redis unavailable took 0.31 s, and the first event after database readiness took 2.15 s. These are observations from a single development machine. The important invariant is one committed effect per ID across failures.
