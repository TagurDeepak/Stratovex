import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import WebSocket from "ws";
import { normalize, synthetic, Markets } from "../dist/markets.js";
import { createApplication } from "../dist/application.js";
import { aggregate, study } from "../../web/app/indicators.ts";

test("closed bars are ordered, deduplicated and validated", () => {
  const row = (t) => [t, "2", "4", "1", "3", "2", "10", 4];
  const result = normalize([row(180), row(60), row(60), row(240)], 300000);
  assert.deepEqual(
    result.map((b) => b.time),
    [60000, 180000],
  );
  assert.throws(() =>
    normalize([[60, "2", "1", "1", "3", "2", "10", 4], row(120)], 300000),
  );
  assert.throws(() => normalize([row(360), row(420)], 300000));
});

test("only complete intervals aggregate, gaps reset rolling calculations", () => {
  const bars = Array.from({ length: 30 }, (_, i) => ({
    ...synthetic("SOL", i),
    close: i + 1,
    volume: 2,
  }));
  assert.equal(aggregate(bars, 5)[0].volume, 10);
  const missing = bars.filter((_, i) => i !== 21);
  assert.equal(aggregate(missing, 5).length, 5);
  const rows = study(missing, 1);
  assert.equal(rows[19].sma, 10.5);
  assert.equal(rows[20].ema, 11.5);
  assert.equal(rows[19].rsi, 100);
  assert.equal(rows.at(-1).sma, undefined);
  assert.equal(rows.at(-1).rsi, undefined);
});

test("replay stays bounded and reconnect starts with an authoritative snapshot", async (t) => {
  process.env.MARKET_SOURCE = "demo";
  process.env.MARKET_SYMBOLS = "SOL,BTC";
  const app = await createApplication();
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const base = await app.getUrl();
  const markets = app.get(Markets);
  const response = await fetch(base + "/v1/markets/candles?symbol=SOL");
  const initial = await response.json();
  assert.deepEqual(initial.bars[0], synthetic("SOL", 0));
  assert.equal(
    (await fetch(base + "/v1/markets/candles?symbol=XYZ")).status,
    400,
  );
  async function connect() {
    const socket = new WebSocket(
      base.replace("http", "ws") + "/v1/markets/stream?symbol=SOL",
      { origin: "http://127.0.0.1:3000" },
    );
    const [message] = await once(socket, "message", {
      signal: globalThis.AbortSignal.timeout(5000),
    });
    socket.close();
    return JSON.parse(message.toString());
  }
  const first = await connect();
  await markets.poll();
  await markets.poll();
  const again = await connect();
  assert.ok(again.full && again.sequence >= first.sequence + 2);
  assert.equal(again.bars.length, 720);
  assert.deepEqual(again.bars.at(-1), synthetic("SOL", 719 + again.sequence));
});

test("provider errors preserve the last observation and flag it stale", async (t) => {
  process.env.MARKET_SOURCE = "kraken";
  process.env.MARKET_SYMBOLS = "SOL";
  t.after(() => {
    delete process.env.MARKET_SOURCE;
    delete process.env.MARKET_SYMBOLS;
  });
  const markets = new Markets();
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const minute = Math.floor(now / 60000) * 60;
  const row = (time) => [time, "2", "4", "1", "3", "2", "10", 4];
  const http = t.mock.method(globalThis, "fetch", async () =>
    globalThis.Response.json({
      error: [],
      result: { SOLUSD: [row(minute - 60), row(minute)] },
    }),
  );
  await markets.poll();
  const initial = markets.snapshot().quotes[0];
  assert.equal(initial.state, "fresh");
  Date.now.mock.mockImplementation(() => now + 16000);
  http.mock.mockImplementation(
    async () => new globalThis.Response(null, { status: 429 }),
  );
  await markets.poll();
  const stale = markets.snapshot().quotes[0];
  assert.equal(stale.state, "stale");
  assert.equal(stale.ingested, initial.ingested);
  assert.deepEqual(stale.last, initial.last);
  await markets.poll();
  assert.equal(http.mock.callCount(), 2);
});
