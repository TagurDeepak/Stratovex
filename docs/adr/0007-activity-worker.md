# 0007. Extract event delivery and activity reporting

An exchange fill changes the journal and balances together. Requiring Kafka before commit would couple order availability to the broker. Publishing directly after commit would leave a crash window. Instead PostgreSQL captures event metadata in the business transaction. A separate Node process owns Kafka publishing and the activity projection. The API can still serve the last committed counts while the worker is offline.

In a local Kafka drill an abruptly stopped worker left the projection unchanged while ten more events committed. Restart restored the expected count in about ten seconds. This supports an independent restart boundary for reporting. It gives no throughput justification for splitting matching from settlement. Keep those together. Embedded mode uses the same outbox and projection without Kafka for small installations.

The worker shares the application database and validates messages against canonical rows. This simplifies quarantine and replay but makes database retention and availability shared dependencies. The activity inbox belongs to this one projection. A second independent consumer needs its own group and inbox. See the [runbook](../milestones/14-streams.md).
