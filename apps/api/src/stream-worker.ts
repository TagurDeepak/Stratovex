import {
  Consumer,
  Producer,
  stringDeserializers,
  stringSerializers,
} from "@platformatic/kafka";
import { createClient } from "redis";
import { setTimeout as wait } from "node:timers/promises";
import { pool } from "./identity.js";
import { project, Relay } from "./stream.js";

if (
  !process.env.DATABASE_URL ||
  process.env.STREAM_MODE !== "external" ||
  !process.env.KAFKA_BROKERS
)
  throw Error("Configure DATABASE_URL, STREAM_MODE=external and KAFKA_BROKERS");
const topic = process.env.KAFKA_TOPIC || "stratovex.events.v1";
const options = {
  bootstrapBrokers: process.env.KAFKA_BROKERS.split(","),
  clientId: "stratovex-activity",
  timeout: 4000,
  requestTimeout: 4000,
  retries: 1,
  autocreateTopics: true,
};
const producer = new Producer({
  ...options,
  serializers: stringSerializers,
  acks: -1,
  orderedSends: true,
  sendTimeout: 5000,
});
const cache = process.env.REDIS_URL
  ? createClient({
      url: process.env.REDIS_URL,
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 1500,
        reconnectStrategy: (n) => Math.min(1000 * (n + 1), 10000),
      },
    })
  : null;
cache?.on("error", () => {});
void cache?.connect().catch(() => {});
let closing = false,
  connected = false;
const relay = new Relay(
  async (key, value) => {
    await producer.send({ messages: [{ topic, key, value }] });
  },
  "kafka",
  () => (cache ? (cache.isReady ? "online" : "degraded") : "off"),
);
let disconnect: () => Promise<void> = async () => {};
async function consume() {
  while (!closing) {
    const consumer = new Consumer({
      ...options,
      groupId: topic + "-activity-v1",
      deserializers: stringDeserializers,
    });
    disconnect = async () => {
      await consumer.close(true).catch(() => {});
    };
    try {
      const stream = await consumer.consume({
        topics: [topic],
        mode: "committed",
        fallbackMode: "earliest",
        autocommit: false,
        highWaterMark: 16,
        maxBytes: 1048576,
        maxWaitTime: 500,
        sessionTimeout: 10000,
        heartbeatInterval: 1500,
      });
      connected = true;
      for await (const message of stream) {
        if (closing) break;
        const result = await project(message.key, message.value);
        await message.commit();
        if (cache?.isReady && result === "applied")
          void cache
            .set(topic + ":applied", String(Date.now()), { EX: 60 })
            .catch(() => {});
      }
    } catch {
      if (!closing)
        console.warn(
          JSON.stringify({ service: "activity", status: "reconnecting" }),
        );
    } finally {
      connected = false;
      await disconnect();
    }
    if (!closing) await wait(2000);
  }
}
async function stop() {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(1), 15000).unref();
  await relay.stop();
  await disconnect();
  await producer.close(true).catch(() => {});
  if (cache?.isOpen) cache.destroy();
  await pool.end();
}
process.once("SIGTERM", () => void stop());
process.once("SIGINT", () => void stop());
process.on("message", (value) => {
  if (value === "stop") void stop().then(() => process.disconnect?.());
  if (value === "status") process.send?.({ connected });
});
relay.start();
void consume();
