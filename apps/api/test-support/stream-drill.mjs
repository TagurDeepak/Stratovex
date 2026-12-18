import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { Producer, stringSerializers } from "@platformatic/kafka";
import { pool } from "../dist/identity.js";
import { envelope } from "../dist/stream.js";

if (
  !process.env.TEST_DATABASE_URL ||
  process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL ||
  !process.env.KAFKA_TOPIC?.startsWith("drill-")
)
  throw Error("Use a disposable migrated database and a unique drill- topic");
const id = randomUUID(),
  key = "test:" + id;
let child;
const query = async (sql, values = []) =>
  (await pool.query(sql, values)).rows[0];
async function until(check, label, seconds = 55) {
  const start = Date.now();
  while (Date.now() - start < seconds * 1000) {
    if (await check()) {
      console.log(label, Date.now() - start, "ms");
      return;
    }
    await wait(300);
  }
  throw Error("Timeout: " + label);
}
async function emit() {
  return (
    await query(
      "SELECT emit_event(NULL,$1,'MarketDataReceived',$2,'drill') id",
      [key, id],
    )
  ).id;
}
const count = async () =>
  Number(
    (
      await query(
        "SELECT total FROM activity_count WHERE channel='public' AND kind='MarketDataReceived'",
      )
    )?.total ?? 0,
  );
function launch() {
  child = fork("dist/stream-worker.js", [], {
    windowsHide: true,
    env: { ...process.env, STREAM_MODE: "external" },
  });
  child.on("exit", (code) => console.log("Worker exit", code));
}
async function stop(abrupt = false) {
  if (child?.exitCode !== null || child.signalCode) return;
  const ended = once(child, "exit");
  if (abrupt) child.kill("SIGKILL");
  else child.send("stop");
  await ended;
}
async function fault(type) {
  if (!process.send) return;
  process.send(type);
  const [reply] = await once(process, "message", {
    signal: globalThis.AbortSignal.timeout(45000),
  });
  assert.equal(reply, "ready");
}
const producer = new Producer({
  clientId: "stratovex-drill",
  bootstrapBrokers: process.env.KAFKA_BROKERS.split(","),
  serializers: stringSerializers,
  acks: -1,
});
try {
  const baseline = await count();
  const first = await emit();
  launch();
  await until(async () => (await count()) === baseline + 1, "First delivery");
  const row = await query("SELECT * FROM event_outbox WHERE id=$1", [first]);
  const value = JSON.stringify(envelope(row));
  await producer.send({
    messages: [value, value, "malformed"].map((value) => ({
      key,
      value,
      topic: process.env.KAFKA_TOPIC,
    })),
  });
  await until(
    async () => !!(await query("SELECT 1 FROM stream_reject")),
    "Duplicate deliveries and poison record",
  );
  assert.equal(await count(), baseline + 1);
  await stop(true);
  for (let n = 0; n < 10; n++) await emit();
  assert.equal(await count(), baseline + 1);
  launch();
  await until(
    async () => (await count()) === baseline + 11,
    "Worker restart and ten-event catch-up",
  );
  if (process.send) {
    await fault("redisDown");
    await emit();
    await until(
      async () => (await count()) === baseline + 12,
      "Delivery with Redis down",
    );
    await until(
      async () =>
        !!(await query("SELECT 1 FROM relay_health WHERE cache='degraded'")),
      "Redis outage visible",
    );
    await fault("redisUp");
    await until(
      async () =>
        !!(await query("SELECT 1 FROM relay_health WHERE cache='online'")),
      "Redis reconnected",
    );
    await fault("postgresRestart");
    await emit();
    await until(
      async () => (await count()) === baseline + 13,
      "PostgreSQL restart and recovery",
    );
  }
  await stop();
  console.log("Kafka reliability drills passed");
} finally {
  await stop(true);
  await producer.close(true).catch(() => {});
  await pool.end();
  process.disconnect?.();
}
