# ADR 0002 — PostgreSQL and local development

**Status** Accepted for milestone 1

Use PostgreSQL 17 for transactional data. Compose supplies a versioned local image and a named data volume. The applications run as host processes during development for straightforward debugging. Bind the database and apps to loopback for this baseline. GitHub Actions checks database startup and basic SQL connectivity.

The image tag corresponds to PostgreSQL 17.12 on Debian Bookworm. [PostgreSQL release notes](https://www.postgresql.org/docs/release/17.12/) · [Official PostgreSQL image tags](https://hub.docker.com/_/postgres/tags?name=17.12-bookworm)

SQLite would simplify local setup but differ from the intended database in concurrent writes, locking, and supported schema features. A hosted development database would introduce provider accounts and connectivity for routine work. Containerizing the apps now would add an image build and introduce host-to-container development differences before the project has a deployment milestone.

Choose and document migration tooling and tenant constraints with the identity schema in milestone 3. Before paper trading, record amount precision, rounding, posting rules, and concurrency behavior in a separate ADR. Add Redis, queues, and other infrastructure when the features that use them are implemented.
