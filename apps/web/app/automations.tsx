import { useEffect, useState, useRef } from "react";
type Space = { id: string; name: string };
type Rule = Space & {
  enabled: boolean;
  source: string;
  effect: string;
  due: string;
  config: {
    minutes: number;
    threshold: number;
    outcome: string;
    quantity: string;
    side: string;
    strategy: string;
    portfolio: string;
    url: string;
  };
};
type Data = {
  writable: boolean;
  rules: Rule[];
  runs: {
    id: string;
    name: string;
    event: string;
    status: string;
    attempts: number;
    created: string;
    detail: string;
    due: string;
  }[];
  inbox: { run: string; summary: string; created: string; seen: string }[];
  preferences: { inbox: boolean; email: boolean };
  mail: boolean;
  url?: string;
  strategies: (Space & { version: number })[];
  portfolios: Space[];
};
const local = (s: string) => new Date(s).toLocaleString();
const actions: Record<string, string> = {
  notify: "Notification",
  simulate: "Queue backtest",
  paper: "Paper market order",
  webhook: "Signed webhook",
};
async function api(
  body: object,
  path = "automations",
  key: string = crypto.randomUUID(),
) {
  const response = await fetch("/api/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Stratovex": "1",
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw Object.assign(Error(data?.message ?? "Service unavailable"), {
      status: response.status,
    });
  return data;
}
export function useInbox(page: string) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const id = localStorage.getItem("workspace");
    if (!id || page === "Workspace" || page === "Settings") {
      void Promise.resolve().then(() => setCount(0));
      return;
    }
    const stream = new EventSource(
      "/api/automations/stream?workspace=" + encodeURIComponent(id),
    );
    stream.onmessage = (e) => setCount(JSON.parse(e.data).unread);
    stream.onerror = () => setCount(0);
    return () => stream.close();
  }, [page]);
  return count;
}
function describe(r: Rule, data: Data) {
  const c = r.config;
  const when =
    r.source === "fill"
      ? "My Exchange Lab fill ≥ " + c.threshold + " SOL"
      : r.source === "backtest"
        ? "My backtest · " + c.outcome
        : r.source === "schedule"
          ? "Every " + c.minutes + " min"
          : "Manual";
  const strategy = data.strategies.find((s) => s.id === c.strategy);
  const what =
    r.effect === "paper"
      ? c.side +
        " " +
        c.quantity +
        " SOL · " +
        data.portfolios.find((p) => p.id === c.portfolio)?.name
      : r.effect === "simulate"
        ? "Queue " +
          (strategy ? strategy.name + " v" + strategy.version : c.strategy)
        : actions[r.effect];
  return when + " → " + what;
}
export function Automations({ unread }: { unread: number }) {
  const [space, setSpace] = useState<Space>();
  const [data, setData] = useState<Data>();
  const [source, setSource] = useState("manual");
  const [effect, setEffect] = useState("notify");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("Opening workspace…");
  const [failed, setFailed] = useState(false);
  const pending = useRef<{ body: string; key: string } | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    api({ action: "list" }, "workspaces")
      .then((spaces: Space[]) => {
        if (!active) return;
        const chosen =
          spaces.find((s) => s.id === localStorage.getItem("workspace")) ??
          spaces[0];
        if (!chosen) {
          setStatus("Select a workspace.");
          return;
        }
        localStorage.setItem("workspace", chosen.id);
        setSpace(chosen);
      })
      .catch(() => {
        if (active)
          setStatus("Sign in and choose a workspace to manage workflows.");
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!space) return;
    let active = true;
    async function load() {
      const token = ++generation.current;
      try {
        const result = await api({ workspace: space?.id, action: "list" });
        if (active && token === generation.current) {
          setData(result);
          setStatus("");
        }
      } catch (e) {
        if (active && token === generation.current) {
          setData(undefined);
          setStatus(e instanceof Error ? e.message : "Disconnected");
        }
      }
    }
    void load();
    const timer = setInterval(load, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [space, unread]);
  async function send(fields: Record<string, unknown>) {
    const body = JSON.stringify(fields);
    if (pending.current?.body !== body)
      pending.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setMessage("");
    try {
      await api(
        { workspace: space?.id, ...fields },
        "automations",
        pending.current.key,
      );
      pending.current = null;
      setMessage(
        fields.action === "run"
          ? "Run queued. Check execution history."
          : "Saved",
      );
      const result = await api({ workspace: space?.id, action: "list" });
      generation.current++;
      setData(result);
      return true;
    } catch (e) {
      if ([401, 403].includes((e as { status: number }).status))
        setData(undefined);
      setMessage(e instanceof Error ? e.message : "Request failed");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="account research">
      <article>
        <div className="line">
          <h2>{space?.name ?? "Workflows"}</h2>
          <a href="#Workspace">Switch workspace</a>
          <small>Your private rules and inbox · Local times</small>
        </div>
        {status && <p role="status">{status}</p>}
        {message && <p role="status">{message}</p>}
        {data && (
          <div className="line">
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={data.preferences.inbox}
                onChange={(e) =>
                  send({
                    action: "preferences",
                    ...data.preferences,
                    inbox: e.target.checked,
                  })
                }
              />{" "}
              In-app alerts
            </label>
            <label>
              <input
                type="checkbox"
                disabled={busy || !data.mail}
                checked={data.preferences.email}
                onChange={(e) =>
                  send({
                    action: "preferences",
                    ...data.preferences,
                    email: e.target.checked,
                  })
                }
              />{" "}
              Local email copies {data.mail ? "" : "(unavailable)"}
            </label>
          </div>
        )}
      </article>
      {data && (
        <>
          <div className="researchGrid">
            <article>
              <h2>Create workflow</h2>
              {data.writable ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const fields: Record<string, unknown> = Object.fromEntries(
                      new FormData(form),
                    );
                    for (const k of ["minutes", "threshold"])
                      if (k in fields) fields[k] = Number(fields[k]);
                    if (effect === "webhook") fields.url = data.url;
                    if (
                      effect === "paper" &&
                      !confirm(
                        "Enable this simulated SOL order for each matching trigger?",
                      )
                    )
                      return;
                    if (
                      await send({
                        ...fields,
                        action: "create",
                        source,
                        effect,
                      })
                    ) {
                      form.reset();
                      setSource("manual");
                      setEffect("notify");
                    }
                  }}
                >
                  <input
                    name="name"
                    required
                    maxLength={80}
                    aria-label="Workflow name"
                    placeholder="Workflow name"
                  />
                  <select
                    aria-label="Trigger"
                    value={source}
                    onChange={(e) => {
                      setSource(e.target.value);
                      if (
                        e.target.value === "backtest" &&
                        effect === "simulate"
                      )
                        setEffect("notify");
                    }}
                  >
                    <option value="manual">Run manually</option>
                    <option value="schedule">Schedule</option>
                    <option value="fill">My Exchange Lab fills</option>
                    <option value="backtest">My backtest finishes</option>
                  </select>
                  {source === "schedule" && (
                    <select name="minutes" aria-label="Interval">
                      <option value="15">Every 15 minutes</option>
                      <option value="60">Hourly</option>
                      <option value="1440">Daily</option>
                    </select>
                  )}
                  {source === "fill" && (
                    <label>
                      Minimum filled SOL per command{" "}
                      <input
                        name="threshold"
                        type="number"
                        min={1}
                        max={100}
                        defaultValue={1}
                        required
                      />
                    </label>
                  )}
                  {source === "backtest" && (
                    <select name="outcome" aria-label="Outcome">
                      {["any", "succeeded", "failed", "cancelled"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  )}
                  <select
                    aria-label="Action"
                    value={effect}
                    onChange={(e) => setEffect(e.target.value)}
                  >
                    {Object.entries(actions).map(([id, label]) => (
                      <option
                        key={id}
                        value={id}
                        disabled={
                          (id === "simulate" && source === "backtest") ||
                          (id === "webhook" && !data.url)
                        }
                      >
                        {label}
                      </option>
                    ))}
                  </select>
                  {effect === "paper" && (
                    <>
                      <select name="portfolio" required aria-label="Portfolio">
                        <option value="">Select paper portfolio</option>
                        {data.portfolios.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <select name="side" aria-label="Order side">
                        <option value="buy">Buy</option>
                        <option value="sell">Sell</option>
                      </select>
                      <label>
                        Simulated SOL per run{" "}
                        <input
                          name="quantity"
                          type="number"
                          min="0.000001"
                          step="0.000001"
                          max="1"
                          required
                          defaultValue="0.1"
                        />
                      </label>
                      {!data.portfolios.length && (
                        <a href="#Trade">Create a paper portfolio</a>
                      )}
                    </>
                  )}
                  {effect === "simulate" && (
                    <>
                      <select name="strategy" required aria-label="Strategy">
                        <option value="">Select strategy version</option>
                        {data.strategies.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} v{s.version}
                          </option>
                        ))}
                      </select>
                      <p>
                        Directional versions only · Fee 10 bps · Slippage 5 bps
                      </p>
                      {!data.strategies.length && (
                        <a href="#Strategy%20Lab">Create a strategy</a>
                      )}
                    </>
                  )}
                  {effect === "webhook" && <p>Send event IDs to {data.url}</p>}
                  <button disabled={busy} className="primary">
                    Create workflow
                  </button>
                </form>
              ) : (
                <p>Viewer access · Editing disabled</p>
              )}
              <p>
                Schedules start after one interval. Each workflow runs while the
                API is online.{" "}
                {data.url
                  ? ""
                  : "Webhooks are disabled until a destination is configured."}
              </p>
            </article>
            <article>
              <div className="line">
                <h2>Inbox</h2>
                <button
                  disabled={busy || !data.inbox.some((i) => !i.seen)}
                  onClick={() => send({ action: "seen" })}
                >
                  Mark all read
                </button>
              </div>
              <div className="researchFeed">
                {!data.inbox.length && (
                  <p>No alerts yet. Try a manual notification.</p>
                )}
                {data.inbox.map((item) => (
                  <section key={item.run}>
                    <strong className={!item.seen ? "up" : ""}>
                      {item.seen ? "" : "New · "}
                      {item.summary}
                    </strong>
                    <p>{local(item.created)}</p>
                  </section>
                ))}
              </div>
            </article>
          </div>
          <article>
            <h2>My workflows</h2>
            <div className="researchFeed">
              {!data.rules.length && <p>No workflows created.</p>}
              {data.rules.map((rule) => (
                <section key={rule.id}>
                  <strong>
                    {rule.name} · {rule.enabled ? "Active" : "Paused"}
                  </strong>
                  <p>{describe(rule, data)}</p>
                  {rule.enabled && rule.due && (
                    <small>Next run {local(rule.due)}</small>
                  )}
                  {data.writable && (
                    <div className="line">
                      {rule.enabled && rule.source === "manual" && (
                        <button
                          disabled={busy}
                          className="primary"
                          onClick={() => send({ action: "run", id: rule.id })}
                        >
                          Run now
                        </button>
                      )}
                      <button
                        disabled={busy}
                        onClick={() =>
                          send({
                            action: "toggle",
                            id: rule.id,
                            enabled: !rule.enabled,
                          })
                        }
                      >
                        {rule.enabled ? "Pause" : "Resume"}
                      </button>
                    </div>
                  )}
                </section>
              ))}
            </div>
          </article>
          <article>
            <div className="line">
              <h2>Execution history</h2>
              <button aria-pressed={failed} onClick={() => setFailed(!failed)}>
                {failed ? "Show all" : "Dead letters only"}
              </button>
            </div>
            <p>
              Latest 50 runs · Three attempts maximum · Retries after 5 s and 20
              s
            </p>
            <div className="researchFeed">
              {data.runs
                .filter((r) => !failed || r.status === "dead")
                .map((r) => (
                  <section key={r.id}>
                    <strong>
                      {r.name} ·{" "}
                      <span
                        className={
                          r.status === "dead"
                            ? "down"
                            : r.status === "succeeded"
                              ? "up"
                              : ""
                        }
                      >
                        {r.status === "dead" ? "Dead letter" : r.status}
                      </span>
                    </strong>
                    <p>
                      {r.detail} · {r.attempts}/3 attempts{" "}
                      {r.status === "retry" && " · Next " + local(r.due)}
                    </p>
                    <small>
                      {local(r.created)} · {r.event}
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
