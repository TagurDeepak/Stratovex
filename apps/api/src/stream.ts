import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { pool } from "./identity.js";

type Row = {
  id: string;
  workspace_id: string | null;
  aggregate: string;
  seq: string;
  kind: string;
  version: number;
  correlation: string;
  causation: string;
  created: Date;
  lease: string;
  attempts: number;
};
export function envelope(row: Row) {
  return {
    id: row.id,
    version: row.version,
    tenant: row.workspace_id,
    aggregate: row.aggregate,
    sequence: row.seq,
    type: row.kind,
    correlation: row.correlation,
    causation: row.causation,
    at: row.created.toISOString(),
  };
}
export type Publish = (key: string, body: string) => Promise<void>;
export async function project(key: string, body: string) {
  let event;
  try {
    if (typeof body === "string" && body.length <= 4096)
      event = JSON.parse(body);
  } catch {
    event = null;
  }
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const row: Row | undefined =
      typeof event?.id === "string" &&
      /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(event.id)
        ? (await db.query("SELECT * FROM event_outbox WHERE id=$1", [event.id]))
            .rows[0]
        : undefined;
    if (
      !row ||
      row.version !== 1 ||
      key !== row.aggregate ||
      !isDeepStrictEqual(envelope(row), event)
    ) {
      await db.query(
        "INSERT INTO stream_reject(digest,reason) VALUES($1,'Unknown or invalid envelope') ON CONFLICT DO NOTHING",
        [
          createHash("sha256")
            .update(body ?? "")
            .digest("hex"),
        ],
      );
      await db.query("COMMIT");
      return "rejected";
    }
    const accepted = await db.query(
      "INSERT INTO processed_event(id) VALUES($1) ON CONFLICT DO NOTHING",
      [row.id],
    );
    if (accepted.rowCount)
      await db.query(
        `INSERT INTO activity_count(channel,kind,total,latest) VALUES($1,$2,1,$3)
ON CONFLICT(channel,kind) DO UPDATE SET total=activity_count.total+1,latest=greatest(activity_count.latest,excluded.latest)`,
        [row.workspace_id ?? "public", row.kind, row.created],
      );
    await db.query("COMMIT");
    return accepted.rowCount ? "applied" : "duplicate";
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

export async function publishOne(send: Publish) {
  const row: Row | undefined = (
    await pool.query(`UPDATE event_outbox SET attempts=attempts+1,lease=gen_random_uuid(),available=clock_timestamp()+interval '30 seconds'
WHERE id=(SELECT candidate.id FROM event_outbox candidate
WHERE candidate.published IS NULL AND NOT candidate.parked AND candidate.available<=now()
AND NOT EXISTS(SELECT 1 FROM event_outbox prior WHERE prior.aggregate=candidate.aggregate AND prior.seq<candidate.seq AND prior.published IS NULL)
ORDER BY candidate.available,candidate.created LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`)
  ).rows[0];
  if (!row) return false;
  try {
    if (row.attempts > 5) throw Error("Expired lease");
    await send(row.aggregate, JSON.stringify(envelope(row)));
    await pool.query(
      "UPDATE event_outbox SET published=clock_timestamp(),lease=NULL WHERE id=$1 AND lease=$2",
      [row.id, row.lease],
    );
    return true;
  } catch (error) {
    await pool.query(
      "UPDATE event_outbox SET lease=NULL,parked=attempts>=5,available=now()+make_interval(secs=>least(30,power(2,attempts))) WHERE id=$1 AND lease=$2",
      [row.id, row.lease],
    );
    throw error;
  }
}

export class Relay {
  private closing = false;
  private scheduled?: NodeJS.Timeout;
  private current?: Promise<void>;
  private failures = 0;
  private lastBeat = 0;
  constructor(
    private readonly send: Publish,
    private readonly mode: string,
    private readonly cache = () => "off",
  ) {}
  start() {
    this.schedule(0);
  }
  private schedule(delay: number) {
    if (!this.closing)
      this.scheduled = setTimeout(() => {
        this.current = this.tick();
      }, delay);
  }
  private async tick() {
    let delay = 500;
    try {
      for (let n = 0; n < 32 && !this.closing; n++) {
        if (!(await publishOne(this.send))) break;
        if (n === 31) delay = 10;
      }
      this.failures = 0;
    } catch {
      this.failures = Math.min(5, this.failures + 1);
      delay = 1000 * 2 ** this.failures;
      console.warn(
        JSON.stringify({ service: "event-relay", status: "backoff", delay }),
      );
    }
    if (Date.now() - this.lastBeat > 4000 || this.failures) {
      try {
        await pool.query(
          `INSERT INTO relay_health(name,mode,cache,state) VALUES('activity',$1,$2,$3)
ON CONFLICT(name) DO UPDATE SET updated=clock_timestamp(),state=excluded.state,mode=excluded.mode,cache=excluded.cache`,
          [this.mode, this.cache(), this.failures ? "backoff" : "running"],
        );
        this.lastBeat = Date.now();
      } catch {
        delay = Math.max(2000, delay);
      }
    }
    this.schedule(delay);
  }
  async stop() {
    this.closing = true;
    clearTimeout(this.scheduled);
    await this.current;
  }
}
export class EmbeddedRelay {
  private relay = new Relay(async (key, body) => {
    await project(key, body);
  }, "postgres");
  onModuleInit() {
    if (!process.env.DATABASE_URL) return;
    if (
      !["embedded", "external"].includes(process.env.STREAM_MODE ?? "embedded")
    )
      throw Error("Invalid stream mode");
    if (process.env.STREAM_MODE !== "external") this.relay.start();
  }
  async onModuleDestroy() {
    await this.relay.stop();
  }
}
export async function streamReport(db: import("pg").PoolClient) {
  const result = await db.query(`SELECT
(SELECT count(*) FROM event_outbox WHERE published IS NULL AND NOT parked) pending,
(SELECT count(*) FROM event_outbox WHERE parked) parked,
(SELECT count(*) FROM stream_reject) rejected,
(SELECT count(*) FROM processed_event) applied,
(SELECT count(*) FROM event_outbox o LEFT JOIN processed_event i USING(id) WHERE o.published IS NOT NULL AND i.id IS NULL) inflight,
(SELECT coalesce(floor(extract(epoch FROM now()-min(created))),0) FROM event_outbox WHERE published IS NULL) lag,
(SELECT mode FROM relay_health WHERE name='activity') mode,
(SELECT CASE WHEN updated<now()-interval '45 seconds' THEN 'offline' ELSE state END FROM relay_health WHERE name='activity') state,
(SELECT cache FROM relay_health WHERE name='activity') cache`);
  return result.rows[0];
}
