import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pool } from "./identity.js";

let requests = 0,
  errors = 0,
  active = 0,
  elapsed = 0,
  slow = 0;
export function telemetry(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
) {
  const id = randomUUID(),
    start = performance.now();
  res.setHeader("X-Request-ID", id);
  if (req.url === "/internal/metrics") {
    res.setHeader("Content-Type", "text/plain; version=0.0.4");
    res.end(
      Object.entries({
        requests_total: requests,
        errors_total: errors,
        active,
        request_seconds_total: elapsed,
        over_500ms_total: slow,
        rss_bytes: process.memoryUsage().rss,
        pool_waiting: pool.waitingCount,
      })
        .map(([k, v]) => "stratovex_" + k + " " + v + "\n")
        .join(""),
    );
    return;
  }
  active++;
  res.once("close", () => {
    active--;
    requests++;
    const ms = Math.round(performance.now() - start);
    elapsed += ms / 1000;
    if (ms > 500) slow++;
    if (res.statusCode >= 500 || !res.writableFinished) errors++;
    if (ms > 500 || res.statusCode >= 500 || !res.writableFinished)
      console.warn(
        JSON.stringify({
          id,
          ms,
          status: res.statusCode,
          finished: res.writableFinished,
        }),
      );
  });
  next();
}
