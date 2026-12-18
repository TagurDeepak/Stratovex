import { getMigrations } from "better-auth/db/migration";
import { readFile } from "node:fs/promises";
import { identity, pool } from "./identity.js";

if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL");
const db = await pool.connect();
try {
  await db.query("SELECT pg_advisory_lock(33177)");
  const migration = await getMigrations(identity().options);
  await migration.runMigrations();
  await db.query("BEGIN");
  await db.query(
    "CREATE TABLE IF NOT EXISTS schema_versions(version integer PRIMARY KEY)",
  );
  const applied = await db.query(
    "INSERT INTO schema_versions VALUES(1) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (applied.rowCount)
    await db.query(
      await readFile(new URL("../001.sql", import.meta.url), "utf8"),
    );
  const paper = await db.query(
    "INSERT INTO schema_versions VALUES(2) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (paper.rowCount)
    await db.query(
      await readFile(new URL("../002.sql", import.meta.url), "utf8"),
    );
  const strategies = await db.query(
    "INSERT INTO schema_versions VALUES(3) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (strategies.rowCount)
    await db.query(
      await readFile(new URL("../003.sql", import.meta.url), "utf8"),
    );
  const jobs = await db.query(
    "INSERT INTO schema_versions VALUES(4) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (jobs.rowCount)
    await db.query(
      await readFile(new URL("../004.sql", import.meta.url), "utf8"),
    );
  const risk = await db.query(
    "INSERT INTO schema_versions VALUES(5) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (risk.rowCount)
    await db.query(
      await readFile(new URL("../005.sql", import.meta.url), "utf8"),
    );
  const solana = await db.query(
    "INSERT INTO schema_versions VALUES(6) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (solana.rowCount)
    await db.query(
      await readFile(new URL("../006.sql", import.meta.url), "utf8"),
    );
  const research = await db.query(
    "INSERT INTO schema_versions VALUES(7) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (research.rowCount)
    await db.query(
      await readFile(new URL("../007.sql", import.meta.url), "utf8"),
    );
  const exchange = await db.query(
    "INSERT INTO schema_versions VALUES(8) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (exchange.rowCount)
    await db.query(
      await readFile(new URL("../008.sql", import.meta.url), "utf8"),
    );
  const workflows = await db.query(
    "INSERT INTO schema_versions VALUES(9) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (workflows.rowCount)
    await db.query(
      await readFile(new URL("../009.sql", import.meta.url), "utf8"),
    );
  const operations = await db.query(
    "INSERT INTO schema_versions VALUES(10) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (operations.rowCount)
    await db.query(
      await readFile(new URL("../010.sql", import.meta.url), "utf8"),
    );
  const streams = await db.query(
    "INSERT INTO schema_versions VALUES(11) ON CONFLICT DO NOTHING RETURNING version",
  );
  if (streams.rowCount)
    await db.query(
      await readFile(new URL("../011.sql", import.meta.url), "utf8"),
    );
  await db.query("COMMIT");
} finally {
  db.release(true);
  await pool.end();
}
