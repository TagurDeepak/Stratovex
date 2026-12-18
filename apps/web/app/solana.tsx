import { useState, useEffect, useRef } from "react";
type Row = {
  signature: string;
  slot: number | string;
  status: string;
  failed: boolean;
  alerted_at?: string;
  read_at?: string;
};
type Snapshot = {
  slot: number;
  owner: string;
  lamports: string;
  tokens: { mint: string; amount: string }[];
  activity: Row[];
};
type Tx = Row & { accounts: string[]; programs: string[]; fee: number };
type Watch = {
  id: string;
  address: string;
  checked: string;
  error: string;
  alerts: boolean;
  backfilling: boolean;
  unread: number;
  events: Row[];
};
type Space = { id: string; name: string };
async function api(body: object, path = "solana") {
  const response = await fetch("/api/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Stratovex": "1",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw Error(data?.message ?? "Service unavailable");
  return data;
}
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Lookup unavailable";

function Activity({
  rows,
  open,
}: {
  rows: Row[];
  open: (signature: string) => void;
}) {
  if (!rows.length) return <p>No activity found.</p>;
  return (
    <div className="scroll" style={{ maxHeight: 320 }}>
      <table>
        <thead>
          <tr>
            <th>Signature</th>
            <th>Slot</th>
            <th>Finality</th>
            <th>Result</th>
            <th>Alert</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.signature}>
              <td>
                {r.status === "finalized" ? (
                  <button title={r.signature} onClick={() => open(r.signature)}>
                    …{r.signature.slice(-10)}
                  </button>
                ) : (
                  "…" + r.signature.slice(-10)
                )}
              </td>
              <td>{r.slot}</td>
              <td className={r.status === "finalized" ? "up" : ""}>
                {r.status}
              </td>
              <td>
                {r.status === "unresolved"
                  ? "Unknown"
                  : r.failed
                    ? "Failed"
                    : "Success"}
              </td>
              <td>{r.alerted_at ? (r.read_at ? "Read" : "New") : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Watches({
  address,
  open,
}: {
  address: string;
  open: (s: string) => void;
}) {
  const [space, setSpace] = useState<Space>();
  const [list, setList] = useState<{ watches: Watch[]; writable: boolean }>();
  const [pollError, setPollError] = useState("");
  const [error, setError] = useState("");
  const version = useRef(0);
  useEffect(() => {
    let active = true;
    async function load() {
      const spaces: Space[] = await api({ action: "list" }, "workspaces");
      if (active)
        setSpace(
          spaces.find((s) => s.id === localStorage.getItem("workspace")) ??
            spaces[0],
        );
    }
    load().catch(() => {
      if (active)
        setError(
          "Sign in with a verified account and select a workspace to save watches.",
        );
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!space) return;
    let active = true;
    async function poll() {
      const seq = version.current;
      try {
        const result = await api({ workspace: space!.id, action: "list" });
        if (active && seq === version.current) {
          setList(result);
          setPollError("");
        }
      } catch (e) {
        if (active && seq === version.current) {
          setList(undefined);
          setPollError(message(e));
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
  async function change(action: string, fields: object) {
    const seq = ++version.current;
    setError("");
    try {
      const data = await api({ workspace: space?.id, action, ...fields });
      if (seq === version.current) setList(data);
    } catch (e) {
      setError(message(e));
    } finally {
      if (seq === version.current) version.current++;
    }
  }
  return (
    <article>
      <h2>Watchlist & alerts {space && "· " + space.name}</h2>
      {!space && <a href="#Workspace">Open Workspace</a>}
      {pollError && <p role="alert">{pollError}</p>}
      {error && <p role="status">{error}</p>}
      {list && (
        <>
          <p>
            Shared across this workspace. New finalized transactions trigger
            alerts after the first scan. Confirmed activity may change.
          </p>
          {list.writable ? (
            <button
              className="primary"
              disabled={
                !address || list.watches.some((w) => w.address === address)
              }
              onClick={() => change("watch", { address })}
            >
              Watch account
            </button>
          ) : (
            <p>Viewer access</p>
          )}
          {!list.watches.length && <p>No accounts watched yet.</p>}
          {list.watches.map((w) => (
            <section key={w.id}>
              <h3>{w.address}</h3>
              <p role="status">
                {w.unread} unread · {w.alerts ? "Alerts on" : "Muted"} ·{" "}
                {w.checked
                  ? "Checked " + new Date(w.checked).toLocaleString()
                  : "Waiting for first scan"}{" "}
                {w.backfilling && "· Backfilling"}
              </p>
              {w.error && <p role="alert">{w.error}</p>}
              {list.writable && (
                <div className="line">
                  <button
                    disabled={!w.unread}
                    onClick={() => change("ack", { id: w.id })}
                  >
                    Mark all read
                  </button>
                  <button
                    onClick={() =>
                      change("alerts", { id: w.id, enabled: !w.alerts })
                    }
                  >
                    {w.alerts ? "Mute" : "Enable alerts"}
                  </button>
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          "Remove this watch and its indexed history for everyone in the workspace?",
                        )
                      )
                        void change("remove", { id: w.id });
                    }}
                  >
                    Remove
                  </button>
                </div>
              )}
              <Activity rows={w.events} open={open} />
            </section>
          ))}
        </>
      )}
    </article>
  );
}

export function Solana() {
  const [mode, setMode] = useState("");
  const [input, setInput] = useState("");
  const [address, setAddress] = useState("");
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [tx, setTx] = useState<Tx>();
  const [signature, setSignature] = useState("");
  const [error, setError] = useState("");
  const [txError, setTxError] = useState("");
  const [loading, setLoading] = useState(false);
  const detail = useRef<HTMLElement>(null);
  const latest = useRef(0);
  async function lookup(key: string) {
    setLoading(true);
    setSnapshot(undefined);
    setAddress("");
    setError("");
    try {
      const result = await api({ action: "account", address: key });
      setSnapshot(result);
      setAddress(key);
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    let active = true;
    api({ action: "info" })
      .then((info) => {
        if (!active) return;
        setMode(info.mode);
        setInput(info.sample);
        if (info.mode === "demo") void lookup(info.sample);
      })
      .catch((e) => setError(message(e)));
    return () => {
      active = false;
    };
  }, []);
  async function open(key: string) {
    const seq = ++latest.current;
    setSignature(key);
    setTx(undefined);
    setTxError("Loading transaction…");
    detail.current?.scrollIntoView({ block: "start" });
    try {
      const result = await api({ action: "transaction", signature: key });
      if (latest.current === seq) {
        setTx(result);
        setTxError("");
      }
    } catch (e) {
      if (latest.current === seq) setTxError(message(e));
    }
  }
  return (
    <div className="account">
      <article>
        <h2>Account explorer</h2>
        <p>
          {mode === "demo"
            ? "Offline demo · Fixed account snapshot with a simulated watch feed. Transaction details show the final outcome."
            : mode
              ? "Solana Devnet · Confirmed snapshot. Public queries are sent to the network."
              : "Connecting to the API…"}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void lookup(input.trim());
          }}
        >
          <input
            aria-label="Public address"
            required
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button disabled={!mode || loading} className="primary">
            {loading ? "Loading…" : "Inspect account"}
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
        {snapshot && (
          <>
            <strong>{address}</strong>
            <p>
              {snapshot.lamports} lamports · Slot {snapshot.slot}
            </p>
            <p>Owner · {snapshot.owner}</p>
            <details>
              <summary>Token accounts ({snapshot.tokens.length})</summary>
              <div className="scroll" style={{ maxHeight: 260 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Mint</th>
                      <th>Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.tokens.map((t, i) => (
                      <tr key={i}>
                        <td>{t.mint}</td>
                        <td>{t.amount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            <h2>Recent activity</h2>
            <Activity rows={snapshot.activity} open={open} />
          </>
        )}
      </article>
      {mode && <Watches address={address} open={open} />}
      <article ref={detail}>
        <h2>Finalized transaction</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void open(signature.trim());
          }}
        >
          <input
            aria-label="Transaction signature"
            placeholder="Public transaction signature"
            required
            value={signature}
            onChange={(e) => setSignature(e.target.value)}
          />
          <button disabled={!mode}>Inspect transaction</button>
        </form>
        {txError && <p role="status">{txError}</p>}
        {tx && (
          <>
            <strong>{tx.signature}</strong>
            <p>
              {tx.failed ? "Failed" : "Success"} · Slot {tx.slot} · Fee {tx.fee}{" "}
              lamports
            </p>
            <p>Programs · {tx.programs.join(", ")}</p>
            <details>
              <summary>Accounts ({tx.accounts.length})</summary>
              {tx.accounts.map((a) => (
                <p key={a}>{a}</p>
              ))}
            </details>
          </>
        )}
      </article>
    </div>
  );
}
