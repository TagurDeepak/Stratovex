import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpException,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  StreamableFile,
  UnauthorizedException,
} from "@nestjs/common";
import type { IncomingMessage, Server } from "node:http";
import { Worker } from "node:worker_threads";
import { WebSocketServer, type WebSocket } from "ws";
import { fromNodeHeaders } from "better-auth/node";
import { allowedAccount, identity, pool, origin } from "./identity.js";
import type { PoolClient } from "pg";

function invalid(): never {
  throw new BadRequestException("Invalid research input or quota exceeded");
}
function deny(): never {
  throw new ForbiddenException("Workspace or resource unavailable");
}
function uuid(v: unknown) {
  if (
    typeof v !== "string" ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
  )
    invalid();
  return v;
}
function clean(value: unknown, max: number) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    value.includes("\0")
  )
    invalid();
  return value.trim();
}
async function user(req: IncomingMessage) {
  if (!process.env.DATABASE_URL)
    throw new ServiceUnavailableException("Configure PostgreSQL");
  const session = await identity().api.getSession({
    headers: fromNodeHeaders(req.headers),
  });
  if (!session || !allowedAccount(session.user)) throw new UnauthorizedException();
  return session.user.id;
}
async function decode(workerData: object) {
  const worker = new Worker(new URL("./research-worker.js", import.meta.url), {
    workerData,
    resourceLimits: { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 8 },
  });
  try {
    const result = await new Promise<{
      content?: Uint8Array;
      snapshot?: Uint8Array;
      body?: string;
    } | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 2500);
      worker.once("message", (data) => {
        clearTimeout(timer);
        resolve(data);
      });
      worker.once("error", () => {
        clearTimeout(timer);
        resolve(null);
      });
    });
    if (!result) invalid();
    return result;
  } finally {
    await worker.terminate();
  }
}
const membership = `SELECT CASE WHEN owner_id=$2 THEN 'owner' ELSE (SELECT role FROM membership WHERE workspace_id=w.id AND user_id=$2) END role FROM workspace w WHERE id=$1`;
const columns = "e.seq,e.kind,e.body,e.created,e.done,e.target,u.email";
const source = ' FROM research_entry e JOIN "user" u ON u.id=e.actor ';
@Controller("research")
export class Research {
  private rates = new Map<string, number>();
  private windowStart = Date.now();
  private limit(actor: string, upload: boolean) {
    if (Date.now() - this.windowStart >= 60000) {
      this.rates.clear();
      this.windowStart = Date.now();
    }
    const key = (upload ? "file:" : "api:") + actor;
    const count = (this.rates.get(key) ?? 0) + 1;
    if (count > (upload ? 12 : 180))
      throw new HttpException(
        "Research limit reached. Retry in a minute.",
        429,
      );
    this.rates.set(key, count);
  }
  private peers = new Map<WebSocket, { workspace: string; actor: string }>();
  private sockets = new WebSocketServer({ noServer: true, maxPayload: 128 });
  attach(server: Server) {
    server.on("upgrade", (req, socket, head) => {
      if (req.url?.split("?")[0] !== "/v1/research/stream") return;
      if (req.headers.origin !== origin || this.sockets.clients.size >= 250) {
        socket.destroy();
        return;
      }
      this.sockets.handleUpgrade(req, socket, head, (ws) => {
        ws.on("error", () => ws.terminate());
        ws.on("message", () => ws.close(1008));
        let alive = true,
          busy = false;
        ws.on("pong", () => {
          alive = true;
        });
        const verify = async () => {
          if (busy || !alive || ws.bufferedAmount > 4096) {
            ws.terminate();
            return;
          }
          busy = true;
          try {
            const workspace = uuid(
              new URL(req.url!, "http://localhost").searchParams.get(
                "workspace",
              ),
            );
            const actor = await user(req);
            if (
              !(await pool.query(membership, [workspace, actor])).rows[0]?.role
            )
              deny();
            if (ws.readyState !== 1) return;
            if (!this.peers.has(ws)) {
              this.peers.set(ws, { workspace, actor });
              this.notify(workspace);
            }
            alive = false;
            ws.ping();
          } catch {
            ws.close(1008);
          } finally {
            busy = false;
          }
        };
        const timer = setInterval(verify, 5000);
        ws.on("close", () => {
          clearInterval(timer);
          const peer = this.peers.get(ws);
          this.peers.delete(ws);
          if (peer) this.notify(peer.workspace);
        });
        void verify();
      });
    });
  }
  onModuleDestroy() {
    for (const client of this.sockets.clients) client.terminate();
    this.sockets.close();
  }
  private notify(workspace: string) {
    void this.refreshMembers(workspace).catch(() =>
      console.warn("Research refresh delayed"),
    );
  }
  private async refreshMembers(workspace: string) {
    const allowed = new Set(
      (
        await pool.query(
          "SELECT owner_id actor FROM workspace WHERE id=$1 UNION SELECT user_id FROM membership WHERE workspace_id=$1",
          [workspace],
        )
      ).rows.map((m) => m.actor),
    );
    for (const [ws, peer] of this.peers)
      if (
        peer.workspace === workspace &&
        allowed.has(peer.actor) &&
        ws.readyState === 1 &&
        ws.bufferedAmount < 4096
      )
        ws.send("refresh");
  }
  @Get("files/:token")
  @Header("Cache-Control", "private, no-store")
  @Header("X-Content-Type-Options", "nosniff")
  async download(@Req() req: IncomingMessage, @Param("token") token: string) {
    const actor = await user(req);
    const file = (
      await pool.query(
        `DELETE FROM research_ticket t USING research_entry e,research_project p,workspace w
WHERE t.token=$1 AND t.actor=$2 AND t.expires>now() AND e.seq=t.entry AND p.id=e.project AND w.id=p.workspace_id AND
(w.owner_id=$2 OR EXISTS(SELECT 1 FROM membership WHERE workspace_id=w.id AND user_id=$2)) RETURNING e.body,e.content`,
        [uuid(token), actor],
      )
    ).rows[0];
    if (!file) deny();
    return new StreamableFile(file.content, {
      type: "application/octet-stream",
      disposition: 'attachment; filename="' + file.body + '"',
    });
  }
  @Post()
  @Header("Cache-Control", "no-store")
  async execute(
    @Req() req: IncomingMessage,
    @Body() input: Record<string, unknown>,
  ) {
    if (req.headers.origin !== origin || req.headers["x-stratovex"] !== "1")
      deny();
    const actor = await user(req);
    const workspace = uuid(input?.workspace);
    this.limit(actor, input.action === "file");
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const role = (
        await db.query(membership + " FOR UPDATE", [workspace, actor])
      ).rows[0]?.role;
      if (!role) deny();
      const result = await this.handle(
        db,
        workspace,
        actor,
        role,
        input,
        req.headers["idempotency-key"],
      );
      await db.query("COMMIT");
      if (
        !["read", "search", "ticket", "history"].includes(String(input.action))
      )
        this.notify(workspace);
      return result;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
  private async handle(
    db: PoolClient,
    workspace: string,
    actor: string,
    role: string,
    input: Record<string, unknown>,
    key: unknown,
  ) {
    const { action } = input;
    const writable = role !== "viewer";
    if (action === "search") {
      const query = clean(input.query, 100);
      return (
        await db.query(
          `SELECT e.seq,e.kind,p.name,p.id AS project,left(ts_headline('simple',e.body,plainto_tsquery('simple',$2),'StartSel=[, StopSel=], MaxFragments=1'),220) AS snippet FROM research_entry e JOIN research_project p ON p.id=e.project WHERE p.workspace_id=$1 AND to_tsvector('simple',e.body) @@ plainto_tsquery('simple',$2) ORDER BY e.seq DESC LIMIT 40`,
          [workspace, query],
        )
      ).rows;
    }
    if (action === "create") {
      if (!writable) deny();
      const name = clean(input.name, 80);
      if (
        (
          await db.query(
            "SELECT count(*)::int n FROM research_project WHERE workspace_id=$1",
            [workspace],
          )
        ).rows[0].n >= 50
      )
        invalid();
      const project = (
        await db.query(
          "INSERT INTO research_project(workspace_id,name) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id",
          [workspace, name],
        )
      ).rows[0];
      if (!project)
        throw new BadRequestException("Project name already exists");
      return project;
    }
    const projects = (
      await db.query(
        "SELECT id,name FROM research_project WHERE workspace_id=$1 ORDER BY created",
        [workspace],
      )
    ).rows;
    const project = input.project ?? projects[0]?.id;
    if (project && !projects.some((p) => p.id === project)) deny();
    const members = (
      await db.query(
        `SELECT id,email FROM "user" WHERE id IN (SELECT owner_id FROM workspace WHERE id=$1 UNION SELECT user_id FROM membership WHERE workspace_id=$1)`,
        [workspace],
      )
    ).rows.map((m) => ({
      ...m,
      online: [...this.peers.values()].some(
        (p) => p.workspace === workspace && p.actor === m.id,
      ),
    }));
    const latest = async () =>
      (
        await db.query(
          "SELECT seq,snapshot,body FROM research_entry WHERE project=$1 AND kind='revision' ORDER BY seq DESC LIMIT 1",
          [project],
        )
      ).rows[0];
    if (action === "read") {
      const revision = await latest();
      const entries = project
        ? (
            await db.query(
              `SELECT * FROM unnest(ARRAY['message','task','file','comment','revision']) k CROSS JOIN LATERAL (SELECT ${columns} ${source} WHERE project=$1 AND kind=k ORDER BY seq DESC LIMIT 30) recent ORDER BY seq DESC`,
              [project],
            )
          ).rows
        : [];
      const runs = (
        await db.query(
          `SELECT r.id,s.name,s.version,r.created_at,r.report->'metrics' metrics FROM backtest_run r JOIN strategy_version s ON s.id=r.strategy_id WHERE r.workspace_id=$1 AND r.state='succeeded' ORDER BY r.created_at DESC LIMIT 20`,
          [workspace],
        )
      ).rows;
      return {
        projects,
        project,
        members,
        writable,
        entries,
        runs,
        snapshot: revision?.snapshot.toString("base64"),
      };
    }
    if (!project) deny();
    if (action === "history") {
      return (
        await db.query(
          `SELECT ${columns} ${source} WHERE project=$1 AND kind=$2 AND seq<$3 ORDER BY seq DESC LIMIT 30`,
          [project, clean(input.kind, 12), sequence(input.before)],
        )
      ).rows;
    }
    if (action === "ticket") {
      await db.query("DELETE FROM research_ticket WHERE expires<=now()");
      const ticket = (
        await db.query(
          `INSERT INTO research_ticket(actor,entry) SELECT $1,seq FROM research_entry WHERE project=$2 AND seq=$3 AND kind='file' RETURNING token`,
          [actor, project, sequence(input.seq)],
        )
      ).rows[0];
      if (!ticket) deny();
      return { url: "/api/research/files/" + ticket.token };
    }
    if (!writable) deny();
    if (action === "complete" && typeof input.done === "boolean") {
      if (
        !(
          await db.query(
            "UPDATE research_entry SET done=$3 WHERE project=$1 AND seq=$2 AND kind='task'",
            [project, sequence(input.seq), input.done],
          )
        ).rowCount
      )
        deny();
      return { ok: true };
    }
    if (
      typeof action !== "string" ||
      !["revision", "message", "comment", "task", "file"].includes(action)
    )
      invalid();
    const request = uuid(key);
    const replay = (
      await db.query(
        "SELECT seq FROM research_entry WHERE project=$1 AND actor=$2 AND request=$3",
        [project, actor, request],
      )
    ).rows[0];
    if (replay) return replay;
    let body = action === "revision" ? "" : clean(input.body, 2000);
    const target = input.target || null;
    if ((action === "task" || target) && !members.some((m) => m.id === target))
      invalid();
    let snapshot, content;
    if (action === "revision" || action === "file") {
      const previous =
        action === "revision" ? (await latest())?.snapshot : undefined;
      const decoded = await decode({
        kind: action,
        body,
        data: input.data,
        previous,
      });
      snapshot = decoded.snapshot;
      content = decoded.content;
      body = decoded.body ?? body;
      if (content) {
        const used = (
          await db.query(
            "SELECT coalesce(sum(length(content)),0) bytes FROM research_entry e JOIN research_project p ON e.project=p.id WHERE workspace_id=$1 AND kind='file'",
            [workspace],
          )
        ).rows[0].bytes;
        if (Number(used) + content.length > 5242880) invalid();
      }
    }
    return (
      await db.query(
        "INSERT INTO research_entry(project,actor,request,kind,body,target,snapshot,content) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING seq",
        [project, actor, request, action, body, target, snapshot, content],
      )
    ).rows[0];
  }
}
function sequence(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,18}$/.test(value)) invalid();
  return value;
}
