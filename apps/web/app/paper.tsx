import { useEffect, useState } from "react";
import type { useMarkets } from "./markets";

type Summary = {
  reserved: string;
  exposure: string | null;
  policy: { maxOrder: string; maxPosition: string };
  open: {
    id: string;
    kind: string;
    symbol: string;
    quantity: string;
    side: string;
    trigger: string;
  }[];
  risk: {
    drawdown: number;
    volatility: number;
    var95: number;
    end: number;
    correlations: { pair: string; value: number | null }[];
  } | null;
  role: string;
  source: string;
  cash: string;
  equity: string | null;
  realized: string;
  portfolios: { id: string; name: string; source: string }[];
  positions: {
    reserved: string;
    value: string | null;
    asset: string;
    quantity: string;
    cost: string;
    price?: string;
    unrealized: string | null;
  }[];
  history: {
    id: string;
    created_at: string;
    result: {
      status: string;
      kind?: string;
      trigger?: string;
      maxOrder?: string;
      maxPosition?: string;
      reason?: string;
      side: string;
      symbol: string;
      quantity: string;
      price: string;
      fee: string;
      source: string;
      time: number;
    };
    entries: { asset: string; amount: string; debit: string; credit: string }[];
  }[];
};
async function call(path: string, body: object, key = "") {
  const response = await fetch("/api/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Stratovex": "1",
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw Error(result?.message ?? "Sign in or check your API connection");
  return result;
}
async function load(workspace: string, portfolio?: string): Promise<Summary> {
  const result = await call("paper", { workspace, action: "read", portfolio });
  if (!portfolio && result.portfolios.length)
    return load(workspace, result.portfolios[0].id);
  return result;
}
export function PaperView({
  feed,
  trade,
}: {
  feed: ReturnType<typeof useMarkets>;
  trade: boolean;
}) {
  const [space, setSpace] = useState<{ id: string; name: string }>();
  const [summary, setSummary] = useState<Summary>();
  const [id, select] = useState("");
  const [message, notify] = useState("");
  const [busy, setBusy] = useState(true);
  const [kind, setKind] = useState("market");
  const [pending, setPending] = useState<{ key: string; body: object }>();
  useEffect(() => {
    let active = true;
    async function start() {
      const spaces: { id: string; name: string }[] = await call("workspaces", {
        action: "list",
      });
      const current =
        spaces.find((s) => s.id === localStorage.getItem("workspace")) ??
        spaces[0];
      if (!current) throw Error("Select your workspace");
      const data = await load(current.id);
      if (active) {
        setSpace(current);
        setSummary(data);
        select(data.portfolios[0]?.id ?? "");
      }
    }
    start()
      .catch((e) => {
        if (active) notify(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);
  async function refresh(
    portfolio: string,
    request?: { key: string; body: object },
  ) {
    if (!space) return;
    setBusy(true);
    notify("");
    try {
      let selected = portfolio;
      if (request) {
        setPending(request);
        const event = await call("paper", request.body, request.key);
        selected = event.portfolio_id;
        notify(
          event.result.reason ??
            (event.result.status === "allocated"
              ? "Portfolio created"
              : event.result.status === "filled"
                ? "Filled at " + event.result.price + " USD"
                : event.result.status === "policy"
                  ? "Limits updated"
                  : "Order " + event.result.status),
        );
      }
      const next = await load(space.id, selected);
      setSummary(next);
      select(selected);
      setPending(undefined);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Request failed");
      setSummary(undefined);
    } finally {
      setBusy(false);
    }
  }
  const writable = summary?.role !== "viewer";
  const quote = feed.frame?.quotes.find((q) => q.symbol === feed.frame?.symbol);
  const selected = summary?.portfolios.find((p) => p.id === id);
  return (
    <div className="account paper">
      <article>
        <div className="line">
          <a href="#Workspace">{space?.name ?? "Sign in via Workspace"} →</a>
          <a href={trade ? "#Portfolio" : "#Trade"}>
            {trade ? "Portfolio" : "Trade"} →
          </a>
        </div>
        <div role="status">{busy ? "Loading…" : message}</div>
        {!busy && !summary && space && (
          <>
            <button onClick={() => refresh(id, pending)}>Retry request</button>
            <button onClick={() => refresh(id)}>Reload balances</button>
          </>
        )}
        {summary && (
          <fieldset disabled={busy}>
            {id && (
              <div className="line">
                <select
                  aria-label="Paper portfolio"
                  value={id}
                  onChange={(e) => refresh(e.target.value)}
                >
                  {summary.portfolios.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.source}
                    </option>
                  ))}
                </select>
                <button onClick={() => refresh(id)}>Refresh valuation</button>
              </div>
            )}
            {writable ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void refresh(id, {
                    key: crypto.randomUUID(),
                    body: {
                      workspace: space?.id,
                      action: "create",
                      name: new FormData(e.currentTarget).get("name"),
                    },
                  });
                  e.currentTarget.reset();
                }}
              >
                <input
                  required
                  maxLength={60}
                  name="name"
                  placeholder="New portfolio name"
                  aria-label="New portfolio name"
                />
                <button>Create portfolio</button>
              </form>
            ) : (
              <p>Viewer · Read only</p>
            )}
            {id && (
              <>
                <p>Equity · Virtual USD</p>
                <div className="balance">
                  {summary.equity ?? "Price unavailable"}
                </div>
                <p>
                  Available USD {summary.cash} · Reserved USD {summary.reserved}{" "}
                  · Realized P&L {summary.realized} USD
                </p>
                <h2>Portfolio limits · USD</h2>
                <p>
                  Maximum per order {summary.policy.maxOrder} · Per asset{" "}
                  {summary.policy.maxPosition}
                </p>
                {summary.role === "owner" && (
                  <details>
                    <summary>Edit limits</summary>
                    <form
                      key={id}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void refresh(id, {
                          key: crypto.randomUUID(),
                          body: {
                            action: "policy",
                            portfolio: id,
                            workspace: space?.id,
                            ...Object.fromEntries(
                              new FormData(e.currentTarget),
                            ),
                          },
                        });
                      }}
                    >
                      <label>
                        Order USD{" "}
                        <input
                          required
                          name="maxOrder"
                          defaultValue={summary.policy.maxOrder}
                        />
                      </label>
                      <label>
                        Position USD{" "}
                        <input
                          required
                          name="maxPosition"
                          defaultValue={summary.policy.maxPosition}
                        />
                      </label>
                      <button disabled={summary.open.length > 0}>
                        Save limits
                      </button>
                      {summary.open.length > 0 && (
                        <p>Cancel open orders to edit limits.</p>
                      )}
                    </form>
                  </details>
                )}
                {trade && writable && (
                  <>
                    <h2>Paper order</h2>
                    <p>
                      {feed.frame?.source} · {quote?.symbol} / USD ·{" "}
                      {quote?.state === "fresh" &&
                      feed.connection === "Connected"
                        ? quote.last?.close
                        : "Unavailable"}{" "}
                      · Last closed minute
                    </p>
                    <p>
                      Full fills at eligible minute closes · 0.10% fee · Zero
                      slippage
                    </p>
                    {selected?.source !== feed.frame?.source && (
                      <p>Select a portfolio for the active feed.</p>
                    )}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void refresh(id, {
                          key: crypto.randomUUID(),
                          body: {
                            workspace: space?.id,
                            portfolio: id,
                            action: "order",
                            ...Object.fromEntries(
                              new FormData(e.currentTarget),
                            ),
                          },
                        });
                      }}
                    >
                      <select
                        aria-label="Order type"
                        name="kind"
                        value={kind}
                        onChange={(e) => setKind(e.target.value)}
                      >
                        <option value="market">Market</option>
                        <option value="limit">Limit</option>
                        <option value="stop">Stop market</option>
                      </select>
                      {kind !== "market" && (
                        <input
                          required
                          inputMode="decimal"
                          aria-label="Trigger price USD"
                          name="trigger"
                          placeholder={
                            kind === "limit" ? "Limit USD" : "Stop USD"
                          }
                        />
                      )}
                      <select aria-label="Side" name="side">
                        <option value="buy">Buy</option>
                        <option value="sell">Sell</option>
                      </select>
                      <select
                        aria-label="Asset"
                        name="symbol"
                        value={feed.frame?.symbol ?? ""}
                        onChange={(e) => feed.choose(e.target.value)}
                      >
                        {feed.frame?.quotes.map((q) => (
                          <option key={q.symbol}>{q.symbol}</option>
                        ))}
                      </select>
                      <input
                        name="quantity"
                        aria-label="Quantity"
                        placeholder="Asset quantity"
                        required
                        inputMode="decimal"
                      />
                      <button
                        className="primary"
                        disabled={
                          feed.connection !== "Connected" ||
                          quote?.state !== "fresh" ||
                          selected?.source !== feed.frame?.source
                        }
                      >
                        Place paper order
                      </button>
                    </form>
                  </>
                )}
                <h2>Open orders ({summary.open.length})</h2>
                {summary.open.map((o) => (
                  <div key={o.id} className="line">
                    {o.kind} {o.side} {o.quantity} {o.symbol} at {o.trigger} USD
                    {writable && (
                      <button
                        onClick={() =>
                          refresh(id, {
                            key: crypto.randomUUID(),
                            body: {
                              action: "cancel",
                              workspace: space?.id,
                              portfolio: id,
                              orderId: o.id,
                            },
                          })
                        }
                      >
                        Cancel order
                      </button>
                    )}
                  </div>
                ))}
                <h2>Positions · USD</h2>
                {!summary.positions.length && <p>No open positions</p>}
                {summary.positions.map((p) => (
                  <div key={p.asset}>
                    <strong>
                      {p.quantity} {p.asset}
                    </strong>
                    <p>
                      Basis {p.cost} · Mark {p.price ?? "Unavailable"} ·
                      Unrealized P&L {p.unrealized ?? "Unavailable"}
                      {" · "}Reserved {p.reserved} {p.asset} · Allocation{" "}
                      {p.value && Number(summary.equity) > 0
                        ? (
                            (100 * Number(p.value)) /
                            Number(summary.equity)
                          ).toFixed(2) + "%"
                        : "Unavailable"}
                    </p>
                  </div>
                ))}
                <h2>Risk · Current holdings</h2>
                <p>
                  Invested exposure {summary.exposure ?? "Unavailable"} USD ·
                  Cash weight{" "}
                  {Number(summary.equity) > 0
                    ? (
                        (100 *
                          (Number(summary.cash) + Number(summary.reserved))) /
                        Number(summary.equity)
                      ).toFixed(2) + "%"
                    : "Unavailable"}
                </p>
                {summary.risk ? (
                  <>
                    <p>
                      120 one-minute returns at current weights · Through{" "}
                      {new Date(summary.risk.end + 60000).toISOString()}
                    </p>
                    <p>
                      1m volatility {summary.risk.volatility.toFixed(3)}% · Max
                      drawdown {summary.risk.drawdown.toFixed(3)}% · Historical
                      95% VaR (1m) {summary.risk.var95.toFixed(2)} USD
                    </p>
                    {summary.risk.correlations.map((c) => (
                      <p key={c.pair}>
                        {c.pair} return correlation{" "}
                        {c.value?.toFixed(3) ?? "Undefined"}
                      </p>
                    ))}
                  </>
                ) : (
                  <p>
                    Risk estimates require open positions and 121 aligned, fresh
                    minute closes.
                  </p>
                )}
                <h2>Orders and ledger · Last 100 events</h2>
                {summary.history.map(
                  ({ id, created_at, result: r, entries }) => (
                    <details key={id}>
                      <summary>
                        {new Date(created_at).toISOString().slice(0, 19)} UTC ·{" "}
                        {r.status} {r.kind} {r.side} {r.quantity}{" "}
                        {r.symbol ?? "USD"}
                      </summary>
                      <p>
                        {r.reason ??
                          (r.price
                            ? r.source +
                              " · " +
                              r.price +
                              " USD · Fee " +
                              r.fee +
                              " USD · Candle " +
                              new Date(r.time).toISOString()
                            : r.trigger
                              ? "Trigger USD " + r.trigger
                              : r.status === "policy"
                                ? "Order cap " +
                                  r.maxOrder +
                                  " · Position cap " +
                                  r.maxPosition
                                : "Opening allocation")}{" "}
                        · {id}
                      </p>
                      {entries.map((entry, i) => (
                        <p key={i}>
                          {entry.debit} → {entry.credit} ·{" "}
                          {entry.amount
                            .padStart(7, "0")
                            .replace(/(\d{6})$/, ".$1")}{" "}
                          {entry.asset}
                        </p>
                      ))}
                    </details>
                  ),
                )}
              </>
            )}
          </fieldset>
        )}
      </article>
    </div>
  );
}
