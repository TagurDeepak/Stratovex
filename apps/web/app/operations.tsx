import { useState, useEffect } from "react";
type Space = { id: string; name: string };
type Quota = { api: number; jobs: number };
type Overview = {
  activity: { kind: string; total: string; latest: string }[];
  role: string;
  tier: string;
  caps: Quota;
  used: Quota;
  limits: Quota & { keys: number };
  checkout?: { id: string; tier: string; expires: string };
  keys: {
    id: string;
    scope: string;
    calls: string;
    last_used: string;
    created: string;
  }[];
  history: {
    id: string;
    actor: string;
    action: string;
    created_at: string;
    reference: string | null;
  }[];
  operator: boolean;
};
async function post(body: object, path = "operations") {
  const response = await fetch("/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Stratovex": "1" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result)
    throw Error(result?.message ?? "Service unavailable");
  return result;
}
const when = (s: string) => new Date(s).toLocaleString();
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Request failed";
export function OperatorPanel() {
  const [stats, setStats] = useState<{
    workspaces: string;
    jobs: string;
    failures: string;
    stream: {
      mode: string;
      state: string;
      cache: string;
      pending: string;
      parked: string;
      applied: string;
      rejected: string;
      inflight: string;
      lag: string;
    };

    calls: string;
  }>();
  const [error, setError] = useState("");
  return (
    <section className="account">
      <h2>Platform usage</h2>
      <p>
        Restricted to the configured platform operator. Each report access is
        recorded.
      </p>
      <button
        onClick={async () => {
          setError("");
          setStats(undefined);
          try {
            setStats(await post({ action: "operator" }));
          } catch (e) {
            setError(message(e));
          }
        }}
      >
        Load operator report
      </button>
      {error && <p role="alert">{error}</p>}
      {stats && (
        <div className="line">
          <span>{stats.workspaces} workspaces</span>
          <span>{stats.jobs} active jobs</span>
          <span>{stats.failures} dead letters</span>
          <span>{stats.calls} API calls today (UTC)</span>
          <h3>Event delivery</h3>
          <span>
            {stats.stream.mode ?? "Waiting for relay"} ·{" "}
            {stats.stream.state ?? "Unknown"} · Redis{" "}
            {stats.stream.cache ?? "off"}
          </span>
          <span>
            {stats.stream.pending} pending · {stats.stream.inflight} awaiting
            consumer · {stats.stream.applied} processed
          </span>
          <span>
            {stats.stream.parked} parked · {stats.stream.rejected} quarantined ·
            Oldest unpublished {stats.stream.lag} s
          </span>
        </div>
      )}
    </section>
  );
}
export function WorkspaceSettings({ handles }: { handles: boolean }) {
  const [space, setSpace] = useState<Space>();
  const [data, setData] = useState<Overview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState(
    () => new URLSearchParams(location.hash.split("?")[1]).get("closure") ?? "",
  );
  const [requested, setRequested] = useState(Boolean(code));
  useEffect(() => {
    let active = true;
    async function init() {
      if (location.hash.includes("closure="))
        history.replaceState(null, "", "#Settings");
      const spaces: Space[] = await post({ action: "list" }, "workspaces");
      const selected =
        spaces.find((s) => s.id === localStorage.getItem("workspace")) ??
        spaces[0];
      if (!selected) throw Error("Choose a workspace first");
      const result = await post({ workspace: selected.id, action: "list" });
      if (active) {
        setSpace(selected);
        setData(result);
      }
    }
    init().catch((e) => {
      if (active) setError(message(e));
    });
    return () => {
      active = false;
    };
  }, []);
  async function run(action: string, fields: object = {}) {
    setBusy(true);
    setNotice("");
    setError("");
    setSecret("");
    try {
      const result = await post({ workspace: space?.id, action, ...fields });
      if (action === "close") {
        localStorage.removeItem("workspace");
        location.replace("/#Workspace");
        location.reload();
        return;
      }
      if (action === "export") {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(
          new Blob([JSON.stringify(result, null, 2)], {
            type: "application/json",
          }),
        );
        link.download = "stratovex-account.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
      if (action === "requestClosure") setRequested(true);
      if (result.challenge) setCode(result.challenge);
      if (result.token) setSecret(result.token);
      setData(
        action === "list"
          ? result
          : await post({ workspace: space?.id, action: "list" }),
      );
      setNotice(
        action === "requestClosure"
          ? handles
            ? "Password checked. Confirm within 10 minutes."
            : "Open the confirmation link in your inbox within 10 minutes."
          : action === "confirm"
            ? "Test plan updated."
            : action === "export"
              ? "Account export created."
              : "Updated",
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (!space || !data)
    return <p role="status">{error || "Loading workspace settings…"}</p>;
  const owner = data.role === "owner";
  const manager = owner || data.role === "admin";
  const next = data.tier === "starter" ? "plus" : "starter";
  return (
    <fieldset disabled={busy} className="saas">
      <div className="line">
        <strong>
          {space.name} · {data.role}
        </strong>
        <a href="#Workspace">Switch workspace</a>
        <button onClick={() => run("list")}>Refresh usage</button>
      </div>
      <h2>Plan & usage</h2>
      <div className="line">
        <strong className="up">
          {data.tier === "starter" ? "Starter" : "Plus"}
        </strong>
        <span className="badge">Test billing · No charges</span>
      </div>
      <p>Daily quotas reset at midnight UTC. A zero cap blocks new requests.</p>
      {(["api", "jobs"] as const).map((k) => (
        <div key={k} className="line">
          <span>{k === "api" ? "API key calls" : "Backtest submissions"}</span>
          <progress
            max={data.caps[k] || 1}
            value={Math.min(data.used[k], data.caps[k])}
          />
          <strong>
            {data.used[k]} / {data.caps[k]}
          </strong>
          <small>Plan limit {data.limits[k]}</small>
        </div>
      ))}
      {owner && (
        <>
          <details>
            <summary>Configure daily caps</summary>
            <form
              key={JSON.stringify(data.caps)}
              onSubmit={(e) => {
                e.preventDefault();
                const values = new FormData(e.currentTarget);
                void run("caps", {
                  api: Number(values.get("api")),
                  jobs: Number(values.get("jobs")),
                });
              }}
            >
              <label>
                API calls{" "}
                <input
                  type="number"
                  name="api"
                  required
                  min={0}
                  max={data.limits.api}
                  defaultValue={data.caps.api}
                />
              </label>
              <label>
                Backtests{" "}
                <input
                  type="number"
                  name="jobs"
                  required
                  min={0}
                  max={data.limits.jobs}
                  defaultValue={data.caps.jobs}
                />
              </label>
              <button>Save limits</button>
            </form>
          </details>
          <p>
            {next === "plus"
              ? "Plus includes 1,000 API calls and 100 backtests per day, with 10 active keys."
              : "Starter includes 100 API calls and 20 backtests per day, with 2 active keys."}
          </p>
          {data.checkout ? (
            <div className="line">
              <strong>Test checkout · {data.checkout.tier}</strong>
              <small>Expires {when(data.checkout.expires)} local</small>
              <button
                className="primary"
                onClick={() => run("confirm", { id: data.checkout?.id })}
              >
                Confirm test checkout
              </button>
              <button onClick={() => run("cancel", { id: data.checkout?.id })}>
                Cancel checkout
              </button>
            </div>
          ) : (
            <button onClick={() => run("checkout", { tier: next })}>
              Start test checkout
            </button>
          )}
        </>
      )}
      {manager && (
        <>
          <h2>
            Read-only API keys · {data.keys.length} / {data.limits.keys}
          </h2>
          <p>
            Use a bearer token with GET{" "}
            <code>/v1/operations/data/{space.id}/</code> followed by its scope.
            Only the API server accepts these keys.
          </p>
          {owner && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run("issue", {
                  scope: new FormData(e.currentTarget).get("scope"),
                });
              }}
            >
              <select aria-label="Key scope" name="scope">
                <option value="usage">usage · Plan and counters</option>
                <option value="backtests">backtests · Job status</option>
              </select>
              <button className="primary">Issue key</button>
            </form>
          )}
          {secret && (
            <section>
              <strong>Copy this key now. It is shown once.</strong>
              <p>
                <code>{secret}</code>
              </p>
              <button onClick={() => setSecret("")}>Hide key</button>
            </section>
          )}
          {data.keys.map((k) => (
            <div className="line" key={k.id}>
              <span>
                {k.scope} · {k.id.slice(0, 8)}
              </span>
              <small>
                {k.calls} calls ·{" "}
                {k.last_used ? when(k.last_used) + " local" : "Unused"}
              </small>
              {owner && (
                <button
                  onClick={() => {
                    if (
                      confirm("Replace this key and invalidate the old token?")
                    )
                      void run("rotate", { id: k.id });
                  }}
                >
                  Rotate
                </button>
              )}
              <button
                onClick={() => {
                  if (confirm("Revoke this API key immediately?"))
                    void run("revoke", { id: k.id });
                }}
              >
                Revoke key
              </button>
            </div>
          ))}
          <details>
            <summary>Workspace activity · Processed events</summary>
            {!data.activity.length && <p>No events processed yet.</p>}
            {data.activity.map((r) => (
              <div className="line" key={r.kind}>
                <strong>{r.kind}</strong>
                <span>
                  {r.total} · Last {when(r.latest)} local
                </span>
              </div>
            ))}
          </details>
          <details>
            <summary>Workspace audit · Latest 60 events</summary>
            <div className="scroll" style={{ maxHeight: 320 }}>
              <table>
                <thead>
                  <tr>
                    <th>Local time</th>
                    <th>Action</th>
                    <th>Actor ID</th>
                    <th>Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history.map((row) => (
                    <tr key={row.id}>
                      <td>{when(row.created_at)}</td>
                      <td>{row.action}</td>
                      <td>{row.actor}</td>
                      <td>{row.reference?.slice(0, 8) ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      {data.operator && <a href="#Operations">Platform usage report</a>}
      <h2>Privacy</h2>
      <p>
        Export your profile, workspace memberships, key metadata, accessible
        research contributions, paper events and activity as JSON. Store this
        file privately.
      </p>
      <button onClick={() => run("export")}>Export my data</button>
      <details open={requested}>
        <summary>Delete account</summary>
        <p>
          Transfer ownership of teams and cancel open paper orders first.
          Deletion permanently removes login credentials, personal notebooks,
          files, watches and inbox data. Shared research, simulation history and
          audit records remain under a deleted user ID. Local mail and
          downloaded copies remain on disk.
        </p>
        {handles ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run("requestClosure", {
                password: new FormData(e.currentTarget).get("password"),
              });
              e.currentTarget.reset();
            }}
          >
            <input
              type="password"
              name="password"
              placeholder="Current password"
              required
            />
            <button>Verify password</button>
          </form>
        ) : (
          <button onClick={() => run("requestClosure")}>
            Request deletion code
          </button>
        )}
        {requested && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (confirm("Permanently delete your account?"))
                void run("close", {
                  code,
                  confirm: new FormData(e.currentTarget).get("confirm"),
                });
            }}
          >
            <input
              type={handles ? "hidden" : "password"}
              required
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-label="Deletion code"
              placeholder="Code from your inbox"
            />
            <input
              required
              pattern="DELETE"
              name="confirm"
              aria-label="Confirm account deletion"
              placeholder="Type DELETE"
            />
            <button>Delete permanently</button>
          </form>
        )}
      </details>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </fieldset>
  );
}
