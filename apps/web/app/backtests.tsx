import { useState, useEffect } from "react";

type Metrics = Record<string, number | null>;
type Point = { time: number; equity: number; benchmark: number };
type Trade = {
  time: number;
  side: string;
  quantity: number;
  price: number;
  fee: number;
  slippage: number;
};
type Report = {
  curve: Point[];
  metrics: Metrics;
  trades: Trade[];
  windows: { start: number; end: number; metrics: Metrics }[];
};
type Run = {
  id: string;
  strategy_id: string;
  state: string;
  attempt: number;
  fee: number;
  slip: number;
  created_at: string;
  error?: string;
  report?: Report;
  config?: { assets: string[]; frequency: number; datasetVersion: string };
};
type Catalog = {
  runs: Run[];
  versions: { id: string; version: number; name: string; template: string }[];
  writable: boolean;
};
type Space = { id: string; name: string };
const pending = (r: Run) => ["waiting", "running"].includes(r.state);
const utc = (time: number | string) =>
  new Date(time).toISOString().slice(0, 19).replace("T", " ");
const format = (v: number | null) =>
  v === null ? "N/A" : v.toLocaleString("en-US", { maximumFractionDigits: 4 });
async function api(body: object, path = "backtests") {
  const response = await fetch("/api/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Stratovex": "1",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw Error(result?.message ?? "Backtest service unavailable");
  return result;
}

function Results({ run, report }: { run: Run; report: Report }) {
  const { curve, trades, metrics, windows } = report;
  const values = curve.flatMap((p) => [p.equity, p.benchmark]);
  const min = Math.min(...values),
    max = Math.max(...values);
  function points(key: "equity" | "benchmark") {
    return curve
      .map((p, i) =>
        [
          (i * 600) / (curve.length - 1),
          174 - (168 * (p[key] - min)) / (max - min || 1),
        ].join(","),
      )
      .join(" ");
  }
  const csv = [
    "utc,side,quantity,price_usd,fee_usd,slippage_usd",
    ...trades.map((t) =>
      [utc(t.time), t.side, t.quantity, t.price, t.fee, t.slippage].join(","),
    ),
  ].join("\r\n");
  function download(content: string, type: string) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([content], {
        type: type === "csv" ? "text/csv" : "application/json",
      }),
    );
    link.download = "backtest-" + run.id + "." + type;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <article>
      <h2>Equity · Virtual USD</h2>
      <p>
        {run.config?.assets[0]} · {run.config?.frequency}m ·{" "}
        {utc(curve[0].time)} to {utc(curve.at(-1)!.time)} UTC
      </p>
      <div className="line">
        <span className="up">Strategy</span>
        <span>Buy and hold</span>
      </div>
      <svg
        style={{ width: "100%" }}
        viewBox="0 0 600 180"
        role="img"
        aria-label="Strategy and benchmark equity over time"
      >
        <polyline
          fill="none"
          stroke="var(--muted)"
          strokeWidth="2"
          strokeDasharray="5 4"
          points={points("benchmark")}
        />
        <polyline
          fill="none"
          stroke="var(--green)"
          strokeWidth="2"
          points={points("equity")}
        />
      </svg>
      <div className="axis">
        <span>Low {format(min)}</span>
        <span>High {format(max)}</span>
      </div>
      <details>
        <summary>Equity table · USD</summary>
        <div className="scroll" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>UTC</th>
                <th>Strategy</th>
                <th>Benchmark</th>
              </tr>
            </thead>
            <tbody>
              {curve.map((p) => (
                <tr key={p.time}>
                  <td>{utc(p.time)}</td>
                  <td>{format(p.equity)}</td>
                  <td>{format(p.benchmark)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <h2>Performance</h2>
      <div style={{ overflowX: "auto" }}>
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              <th>Full</th>
              <th>First 70%</th>
              <th>Holdout</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(metrics).map(([label, value]) => (
              <tr key={label}>
                <td>{label}</td>
                <td>{format(value)}</td>
                {windows.map((w) => (
                  <td key={w.start}>{format(w.metrics[label])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Holdout from {utc(windows[1].start)} UTC. Each window starts flat with
        100,000 USD. Prior bars warm up signals. Annualization uses 365 days and
        a 0% risk-free rate. N/A indicates insufficient history or undefined
        ratios.
      </p>
      <p>
        Next-open fills · {run.fee} bps fee · {run.slip} bps slippage · Gross
        buy-and-hold benchmark. Synthetic simulations cannot predict returns.
      </p>
      <details>
        <summary>Trades ({trades.length})</summary>
        <div className="scroll" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {["UTC", "Side", "Units", "USD", "Fee USD", "Slip USD"].map(
                  (label) => (
                    <th key={label}>{label}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {trades.map((t) => (
                <tr key={t.time}>
                  <td>{utc(t.time)}</td>
                  <td>{t.side}</td>
                  <td>{format(t.quantity)}</td>
                  <td>{format(t.price)}</td>
                  <td>{format(t.fee)}</td>
                  <td>{format(t.slippage)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="line">
        <button onClick={() => download(csv, "csv")}>Trades CSV</button>
        <button onClick={() => download(JSON.stringify(run, null, 2), "json")}>
          Report JSON
        </button>
      </div>
    </article>
  );
}

export function Backtests() {
  const [space, setSpace] = useState<Space>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [run, setRun] = useState<Run>();
  const [message, setMessage] = useState("Loading…");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    async function init() {
      const spaces: Space[] = await api({ action: "list" }, "workspaces");
      const current =
        spaces.find((s) => s.id === localStorage.getItem("workspace")) ??
        spaces[0];
      const list = await api({ workspace: current.id, action: "list" });
      if (active) {
        setSpace(current);
        setCatalog(list);
        setMessage("");
        setRun(list.runs[0]);
      }
    }
    init().catch((e) => {
      if (active) setMessage(e.message);
    });
    return () => {
      active = false;
    };
  }, []);
  const workspace = space?.id,
    id = run?.id;
  useEffect(() => {
    if (!workspace || !id) return;
    let active = true;
    const stream = new EventSource(
      "/api/backtests/progress?workspace=" + workspace + "&id=" + id,
    );
    let retry: number;
    async function refresh() {
      try {
        const item = await api({ workspace, action: "read", id });
        if (!active) return;
        setRun(item);
        if (pending(item)) retry = window.setTimeout(refresh, 1500);
        else {
          const list = await api({ workspace, action: "list" });
          if (active) setCatalog(list);
        }
      } catch (e) {
        if (active) {
          setRun(undefined);
          setCatalog(undefined);
          setMessage(e instanceof Error ? e.message : "Access unavailable");
        }
      }
    }
    stream.onmessage = (event) => {
      const state = JSON.parse(event.data);
      if (pending(state))
        setRun((current) =>
          current?.id === id ? { ...current, ...state } : current,
        );
      else {
        stream.close();
        void refresh();
      }
    };
    stream.onerror = () => {
      stream.close();
      void refresh();
    };
    return () => {
      active = false;
      stream.close();
      clearTimeout(retry);
    };
  }, [workspace, id]);
  async function submit(body: object) {
    setBusy(true);
    setMessage("");
    try {
      const result = await api({ workspace, ...body });
      const list: Catalog = await api({ workspace, action: "list" });
      const item = await api({ workspace, action: "read", id: result.id });
      setCatalog(list);
      setRun(item);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  const versions =
    catalog?.versions.filter(
      (v) => !["Pairs correlation", "Rebalance"].includes(v.template),
    ) ?? [];
  return (
    <div className="account">
      <article>
        <div className="line">
          <a href="#Workspace">{space?.name ?? "Sign in via Workspace"}</a>
          <a href="#Strategy%20Lab">Strategy Lab →</a>
        </div>
        <div role="status">{message}</div>
        {catalog && (
          <fieldset disabled={busy}>
            {catalog.writable &&
              (versions.length ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    void submit({
                      action: "start",
                      strategy: data.get("strategy"),
                      fee: Number(data.get("fee")),
                      slip: Number(data.get("slip")),
                    });
                  }}
                >
                  <select name="strategy" aria-label="Strategy version">
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} · v{v.version} · {v.template}
                      </option>
                    ))}
                  </select>
                  <label>
                    Fee (bps){" "}
                    <input
                      style={{ width: 80 }}
                      name="fee"
                      required
                      type="number"
                      min="0"
                      max="100"
                      defaultValue="10"
                    />
                  </label>
                  <label>
                    Slippage (bps){" "}
                    <input
                      style={{ width: 80 }}
                      name="slip"
                      required
                      type="number"
                      min="0"
                      max="100"
                      defaultValue="5"
                    />
                  </label>
                  <button className="primary">Run backtest</button>
                </form>
              ) : (
                <p>Save a directional strategy in Strategy Lab to start.</p>
              ))}
            {catalog.runs.length > 0 && (
              <select
                aria-label="Run history"
                value={id ?? ""}
                onChange={(e) =>
                  setRun(catalog.runs.find((r) => r.id === e.target.value))
                }
              >
                {catalog.runs.map((r) => {
                  const v = catalog.versions.find(
                    (item) => item.id === r.strategy_id,
                  );
                  return (
                    <option key={r.id} value={r.id}>
                      {v?.name} v{v?.version} · {utc(r.created_at)} UTC ·{" "}
                      {r.state}
                    </option>
                  );
                })}
              </select>
            )}
            {run && (
              <div className="line">
                <span role="status">
                  {run.state} · Attempt {run.attempt} {run.error}
                </span>
                {pending(run) && <progress aria-label="Backtest progress" />}
                {catalog.writable && run.state !== "succeeded" && (
                  <button
                    onClick={() =>
                      submit({
                        action: pending(run) ? "cancel" : "retry",
                        id: run.id,
                      })
                    }
                  >
                    {pending(run) ? "Cancel" : "Retry"}
                  </button>
                )}
              </div>
            )}
          </fieldset>
        )}
      </article>
      {run?.report && <Results run={run} report={run.report} />}
    </div>
  );
}
