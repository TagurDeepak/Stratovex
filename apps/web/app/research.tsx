import { useEffect, useState, useRef, useCallback } from "react";
import * as Y from "yjs";
import {
  MessageSquare,
  FileText,
  Paperclip,
  ListChecks,
  History,
  Search,
} from "lucide-react";

type Space = { id: string; name: string };
type Entry = {
  seq: string;
  kind: string;
  body: string;
  email: string;
  created: string;
  done: boolean;
  target: string;
};
type Run = {
  id: string;
  name: string;
  version: number;
  created_at: string;
  metrics: Record<string, number | null>;
};
type Data = {
  projects: Space[];
  project?: string;
  members: { id: string; email: string; online: boolean }[];
  entries: Entry[];
  snapshot?: string;
  writable: boolean;
  runs: Run[];
};
type Hit = {
  seq: string;
  kind: string;
  snippet: string;
  project: string;
  name: string;
};
type Send = (action: string, fields: object) => Promise<boolean>;
const tabs = [
  ["message", "Chat", MessageSquare],
  ["comment", "Comments", FileText],
  ["task", "Tasks", ListChecks],
  ["file", "Files", Paperclip],
  ["revision", "History", History],
] as const;
const encode = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
const decode = (data: string) =>
  Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
const when = (date: string) => new Date(date).toLocaleString();
class AccessError extends Error {}
async function api(body: object, path = "research") {
  const response = await fetch("/api/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Stratovex": "1",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401 || response.status === 403)
    throw new AccessError(
      "Access unavailable. Check your workspace membership and sign in again.",
    );
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw Error(data?.message ?? "Research service unavailable");
  return data;
}
function Compare({ runs }: { runs: Run[] }) {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const a = runs.find((r) => r.id === left) ?? runs[0],
    b = runs.find((r) => r.id === right) ?? runs[1];
  if (!b)
    return <p>Complete two backtests in this workspace to compare results.</p>;
  return (
    <details>
      <summary>Compare experiments</summary>
      <div className="line">
        {[a, b].map((run, i) => (
          <select
            key={i}
            aria-label={"Experiment " + (i + 1)}
            value={run.id}
            onChange={(e) => (i ? setRight : setLeft)(e.target.value)}
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} v{r.version} · {when(r.created_at)}
              </option>
            ))}
          </select>
        ))}
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              <th>Experiment 1</th>
              <th>Experiment 2</th>
            </tr>
          </thead>
          <tbody>
            {Object.keys(a.metrics).map((k) => (
              <tr key={k}>
                <td>{k}</td>
                <td>{a.metrics[k] ?? "—"}</td>
                <td>{b.metrics[k] ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
function Notebook({
  workspace,
  data,
  send,
  dirtyRef,
}: {
  workspace: string;
  data: Data;
  send: Send;
  dirtyRef: React.RefObject<boolean>;
}) {
  const [doc] = useState(() => new Y.Doc());
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [changed, setChanged] = useState(false);
  const [tab, setTab] = useState("message");
  const [older, setOlder] = useState<{ cursor: string; rows: Entry[] }>();
  const [body, setBody] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const note = doc.getText("note");
  useEffect(() => {
    const update = () => setText(note.toString());
    note.observe(update);
    if (data.snapshot) Y.applyUpdate(doc, decode(data.snapshot));
    return () => note.unobserve(update);
  }, [data.snapshot, doc, note]);
  function edit(next: string) {
    const prev = note.toString();
    let start = 0,
      end = 0;
    while (
      start < Math.min(prev.length, next.length) &&
      prev[start] === next[start]
    )
      start++;
    while (
      end < Math.min(prev.length, next.length) - start &&
      prev[prev.length - 1 - end] === next[next.length - 1 - end]
    )
      end++;
    doc.transact(() => {
      note.delete(start, prev.length - end - start);
      note.insert(start, next.slice(start, next.length - end));
    });
    dirtyRef.current = true;
    setChanged(true);
  }
  async function save() {
    setSaving(true);
    if (await send("revision", { data: encode(Y.encodeStateAsUpdate(doc)) })) {
      dirtyRef.current = false;
      setChanged(false);
    }
    setSaving(false);
  }
  const current = data.entries.filter((r) => r.kind === tab);
  const cursor = tab + current[0]?.seq;
  const extra = older?.cursor === cursor ? older.rows : [];
  const rows = [...current, ...extra];
  async function more() {
    try {
      const result = await api({
        action: "history",
        workspace,
        project: data.project,
        kind: tab,
        before: rows.at(-1)?.seq,
      });
      if (!result.length) setError("Beginning of history");
      else setOlder({ cursor, rows: [...extra, ...result] });
    } catch {
      setError("History unavailable");
    }
  }
  async function upload(file: File) {
    if (file.size > 65536) {
      setError("Maximum file size is 64 KiB");
      return;
    }
    setBusy(true);
    try {
      await send("file", {
        body: file.name,
        data: encode(new Uint8Array(await file.arrayBuffer())),
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="researchGrid">
      <article>
        <div className="line">
          <h2>Shared notebook</h2>
          <small>
            {changed
              ? "Unsaved changes"
              : data.snapshot
                ? "Saved revision"
                : "No revisions yet"}
          </small>
        </div>
        <textarea
          aria-label="Shared notebook"
          readOnly={!data.writable || saving}
          maxLength={16000}
          placeholder="Record a hypothesis, methods and findings…"
          value={text}
          onChange={(e) => edit(e.target.value)}
        />
        <div className="line">
          {data.writable && (
            <button
              className="primary"
              disabled={!changed || saving}
              onClick={save}
            >
              {saving ? "Saving…" : "Save revision"}
            </button>
          )}
          <small>{text.length} / 16,000 · Edits merge on save</small>
        </div>
        <Compare runs={data.runs} />
      </article>
      <article>
        <div className="line">
          {tabs.map(([key, label, Icon]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => {
                setTab(key);
                setOlder(undefined);
                setError("");
                setBody("");
                setTarget("");
              }}
            >
              <Icon size={15} />
              {label}
            </button>
          ))}
        </div>
        {tab === "file" && (
          <>
            <p>
              UTF-8 TXT or simple CSV · 64 KiB per file · 5 MiB per workspace
            </p>
            {data.writable && (
              <input
                aria-label="Upload file"
                type="file"
                disabled={busy}
                accept=".txt,.csv"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                  e.target.value = "";
                }}
              />
            )}
          </>
        )}
        {data.writable && ["message", "comment", "task"].includes(tab) && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              if (await send(tab, { body, target })) {
                setBody("");
                setTarget("");
              }
              setBusy(false);
            }}
          >
            <input
              required
              disabled={busy}
              aria-label={tab}
              maxLength={2000}
              placeholder={
                tab === "comment"
                  ? "Comment on the notebook…"
                  : tab === "task"
                    ? "Describe a task…"
                    : "Message the team…"
              }
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <select
              aria-label={tab === "task" ? "Assignee" : "Mention"}
              required={tab === "task"}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">
                {tab === "task" ? "Assign to…" : "@ Mention"}
              </option>
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.email}
                </option>
              ))}
            </select>
            <button className="primary" disabled={busy}>
              {tab === "message"
                ? "Send"
                : tab === "task"
                  ? "Assign"
                  : "Post comment"}
            </button>
          </form>
        )}
        {error && <p role="status">{error}</p>}
        <div className="researchFeed">
          {!rows.length && (
            <p>
              No {tabs.find((t) => t[0] === tab)?.[1].toLowerCase()} activity
              yet.
            </p>
          )}
          {rows.map((r) => (
            <section key={r.seq}>
              <small>
                {r.email} · {when(r.created)} local
              </small>
              {r.target && (
                <div className="up">
                  @
                  {data.members.find((m) => m.id === r.target)?.email ??
                    "Former member"}
                </div>
              )}
              {tab === "revision" ? (
                <details>
                  <summary>Revision #{r.seq}</summary>
                  <p>{r.body}</p>
                  {data.writable && (
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            "Replace your draft with this revision? Save to share it.",
                          )
                        )
                          edit(r.body);
                      }}
                    >
                      Restore as draft
                    </button>
                  )}
                </details>
              ) : tab === "file" ? (
                <button onClick={() => send("ticket", { seq: r.seq })}>
                  Download {r.body}
                </button>
              ) : (
                <p>{r.body}</p>
              )}
              {tab === "task" && (
                <label>
                  <input
                    type="checkbox"
                    checked={r.done}
                    disabled={!data.writable}
                    onChange={() =>
                      send("complete", { seq: r.seq, done: !r.done })
                    }
                  />{" "}
                  Completed
                </label>
              )}
            </section>
          ))}
          {rows.length >= 30 && (
            <button onClick={more}>Load older entries</button>
          )}
        </div>
      </article>
    </div>
  );
}
export function Research() {
  const [space, setSpace] = useState<Space>();
  const [data, setData] = useState<Data>();
  const [status, setStatus] = useState("Opening workspace…");
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [hits, setHits] = useState<Hit[]>();
  const [name, setName] = useState("");
  const project = useRef<string | undefined>(undefined);
  const dirtyRef = useRef(false);
  const seq = useRef(0);
  const refresh = useCallback(async (workspace: string) => {
    const id = ++seq.current;
    try {
      const result: Data = await api({
        action: "read",
        workspace,
        project: project.current,
      });
      if (id !== seq.current) return;
      project.current = result.project;
      setData(result);
      setStatus("");
    } catch (e) {
      if (id !== seq.current) return;
      if (e instanceof AccessError) {
        setData(undefined);
        setHits(undefined);
        setSpace(undefined);
        setStatus(e.message);
      } else setStatus("Connection interrupted · Retrying…");
    }
  }, []);
  useEffect(() => {
    let active = true;
    api({ action: "list" }, "workspaces")
      .then((spaces: Space[]) => {
        if (!active) return;
        const selected =
          spaces.find((s) => s.id === localStorage.getItem("workspace")) ??
          spaces[0];
        if (!selected) {
          setStatus("Create or select a workspace to begin.");
          return;
        }
        localStorage.setItem("workspace", selected.id);
        setSpace(selected);
      })
      .catch(() => {
        if (active)
          setStatus("Sign in and choose a workspace to open Team Research.");
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!space) return;
    const id = space.id;
    let stopped = false,
      socket: WebSocket,
      timer: ReturnType<typeof setTimeout>;
    function connect() {
      const url = new URL(
        process.env.NEXT_PUBLIC_MARKET_SOCKET ||
          (location.protocol === "https:"
            ? "wss://" + location.host + "/v1/markets/stream"
            : "ws://127.0.0.1:4000/v1/markets/stream"),
      );
      url.pathname = "/v1/research/stream";
      url.searchParams.set("workspace", id);
      socket = new WebSocket(url);
      socket.onmessage = () => {
        setConnected(true);
        void refresh(id);
      };
      socket.onclose = () => {
        if (!stopped) {
          setConnected(false);
          void refresh(id);
          timer = setTimeout(connect, 4000);
        }
      };
    }
    void refresh(id);
    connect();
    const poll = setInterval(() => void refresh(id), 8000);
    function warn(e: BeforeUnloadEvent) {
      if (dirtyRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", warn);
    function guard() {
      if (
        dirtyRef.current &&
        location.hash !== "#Team%20Research" &&
        !confirm("Leave Team Research and discard your draft?")
      ) {
        history.replaceState(null, "", "#Team%20Research");
      }
    }
    window.addEventListener("hashchange", guard, true);
    return () => {
      stopped = true;
      socket.close();
      clearInterval(poll);
      clearTimeout(timer);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("hashchange", guard, true);
    };
  }, [space, refresh]);
  function select(id: string) {
    if (dirtyRef.current && !confirm("Discard unsaved notebook changes?"))
      return;
    dirtyRef.current = false;
    project.current = id;
    setData(undefined);
    setHits(undefined);
    void refresh(space!.id);
  }
  async function send(action: string, fields: object) {
    setError("");
    try {
      const result = await api({
        workspace: space?.id,
        project: project.current,
        action,
        ...fields,
      });
      if (action === "ticket") {
        window.location.assign(result.url);
        return true;
      }
      if (action === "search") {
        setHits(result);
        return true;
      }
      if (action === "create") {
        setName("");
        select(result.id);
      } else await refresh(space!.id);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
      if (e instanceof AccessError && space) void refresh(space.id);
      return false;
    }
  }
  return (
    <div className="account research">
      <article>
        <div className="line">
          <h2>{space?.name ?? "Team Research"}</h2>
          <a href="#Workspace">Switch workspace</a>
          {data && (
            <small className={connected ? "up" : ""}>
              {connected ? "Live" : "Reconnecting · polling"} ·{" "}
              {data.writable ? "Can edit" : "Viewer"}
            </small>
          )}
        </div>
        {status && <p role="status">{status}</p>}
        {error && <p role="alert">{error}</p>}
        {data && (
          <>
            <details>
              <summary>
                {data.members.filter((m) => m.online).length} online ·{" "}
                {data.members.length} members
              </summary>
              {data.members.map((m) => (
                <p key={m.id}>
                  {m.online ? "●" : "○"} {m.email}
                </p>
              ))}
            </details>
            <div className="line">
              {data.projects.length > 0 && (
                <select
                  aria-label="Project"
                  value={data.project}
                  onChange={(e) => select(e.target.value)}
                >
                  {data.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
              {data.writable && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send("create", { name });
                  }}
                >
                  <input
                    required
                    maxLength={80}
                    placeholder="New project name"
                    aria-label="Project name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <button className="primary">Create project</button>
                </form>
              )}
            </div>
            {!data.project && (
              <p>
                No projects yet. Each project includes a shared notebook,
                discussion and files.
              </p>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send("search", {
                  query: new FormData(e.currentTarget).get("query"),
                });
              }}
            >
              <input
                name="query"
                maxLength={100}
                required
                aria-label="Search research"
                placeholder="Search messages, notes, tasks and filenames…"
              />
              <button>
                <Search size={15} />
                Search research
              </button>
            </form>
            {hits && (
              <div className="researchFeed">
                <button onClick={() => setHits(undefined)}>
                  Close results
                </button>
                {!hits.length && <p>No matching entries.</p>}
                {hits.map((h) => (
                  <button key={h.seq} onClick={() => select(h.project)}>
                    {h.name} · {h.kind} #{h.seq} · {h.snippet}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </article>
      {space && data?.project && (
        <Notebook
          workspace={space.id}
          key={data.project}
          data={data}
          send={send}
          dirtyRef={dirtyRef}
        />
      )}
    </div>
  );
}
