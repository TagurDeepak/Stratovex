import { useEffect, useState } from "react";
import { Star, Search } from "lucide-react";
import { aggregate, study, type Bar } from "./indicators";

type Quote = {
  symbol: string;
  state: string;
  gap: boolean;
  last?: Bar;
  change: number | null;
  trend: number[];
  ingested: number;
};
type Frame = {
  sequence: number;
  source: string;
  symbol: string;
  bars: Bar[];
  quotes: Quote[];
  full: boolean;
};
const price = (value?: number) =>
  value === undefined
    ? "—"
    : value.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: value < 10 ? 5 : 2,
      });
const stamp = (time: number) =>
  new Date(time).toISOString().slice(0, 19).replace("T", " ");
const names: Record<string, string> = {
  SOL: "Solana",
  BTC: "Bitcoin",
  ETH: "Ethereum",
  RAY: "Raydium",
  JUP: "Jupiter",
  LINK: "Chainlink",
};

export function useMarkets() {
  const [symbol, select] = useState("");
  const [frame, setFrame] = useState<Frame>();
  const [connection, status] = useState("Connecting");
  const [watch, setWatch] = useState(Object.keys(names));
  const [alerts, setAlerts] = useState<
    {
      symbol: string;
      source: string;
      price: number;
      above: boolean;
      hit: boolean;
    }[]
  >([]);
  useEffect(() => {
    let stopped = false,
      attempt = 0;
    let retry: number, watchdog: number;
    let socket: WebSocket;
    const controller = new AbortController();
    const query = symbol ? "?symbol=" + symbol : "";
    function connect() {
      let previous: Frame | undefined;
      const endpoint =
        process.env.NEXT_PUBLIC_MARKET_SOCKET ||
        (location.protocol === "https:"
          ? "wss://" + location.host + "/v1/markets/stream"
          : "ws://127.0.0.1:4000/v1/markets/stream");
      socket = new WebSocket(endpoint + query);
      function heartbeat() {
        clearTimeout(watchdog);
        watchdog = window.setTimeout(() => {
          status("Stale");
          socket.close();
        }, 15000);
      }
      heartbeat();
      socket.onmessage = (event) => {
        if (stopped) return;
        const next: Frame = JSON.parse(event.data);
        if (!next.full) {
          if (
            !previous ||
            next.sequence !== previous.sequence + 1 ||
            (next.bars.length && next.bars[0].time !== previous.bars.at(-1)!.time + 60000)
          ) {
            socket.close();
            return;
          }
          next.bars = next.bars.length
            ? [...previous.bars.slice(1), next.bars[0]]
            : previous.bars;
        }
        previous = next;
        attempt = 0;
        heartbeat();
        setFrame(next);
        status("Connected");
        setAlerts((items) =>
          items.map((alert) => {
            const quote = next.quotes.find((q) => q.symbol === alert.symbol);
            if (
              alert.hit ||
              next.source !== alert.source ||
              quote?.state !== "fresh" ||
              !quote.last
            )
              return alert;
            return (
              alert.above
                ? quote.last.close >= alert.price
                : quote.last.close <= alert.price
            )
              ? { ...alert, hit: true }
              : alert;
          }),
        );
      };
      socket.onclose = () => {
        clearTimeout(watchdog);
        if (stopped) return;
        status("Reconnecting");
        retry = window.setTimeout(
          connect,
          Math.min(15000, 1000 * 2 ** attempt++),
        );
      };
    }
    void fetch("/api/markets/candles" + query, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (response.ok) {
          const snapshot = await response.json();
          if (!stopped) setFrame((current) => current ?? snapshot);
        }
      })
      .catch(() => {
        if (!stopped && socket.readyState !== WebSocket.OPEN)
          status("Unavailable");
      });
    connect();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(retry);
      clearTimeout(watchdog);
      socket.close();
    };
  }, [symbol]);
  return {
    frame,
    connection,
    watch,
    setWatch,
    alerts,
    setAlerts,
    choose: (value: string) => {
      if (value !== frame?.symbol && value !== symbol) {
        select(value);
        status("Connecting");
        setFrame(undefined);
      }
    },
  };
}
type Feed = ReturnType<typeof useMarkets>;

export function Watchlist({
  feed,
  compact = false,
}: {
  feed: Feed;
  compact?: boolean;
}) {
  const [query, search] = useState("");
  const [only, filter] = useState(false);
  const { frame, watch, setWatch } = feed;
  const rows = frame?.quotes.filter(
    (q) =>
      ((!compact && !only) || watch.includes(q.symbol)) &&
      (q.symbol + " " + names[q.symbol])
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <article className="quotes">
      <div className="line">
        <h2>{compact ? "Watchlist" : "Spot markets"}</h2>
        {compact ? (
          <a href="#Markets">Markets →</a>
        ) : (
          <button aria-pressed={only} onClick={() => filter(!only)}>
            ★ Watchlist
          </button>
        )}
      </div>
      {!compact && (
        <label className="filter">
          <Search />
          <input
            type="search"
            aria-label="Search assets"
            placeholder="Search assets"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      <p>
        {frame?.source} ·{" "}
        {feed.connection === "Connected"
          ? "Streaming"
          : feed.connection + " · Stale"}
      </p>
      <div className="labels">
        <span>Asset</span>
        <span>USD · 1h change</span>
      </div>
      {!rows?.length && (
        <p>{rows ? "No matching assets" : "Waiting for market data…"}</p>
      )}
      {rows?.map((q) => {
        const picked = watch.includes(q.symbol);
        const min = Math.min(...q.trend),
          range = Math.max(...q.trend) - min;
        return (
          <div className="asset" key={q.symbol}>
            {!compact && (
              <button
                aria-label={"Watch " + q.symbol}
                aria-pressed={picked}
                onClick={() =>
                  setWatch(
                    picked
                      ? watch.filter((s) => s !== q.symbol)
                      : [...watch, q.symbol],
                  )
                }
              >
                <Star size={16} fill={picked ? "currentColor" : "none"} />
              </button>
            )}
            <a
              href="#Markets"
              onClick={() => feed.choose(q.symbol)}
              aria-current={
                !compact && q.symbol === frame?.symbol ? "true" : undefined
              }
            >
              <div>
                {q.symbol}
                <sub>{names[q.symbol]}</sub>
              </div>
              <svg className="spark" aria-hidden viewBox="0 0 96 34">
                {!q.gap && (
                  <polyline
                    points={q.trend
                      .map((v, i) =>
                        [i * 3, 31 - (28 * (v - min)) / (range || 1)].join(","),
                      )
                      .join(" ")}
                    stroke={
                      (q.change ?? 0) >= 0 ? "var(--green)" : "var(--red)"
                    }
                    fill="none"
                    strokeWidth="2"
                  />
                )}
              </svg>
              <div className="price">
                {price(q.last?.close)}
                <sub className={(q.change ?? 0) >= 0 ? "up" : "down"}>
                  {q.state !== "fresh"
                    ? q.state
                    : q.change === null
                      ? "—"
                      : (q.change >= 0 ? "+" : "") + q.change.toFixed(2) + "%"}
                </sub>
              </div>
            </a>
          </div>
        );
      })}
    </article>
  );
}

export function MarketPage({ feed }: { feed: Feed }) {
  const [interval, period] = useState(5);
  const [indicator, overlay] = useState<"sma" | "ema">("sma");
  const [hover, inspect] = useState<number>();
  const { frame, connection, alerts, setAlerts } = feed;
  const quote = frame?.quotes.find((q) => q.symbol === frame.symbol);
  const rows = study(aggregate(frame?.bars ?? [], interval), interval).slice(
    -60,
  );
  const current = rows.find((b) => b.time === hover) ?? rows.at(-1);
  const low = Math.min(
    ...rows.map((b) => Math.min(b.low, b[indicator] ?? b.low)),
  );
  const high = Math.max(
    ...rows.map((b) => Math.max(b.high, b[indicator] ?? b.high)),
  );
  const y = (v: number) => 12 + ((high - v) * 240) / (high - low || 1);
  const max = Math.max(...rows.map((b) => b.volume));
  const fresh = quote?.state === "fresh" && connection === "Connected";
  return (
    <div className="grid market">
      <article>
        <div className="line">
          <h2>{frame?.symbol ?? "Market"} / USD</h2>
          <span role="status" className={fresh ? "up" : "down"}>
            {connection !== "Connected" ? connection : quote?.state}
          </span>
        </div>
        <div className="balance">{price(quote?.last?.close)}</div>
        <p>
          {frame?.source} · Latest 1m close{" "}
          {quote?.last && stamp(quote.last.time + 60000) + " UTC"}
        </p>
        {quote?.gap && (
          <p role="alert">
            Gaps in source history · Incomplete intervals omitted
          </p>
        )}
        <div className="ranges">
          {[1, 5, 15].map((m) => (
            <button
              key={m}
              aria-pressed={m === interval}
              onClick={() => period(m)}
            >
              {m}m
            </button>
          ))}
          <button onClick={() => overlay(indicator === "sma" ? "ema" : "sma")}>
            {indicator.toUpperCase()} 20 ⇄
          </button>
        </div>
        {current ? (
          <>
            <p>
              {stamp(current.time)} UTC · O {price(current.open)} · H{" "}
              {price(current.high)} · L {price(current.low)} · C{" "}
              {price(current.close)}
            </p>
            <svg
              className="candles"
              role="img"
              aria-label="USD candles and base volume"
              viewBox="0 0 680 330"
              onPointerLeave={() => inspect(undefined)}
            >
              {[0, 0.25, 0.5, 0.75, 1].map((r) => (
                <g key={r}>
                  <path
                    d={"M0 " + (12 + r * 240) + "h596"}
                    stroke="var(--border)"
                  />
                  <text
                    x="603"
                    y={16 + r * 240}
                    fill="var(--muted)"
                    fontSize="13"
                  >
                    {price(high - r * (high - low))}
                  </text>
                </g>
              ))}
              {rows.map((bar, i) => {
                const x = 5 + i * 10,
                  color = bar.close >= bar.open ? "var(--green)" : "var(--red)";
                const prev = rows[i - 1]?.[indicator],
                  value = bar[indicator];
                return (
                  <g key={bar.time} fill={color}>
                    <path
                      d={"M" + x + " " + y(bar.high) + "V" + y(bar.low)}
                      stroke={color}
                    />
                    <rect
                      x={x - 3}
                      y={y(Math.max(bar.open, bar.close))}
                      width="6"
                      height={Math.max(1, Math.abs(y(bar.open) - y(bar.close)))}
                    />
                    <rect
                      x={x - 3}
                      y={320 - (45 * bar.volume) / (max || 1)}
                      height={(45 * bar.volume) / (max || 1)}
                      width="6"
                      opacity=".52"
                    />
                    {prev !== undefined && value !== undefined && (
                      <line
                        x1={x - 10}
                        x2={x}
                        y1={y(prev)}
                        y2={y(value)}
                        stroke="#a68aff"
                        strokeWidth="2"
                      />
                    )}
                    <rect
                      width="10"
                      x={x - 5}
                      height="330"
                      opacity={hover === bar.time ? 0.2 : 0}
                      onPointerEnter={() => inspect(bar.time)}
                    />
                  </g>
                );
              })}
            </svg>
            <div className="axis">
              <span>{stamp(rows[0].time).slice(11, 16)}</span>
              <span>UTC</span>
              <span>{stamp(rows.at(-1)!.time).slice(11, 16)}</span>
            </div>
            <p>
              Volume {price(current.volume)} {frame?.symbol} ·{" "}
              {indicator.toUpperCase()} 20 {price(current[indicator])} · RSI 14{" "}
              {price(current.rsi)}
            </p>
            <details>
              <summary>OHLCV table · UTC</summary>
              <div className="scroll" tabIndex={0}>
                <table>
                  <thead>
                    <tr>
                      {[
                        "Open time",
                        "Open",
                        "High",
                        "Low",
                        "Close",
                        "Volume",
                        "SMA",
                        "EMA",
                        "RSI",
                      ].map((v) => (
                        <th key={v}>{v}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((b) => (
                      <tr key={b.time}>
                        <td>{stamp(b.time)}</td>
                        {[
                          b.open,
                          b.high,
                          b.low,
                          b.close,
                          b.volume,
                          b.sma,
                          b.ema,
                          b.rsi,
                        ].map((v, i) => (
                          <td key={i}>{price(v)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        ) : (
          <p>No complete candles available.</p>
        )}
        <p>Ingested {quote?.ingested ? stamp(quote.ingested) + " UTC" : "—"}</p>
        <form
          className="alertForm"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const target = Number(data.get("price"));
            if (
              frame &&
              fresh &&
              Number.isFinite(target) &&
              target > 0 &&
              alerts.length < 10
            ) {
              setAlerts([
                ...alerts,
                {
                  price: target,
                  above: data.get("direction") === "Above",
                  symbol: frame.symbol,
                  source: frame.source,
                  hit: false,
                },
              ]);
              e.currentTarget.reset();
            }
          }}
        >
          <select aria-label="Direction" name="direction">
            <option>Above</option>
            <option>Below</option>
          </select>
          <input
            name="price"
            aria-label="Alert price USD"
            type="number"
            min="0.00001"
            step="any"
            required
            placeholder="USD price"
          />
          <button disabled={!fresh || alerts.length >= 10}>Add alert</button>
        </form>
        <p>Alerts and watchlist apply to this tab until reload.</p>
        {alerts.map((a, i) => (
          <div key={i} className="line">
            <span role="status">
              {a.symbol} {a.above ? "≥" : "≤"} {a.price} USD ·{" "}
              {a.hit ? "Triggered" : "Watching"}
            </span>
            <button onClick={() => setAlerts(alerts.filter((_, j) => i !== j))}>
              Remove
            </button>
          </div>
        ))}
      </article>
      <Watchlist feed={feed} />
    </div>
  );
}
