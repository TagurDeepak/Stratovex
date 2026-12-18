// Fixed loopback target. One outstanding small DB read per client at most.
import { WebSocket } from "ws";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { performance } from "node:perf_hooks";
const host = "127.0.0.1:" + (process.env.PORT === "4100" ? 4100 : 4000);
const base = "http://" + host;
const origin = host.endsWith("4100")
  ? "http://127.0.0.1:3100"
  : "http://127.0.0.1:3000";
const sockets = [],
  latency = [];
let failures = 0,
  frames = 0,
  peak = 0,
  drops = 0,
  finished = false;
async function open() {
  const socket = new WebSocket("ws://" + host + "/v1/markets/stream", {
    origin,
    handshakeTimeout: 8000,
  });
  sockets.push(socket);
  socket.on("error", () => {});
  socket.on("close", () => {
    if (!finished) drops++;
  });
  socket.on("message", () => frames++);
  await once(socket, "message", {
    signal: globalThis.AbortSignal.timeout(12000),
  });
}
try {
  for (let i = 0; i < 10; i++)
    await Promise.all(Array.from({ length: 25 }, open));
  const start = performance.now(),
    cpu = process.cpuUsage();
  const sample = async () => {
    const metrics = await (await fetch(base + "/internal/metrics")).text();
    peak = Math.max(peak, Number(metrics.match(/rss_bytes (\d+)/)[1]));
  };
  await Promise.all(
    Array.from({ length: 100 }, async (_, i) => {
      await wait(i * 5);
      while (performance.now() - start < 60000) {
        const at = performance.now();
        try {
          const r = await fetch(base + "/v1/health/ready", {
            signal: globalThis.AbortSignal.timeout(3000),
          });
          if (!r.ok || (await r.json()).status !== "ready") throw Error();
          latency.push(performance.now() - at);
        } catch {
          failures++;
        }
        if (!i) await sample();
        await wait(Math.max(0, 500 - performance.now() + at));
      }
    }),
  );
  latency.sort((a, b) => a - b);
  const percentile = (p) => latency[Math.ceil(latency.length * p) - 1];
  console.log(
    JSON.stringify({
      seconds: (performance.now() - start) / 1000,
      success: latency.length,
      failures,
      frames,
      drops,
      p95: percentile(0.95),
      p99: percentile(0.99),
      peakApiMiB: peak / 1048576,
      driverCpuMicroseconds: process.cpuUsage(cpu),
    }),
  );
  if (failures || drops || !latency.length || percentile(0.95) >= 500)
    process.exitCode = 1;
} finally {
  finished = true;
  for (const socket of sockets) socket.terminate();
}
