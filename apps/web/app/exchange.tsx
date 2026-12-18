import { useEffect, useState, useRef } from "react";
type Space = { id: string; name: string };
type Order = {
  id: number;
  account: number;
  price: number;
  qty: number;
  side: "buy" | "sell";
};
type Fill = {
  id: string;
  buyer: number;
  seller: number;
  maker: number;
  taker: number;
  qty: number;
  price: number;
};
type Result = {
  seq: number;
  rest: number;
  expired: number;
  cancel: number;
  fills: Fill[];
};
type Frame = {
  state: {
    orders: Order[];
    seq: number;
    accounts: { usd: number; heldUsd: number; sol: number; heldSol: number }[];
  };
  events: {
    seq: number;
    command: Order;
    settlement: Result;
    queue_ms: number;
    engine: string;
    created: string;
  }[];
  engine: string;
  verified: boolean;
  digest: string;
  checkpoint: number;
  writable: boolean;
};
const usd = (n: number) => (n / 100).toFixed(2);
const desk = (n: number) => ["Alpha", "Beta", "Gamma"][n];
async function api(
  body: object,
  path = "exchange",
  key: string = crypto.randomUUID(),
) {
  const res = await fetch("/api/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Stratovex": "1",
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data)
    throw Object.assign(Error(data?.message ?? "Engine unavailable"), {
      status: res.status,
    });
  return data;
}
function Depth({ orders, side }: { orders: Order[]; side: string }) {
  const levels = new Map<number, number>();
  for (const o of orders)
    if (o.side === side)
      levels.set(o.price, (levels.get(o.price) ?? 0) + o.qty);
  const sorted = [...levels].sort(([a], [b]) =>
    side === "buy" ? b - a : a - b,
  );
  let total = 0;
  const rows = [];
  for (const [price, qty] of sorted) {
    total += qty;
    rows.push({ price, qty, total });
  }
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th className={side === "buy" ? "up" : "down"}>
              {side === "buy" ? "Bids" : "Asks"} · USD
            </th>
            <th>SOL</th>
            <th>Total SOL</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ price, qty, total }) => {
            return (
              <tr key={price}>
                <td>{usd(price)}</td>
                <td>{qty}</td>
                <td>{total}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!sorted.length && <p>No resting {side} orders</p>}
    </div>
  );
}
function describe(result: Result) {
  return result.cancel
    ? "Cancelled #" + result.cancel
    : result.fills.reduce((n, f) => n + f.qty, 0) +
        " filled · " +
        result.rest +
        " resting · " +
        result.expired +
        " expired (SOL)";
}
export function Exchange() {
  const [space, setSpace] = useState<Space>();
  const [frame, setFrame] = useState<Frame>();
  const [account, setAccount] = useState(0);
  const [side, setSide] = useState("sell");
  const [type, setType] = useState("limit");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("Opening workspace…");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ body: object; key: string }>();
  const seq = useRef(0);
  useEffect(() => {
    let active = true;
    async function init() {
      const spaces: Space[] = await api({ action: "list" }, "workspaces");
      const selected =
        spaces.find((s) => s.id === localStorage.getItem("workspace")) ??
        spaces[0];
      if (!selected) throw Error();
      if (active) {
        setSpace(selected);
        setMessage("");
      }
    }
    init().catch(() => {
      if (active) setMessage("Sign in and select a workspace to use the lab.");
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!space) return;
    let active = true;
    async function poll() {
      const token = seq.current;
      try {
        const next = await api({ workspace: space?.id, action: "read" });
        if (active && seq.current === token) {
          setFrame(next);
          setError("");
        }
      } catch (e) {
        if (active && token === seq.current) {
          setFrame(undefined);
          setError(e instanceof Error ? e.message : "Disconnected");
        }
      }
    }
    void poll();
    const timer = setInterval(poll, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [space]);
  async function run(
    body: object,
    key: string = crypto.randomUUID(),
    verify = false,
  ) {
    setBusy(true);
    setMessage("");
    seq.current++;
    try {
      const result = await api(
        { ...body, workspace: space?.id },
        "exchange",
        key,
      );
      if (verify) {
        setFrame(result);
        setMessage(
          "Replay verified through #" +
            result.state.seq +
            " · " +
            result.digest.slice(0, 16),
        );
      } else {
        setPending(undefined);
        setMessage("#" + result.seq + " · " + describe(result));
        const next = await api({ workspace: space?.id, action: "read" }).catch(
          () => null,
        );
        if (next) setFrame(next);
      }
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (!verify && (!status || status >= 500)) setPending({ body, key });
      else setPending(undefined);
      if (status === 401 || status === 403) setFrame(undefined);
      setMessage(e instanceof Error ? e.message : "Request failed");
    } finally {
      seq.current++;
      setBusy(false);
    }
  }
  const orders = frame?.state.orders ?? [];
  const latest = frame?.events[0];
  return (
    <div className="account research">
      <article>
        <div className="line">
          <h2>{space?.name ?? "Exchange Lab"}</h2>
          <a href="#Workspace">Switch workspace</a>
          {frame && (
            <span className="up">
              {frame.engine} · #{frame.state.seq}
            </span>
          )}
        </div>
        <p>
          Internal liquidity only · Three shared synthetic accounts · Zero fees
          · Separate from paper portfolios
        </p>
        {frame && (
          <div className="line">
            <button
              disabled={busy}
              onClick={() =>
                run({ action: "replay" }, crypto.randomUUID(), true)
              }
            >
              Verify replay
            </button>
            <small>
              Checkpoint #{frame.checkpoint} · Last queue wait{" "}
              {latest ? latest.queue_ms.toFixed(2) + " ms" : "—"} · Refresh
              every 5 s
            </small>
          </div>
        )}
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
        {pending && (
          <button
            disabled={busy}
            onClick={() => run(pending.body, pending.key)}
          >
            Retry unconfirmed request
          </button>
        )}
      </article>
      {frame && (
        <>
          <div className="researchGrid">
            <article>
              <h2>Order ticket</h2>
              {frame.writable ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fields = new FormData(e.currentTarget);
                    void run({
                      action: "order",
                      account,
                      side,
                      qty: Number(fields.get("qty")),
                      price:
                        type === "market"
                          ? 0
                          : Math.round(Number(fields.get("price")) * 100),
                    });
                  }}
                >
                  <select
                    aria-label="Synthetic account"
                    value={account}
                    onChange={(e) => setAccount(Number(e.target.value))}
                  >
                    {frame.state.accounts.map((_, i) => (
                      <option key={i} value={i}>
                        {desk(i)}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Side"
                    value={side}
                    onChange={(e) => setSide(e.target.value)}
                  >
                    <option value="sell">Sell</option>
                    <option value="buy">Buy</option>
                  </select>
                  <select
                    aria-label="Order type"
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                  >
                    <option value="limit">Limit</option>
                    <option value="market">Market</option>
                  </select>
                  <label>
                    Quantity (SOL){" "}
                    <input
                      type="number"
                      name="qty"
                      min="1"
                      max="100"
                      defaultValue="5"
                      required
                    />
                  </label>
                  {type === "limit" && (
                    <label>
                      Price (USD){" "}
                      <input
                        type="number"
                        name="price"
                        step="0.01"
                        min="0.01"
                        max="10000"
                        defaultValue="150"
                        required
                      />
                    </label>
                  )}
                  <button className="primary" disabled={busy || !!pending}>
                    Submit order
                  </button>
                </form>
              ) : (
                <p>Viewer access</p>
              )}
              <p>
                Try a limit sell from Alpha, then a market buy from Beta. Market
                residuals expire. A self-cross expires the incoming remainder.
              </p>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th>Free USD</th>
                      <th>Held USD</th>
                      <th>Free SOL</th>
                      <th>Held SOL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {frame.state.accounts.map((a, i) => (
                      <tr key={i}>
                        <td>{desk(i)}</td>
                        <td>{usd(a.usd)}</td>
                        <td>{usd(a.heldUsd)}</td>
                        <td>{a.sol}</td>
                        <td>{a.heldSol}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
            <article>
              <h2>Book depth</h2>
              <Depth orders={orders} side="buy" />
              <Depth orders={orders} side="sell" />
            </article>
          </div>
          <article>
            <h2>Open orders · {orders.length}</h2>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Account</th>
                    <th>Side</th>
                    <th>USD</th>
                    <th>Remaining SOL</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id}>
                      <td>#{o.id}</td>
                      <td>{desk(o.account)}</td>
                      <td>{o.side}</td>
                      <td>{usd(o.price)}</td>
                      <td>{o.qty}</td>
                      <td>
                        {frame.writable && (
                          <button
                            disabled={busy || !!pending}
                            onClick={() =>
                              run({
                                action: "cancel",
                                account: o.account,
                                cancel: o.id,
                              })
                            }
                          >
                            Cancel #{o.id}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h2>Execution journal</h2>
            <p>Last 40 commands · Newest first</p>
            <div className="researchFeed">
              {frame.events.map((e) => (
                <section key={e.seq}>
                  <strong>
                    #{e.seq} · {desk(e.command.account)} ·{" "}
                    {e.settlement.cancel
                      ? "Cancel"
                      : e.command.side +
                        " " +
                        e.command.qty +
                        " SOL @ " +
                        (e.command.price
                          ? usd(e.command.price) + " USD"
                          : "market")}
                  </strong>
                  <p>{describe(e.settlement)}</p>
                  {e.settlement.fills.map((f) => (
                    <p className="up" key={f.id}>
                      Fill {f.id} · {desk(f.seller)} → {desk(f.buyer)} · {f.qty}{" "}
                      SOL at {usd(f.price)} USD · Maker #{f.maker}
                    </p>
                  ))}
                  <small>
                    {new Date(e.created).toLocaleString()} local · {e.engine} ·
                    Queue {e.queue_ms.toFixed(2)} ms
                  </small>
                </section>
              ))}
            </div>
          </article>
        </>
      )}
    </div>
  );
}
