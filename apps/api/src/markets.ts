import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Injectable,
  Query,
} from "@nestjs/common";
import { WebSocketServer } from "ws";
import type { Server } from "node:http";
import { pool } from "./identity.js";
import { randomUUID } from "node:crypto";

const universe = {
  SOL: [148.32, "SOLUSD"],
  BTC: [67842, "XXBTZUSD"],
  ETH: [3526, "XETHZUSD"],
  JUP: [0.842, "JUPUSD"],
  RAY: [1.92, "RAYUSD"],
  LINK: [14.62, "LINKUSD"],
} as const;
type SymbolName = keyof typeof universe;
export type Bar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
const minute = 60000;
const limit = 720;
export function synthetic(symbol: SymbolName, index: number): Bar {
  const base = universe[symbol][0];
  const phase = Math.log(base) * 8;
  function price(i: number) {
    return Number(
      (
        base *
        (1 +
          0.015 * Math.sin(i / 21 + phase) +
          0.007 * Math.cos(i / 6 + phase) +
          0.004 * Math.sin(i * 83.17 + phase) +
          0.02 * Math.sin(i / 83))
      ).toPrecision(8),
    );
  }
  const open = price(index - 1),
    close = price(index);
  return {
    time: Date.UTC(2026, 11, 17) + minute * index,
    open,
    close,
    high: Math.max(open, close) + base * 0.0015,
    low: Math.min(open, close) - base * 0.0015,
    volume:
      Math.round(
        ((20000 + 18000 * Math.sin(index * 17 + phase)) / base) * 100,
      ) / 100,
  };
}

export function normalize(rows: unknown, now: number) {
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > 800)
    throw Error("Invalid provider response");
  const unique = new Map<number, Bar>();
  // The last Kraken bar is still forming.
  for (const row of rows.slice(0, -1)) {
    if (
      !Array.isArray(row) ||
      row.length !== 8 ||
      typeof row[0] !== "number" ||
      ![1, 2, 3, 4, 6].every(
        (i) => typeof row[i] === "string" && /^\d+(\.\d+)?$/.test(row[i]),
      )
    )
      throw Error("Invalid row");
    const [seconds, open, high, low, close, , volume] = row.map(Number);
    const time = seconds * 1000;
    if (
      ![time, open, high, low, close, volume].every(Number.isFinite) ||
      time <= 0 ||
      time % minute ||
      time + minute > now ||
      low <= 0 ||
      high < Math.max(open, close) ||
      low > Math.min(open, close) ||
      volume < 0
    )
      throw Error("Invalid candle");
    unique.set(time, { time, open, high, low, close, volume });
  }
  return [...unique.values()].sort((a, b) => a.time - b.time).slice(-limit);
}

export async function kraken(symbol: SymbolName) {
  const pair = universe[symbol][1];
  const response = await fetch(
    "https://api.kraken.com/0/public/OHLC?interval=1&pair=" + pair,
    { signal: AbortSignal.timeout(6000), redirect: "error" },
  );
  if (!response.ok) throw Error("Provider unavailable");
  const payload = await response.json();
  if (payload.error?.length !== 0) throw Error("Provider error");
  return normalize(payload.result?.[pair], Date.now());
}

type Series = {
  symbol: SymbolName;
  bars: Bar[];
  ingested: number;
  failed: boolean;
  retry: number;
  due: number;
};
@Injectable()
export class Markets {
  private readonly symbols = [
    ...new Set(
      (process.env.MARKET_SYMBOLS || Object.keys(universe).join(","))
        .split(",")
        .map((s) => s.trim().toUpperCase()),
    ),
  ] as SymbolName[];
  private readonly live = process.env.MARKET_SOURCE === "kraken";
  private readonly series: Series[] = [];
  private sequence = 0;
  private timer?: NodeJS.Timeout;
  private sockets?: WebSocketServer;
  private busy = false;
  constructor() {
    if (
      !["demo", "kraken"].includes(process.env.MARKET_SOURCE ?? "demo") ||
      this.symbols.some((s) => !Object.hasOwn(universe, s))
    )
      throw Error("Invalid market configuration");
    for (const symbol of this.symbols)
      this.series.push({
        symbol,
        bars: this.live
          ? []
          : Array.from({ length: limit }, (_, i) => synthetic(symbol, i)),
        ingested: this.live ? 0 : Date.now(),
        failed: false,
        retry: 0,
        due: 0,
      });
  }
  async poll() {
    if (this.busy) return;
    this.busy = true;
    const received: string[] = [];
    try {
      if (!this.live) {
        for (const item of this.series) {
          item.bars.shift();
          item.bars.push(synthetic(item.symbol, limit + this.sequence));
          item.ingested = Date.now();
          received.push(item.symbol);
        }
      } else {
        const item = this.series
          .filter((series) => series.due <= Date.now())
          .sort((a, b) => a.due - b.due)[0];
        if (item) {
          try {
            const bars = await kraken(item.symbol);
            if (bars.at(-1)!.time < (item.bars.at(-1)?.time ?? 0))
              throw Error("Regressed feed");
            item.bars = bars;
            item.failed = false;
            item.retry = 0;
            item.ingested = Date.now();
            received.push(item.symbol);
          } catch {
            item.failed = true;
            item.retry = Math.min(4, item.retry + 1);
          }
          item.due = Date.now() + 15000 * 2 ** item.retry;
        }
      }
      this.sequence++;
      if (
        process.env.DATABASE_URL &&
        received.length &&
        (this.live || process.env.DEMO_MARKET_EVENTS !== "off")
      ) {
        await pool
          .query(
            "SELECT emit_event(NULL,'market:'||symbol,'MarketDataReceived',$1,symbol) FROM unnest($2::text[]) symbol ORDER BY symbol",
            [randomUUID(), received],
          )
          .catch(() =>
            console.warn("Market observation persistence unavailable"),
          );
      }
    } finally {
      this.busy = false;
    }
  }
  snapshot(symbol?: string) {
    const selected = symbol
      ? this.series.find((s) => s.symbol === symbol)
      : this.series[0];
    if (!selected) throw new BadRequestException("Unknown symbol");
    const quotes = this.series.map(({ symbol, bars, failed, ingested }) => {
      const last = bars.at(-1);
      const gap = bars.some(
        (bar, i) => i > 0 && bar.time - bars[i - 1].time !== minute,
      );
      const stale =
        failed ||
        Date.now() - ingested > 60000 ||
        (this.live && last && Date.now() - last.time > 180000);
      return {
        symbol,
        ingested,
        gap,
        state: !last ? "unavailable" : stale ? "stale" : "fresh",
        last,
        change:
          last && bars.at(-61)?.time === last.time - 60 * minute
            ? 100 * (last.close / bars.at(-61)!.close - 1)
            : null,
        trend: bars.slice(-32).map((b) => b.close),
      };
    });
    return {
      source: this.live ? "Kraken" : "Synthetic replay",
      sequence: this.sequence,
      symbol: selected.symbol,
      quotes,
      bars: selected.bars,
    };
  }
  attach(server: Server) {
    const sockets = (this.sockets = new WebSocketServer({
      noServer: true,
      path: "/v1/markets/stream",
      maxPayload: 1024,
      verifyClient: ({ origin }: { origin: string }) =>
        origin === (process.env.WEB_ORIGIN ?? "http://127.0.0.1:3000") &&
        sockets.clients.size < 250,
    }));
    server.on("upgrade", (req, socket, head) => {
      if (req.url?.split("?")[0] === "/v1/markets/stream")
        sockets.handleUpgrade(req, socket, head, (ws) =>
          sockets.emit("connection", ws, req),
        );
      else if (req.url?.split("?")[0] !== "/v1/research/stream")
        socket.destroy();
    });
    sockets.on("connection", (socket, request) => {
      const symbol =
        new URL("http://localhost" + request.url).searchParams.get("symbol") ||
        undefined;
      if (symbol && !this.series.some((s) => s.symbol === symbol)) {
        socket.close(1008);
        return;
      }
      let pingAt = 0;
      socket.on("pong", () => {
        pingAt = 0;
      });
      socket.on("error", () => socket.terminate());
      socket.on("message", () => socket.close(1008));
      let previous = -1;
      let previousBars: Bar[] | undefined;
      const send = () => {
        if (socket.readyState !== 1) return;
        if (
          socket.bufferedAmount > 256000 ||
          (pingAt && Date.now() - pingAt > 10000)
        ) {
          socket.terminate();
          return;
        }
        if (this.sequence === previous) return;
        const frame = this.snapshot(symbol);
        // A successful provider refresh replaces the window, including corrections.
        const full =
          previous < 0 ||
          frame.sequence % 30 === 0 ||
          (this.live && previousBars !== frame.bars);
        socket.send(
          JSON.stringify({
            ...frame,
            full,
            bars: full ? frame.bars : this.live ? [] : frame.bars.slice(-1),
          }),
        );
        previous = frame.sequence;
        previousBars = frame.bars;
        if (previous % 5 === 0) {
          pingAt = Date.now();
          socket.ping();
        }
      };
      send();
      const tick = setInterval(send, 1000);
      socket.on("close", () => clearInterval(tick));
    });
    this.timer = setInterval(() => void this.poll(), 3000);
    if (this.live) void this.poll();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
    this.sockets?.clients.forEach((client) => client.terminate());
    this.sockets?.close();
  }
}
@Controller("markets")
export class MarketController {
  constructor(private readonly markets: Markets) {}
  @Get("candles")
  @Header("Cache-Control", "no-store")
  candles(@Query("symbol") symbol?: string) {
    return this.markets.snapshot(symbol);
  }
}
