import { useEffect, useState } from "react";

const templates: Record<string, Record<string, number>> = {
  Crossover: { fast: 5, slow: 20 },
  Momentum: { period: 10 },
  "Mean reversion": { period: 20, deviation: 2 },
  RSI: { period: 14, lower: 30, upper: 70 },
  "Pairs correlation": { period: 20 },
  Rebalance: { period: 10, weight: 50 },
};
const metrics: Record<string, string> = {
  Crossover: "Fast minus slow SMA · USD",
  Momentum: "Return · %",
  "Mean reversion": "Z-score",
  RSI: "Rolling RSI",
  "Pairs correlation": "Return correlation",
  Rebalance: "First asset adjustment · percentage points",
};
const symbols = ["SOL", "BTC", "ETH", "JUP", "RAY", "LINK"];
type Version = { id: string; name: string; version: number };
type Experiment = Version & {
  config: {
    template: string;
    params: Record<string, number>;
    assets: string[];
    frequency: number;
    start: number;
    end: number;
    epoch: number;
    datasetVersion: string;
  };
  signals: ({ signal: string; value: number | null } | null)[];
};
type Space = { id: string; name: string };
async function post(path: string, body: object) {
  const response = await fetch("/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Stratovex": "1" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw Error(result?.message ?? "Service unavailable");
  return result;
}
export function StrategyLab() {
  const [space, setSpace] = useState<Space>();
  const [versions, setVersions] = useState<Version[]>([]);
  const [viewer, setViewer] = useState(true);
  const [saved, setSaved] = useState<Experiment>();
  const [template, setTemplate] = useState("Crossover");
  const [message, setMessage] = useState("Loading workspace…");
  const [busy, setBusy] = useState(false);
  const [clone, setClone] = useState(false);
  useEffect(() => {
    let active = true;
    async function start() {
      const spaces: Space[] = await post("workspaces", { action: "list" });
      const current =
        spaces.find((s) => s.id === localStorage.getItem("workspace")) ??
        spaces[0];
      const list = await post("strategies", {
        workspace: current.id,
        action: "list",
      });
      if (active) {
        setSpace(current);
        setVersions(list.versions);
        setViewer(list.role === "viewer");
        setMessage("");
      }
    }
    start().catch((e) => {
      if (active) setMessage(e.message);
    });
    return () => {
      active = false;
    };
  }, []);
  function open(item?: Experiment) {
    setSaved(item);
    setTemplate(item?.config.template ?? "Crossover");
    setClone(false);
    setMessage("");
  }
  async function request(action: string, data: object) {
    setBusy(true);
    setMessage("");
    try {
      const result = await post("strategies", {
        workspace: space?.id,
        action,
        ...data,
      });
      if (action === "replay") {
        const same = result.signals.every(
          (row: Experiment["signals"][number], i: number) =>
            row?.signal === saved?.signals[i]?.signal &&
            row?.value === saved?.signals[i]?.value,
        );
        setMessage(
          same && result.signals.length === saved?.signals.length
            ? "Replay matched all saved observations"
            : "Replay mismatch",
        );
        return;
      }
      if (action === "save") setVersions((items) => [result, ...items]);
      open(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  const config = saved?.config;
  const pair = template === "Pairs correlation" || template === "Rebalance";
  return (
    <div className="account">
      <article>
        <div className="line">
          <a href="#Workspace">{space?.name ?? "Sign in via Workspace"} →</a>
          <span>Shared with workspace</span>
        </div>
        <p role="status">{busy ? "Processing…" : message}</p>
        {space && (
          <fieldset disabled={busy}>
            <select
              aria-label="Saved version"
              value={saved?.id ?? ""}
              onChange={(e) =>
                e.target.value
                  ? request("read", { id: e.target.value })
                  : open()
              }
            >
              <option value="">New experiment</option>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · v{v.version}
                </option>
              ))}
            </select>
            {viewer ? (
              <p>Read only</p>
            ) : (
              <form
                key={String(saved?.id) + clone}
                onSubmit={(event) => {
                  event.preventDefault();
                  const fields = new FormData(event.currentTarget);
                  const params = Object.fromEntries(
                    Object.keys(templates[template]).map((key) => [
                      key,
                      Number(fields.get(key)),
                    ]),
                  );
                  void request("save", {
                    id: saved?.id,
                    name: fields.get("name"),
                    template,
                    params,
                    assets: fields.getAll("asset"),
                    frequency: Number(fields.get("frequency")),
                    start: Number(fields.get("start")),
                    end: Number(fields.get("end")),
                  });
                }}
              >
                <input
                  aria-label="Strategy name"
                  name="name"
                  required
                  maxLength={80}
                  placeholder="Strategy name"
                  readOnly={!!saved && !clone}
                  defaultValue={clone ? saved?.name + " copy" : saved?.name}
                />
                <select
                  aria-label="Template"
                  value={template}
                  onChange={(e) => setTemplate(e.target.value)}
                >
                  {Object.keys(templates).map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                {Array.from({ length: pair ? 2 : 1 }, (_, i) => (
                  <select
                    key={i}
                    name="asset"
                    aria-label={"Asset " + (i + 1)}
                    defaultValue={config?.assets[i] ?? symbols[i]}
                  >
                    {symbols.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                ))}
                <select
                  name="frequency"
                  aria-label="Bar frequency"
                  defaultValue={config?.frequency ?? 5}
                >
                  {[1, 5, 15].map((n) => (
                    <option value={n} key={n}>
                      {n} min
                    </option>
                  ))}
                </select>
                <p style={{ width: "100%" }}>
                  Synthetic USD closes · 17 Dec 2026 UTC · Minutes from
                  midnight, end exclusive
                </p>
                {["start", "end"].map((field, i) => (
                  <label key={field}>
                    {field}{" "}
                    <input
                      type="number"
                      name={field}
                      required
                      min={0}
                      max={720}
                      defaultValue={
                        i ? (config?.end ?? 720) : (config?.start ?? 0)
                      }
                    />
                  </label>
                ))}
                {Object.entries(templates[template]).map(([key, value]) => (
                  <label key={template + key}>
                    {key}{" "}
                    <input
                      style={{ width: 92 }}
                      name={key}
                      type="number"
                      required
                      min={1}
                      max={200}
                      defaultValue={
                        template === config?.template
                          ? config.params[key]
                          : value
                      }
                    />
                  </label>
                ))}
                <button className="primary">
                  {saved && !clone ? "Save new version" : "Save experiment"}
                </button>
                {saved && !clone && (
                  <button type="button" onClick={() => setClone(true)}>
                    Clone
                  </button>
                )}
              </form>
            )}
            {saved && config && (
              <>
                <h2>
                  {saved.name} · v{saved.version}
                </h2>
                <p>
                  {config.template} · {config.assets.join(" / ")} ·{" "}
                  {config.frequency}m · {JSON.stringify(config.params)}
                </p>
                <p>
                  Dataset {config.datasetVersion.slice(0, 16)} ·{" "}
                  {saved.signals.length} bars
                </p>
                {!viewer && (
                  <button onClick={() => request("replay", { id: saved.id })}>
                    Verify replay
                  </button>
                )}
                <div className="scroll" tabIndex={0}>
                  <table>
                    <thead>
                      <tr>
                        <th>Close UTC</th>
                        <th>Signal</th>
                        <th>{metrics[config.template]}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {saved.signals
                        .map((row, i) => (
                          <tr key={i}>
                            <td>
                              {new Date(
                                config.epoch +
                                  (config.start + (i + 1) * config.frequency) *
                                    60000,
                              )
                                .toISOString()
                                .slice(11, 16)}
                            </td>
                            <td>{row?.signal ?? "—"}</td>
                            <td>{row?.value ?? "—"}</td>
                          </tr>
                        ))
                        .reverse()}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </fieldset>
        )}
      </article>
    </div>
  );
}
