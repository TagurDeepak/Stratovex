import { checkRun } from "./workflow-guard.js";
import { consume } from "./quotas.js";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Header,
  Injectable,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { IncomingMessage } from "node:http";
import { fromNodeHeaders } from "better-auth/node";
import { allowedAccount, identity, origin, pool } from "./identity.js";
import { synthetic } from "./markets.js";
import { Query, Sse } from "@nestjs/common";
import { timer, exhaustMap, distinctUntilChanged, takeWhile } from "rxjs";

const program = fileURLToPath(
  new URL("../../../services/quant-worker/backtest.py", import.meta.url),
);
const engine = async () =>
  createHash("sha256")
    .update(await readFile(program))
    .digest("hex");
const validId = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);

function simulate(input: object, signal: AbortSignal) {
  return new Promise<object>((resolve, reject) => {
    const child = execFile(
      process.env.STRATEGY_PYTHON || "python",
      ["-I", "-B", program],
      {
        signal,
        timeout: 10000,
        maxBuffer: 1000000,
        windowsHide: true,
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
      },
      (error, out) => {
        if (error) return reject(error);
        try {
          resolve(JSON.parse(out));
        } catch (e) {
          reject(e);
        }
      },
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(JSON.stringify(input));
  });
}

@Injectable()
export class Queue {
  private timer?: NodeJS.Timeout;
  private active?: { id: string; controller: AbortController };
  private busy = false;
  onModuleInit() {
    if (process.env.DATABASE_URL)
      this.timer = setInterval(
        () =>
          void this.tick().catch(() =>
            console.error("Backtest queue unavailable"),
          ),
        750,
      );
  }
  onModuleDestroy() {
    clearInterval(this.timer);
    this.active?.controller.abort();
  }
  cancel(id: string) {
    if (this.active?.id === id) this.active.controller.abort();
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await pool.query(
        "UPDATE backtest_run SET state='failed',error='Worker interrupted',lease_until=NULL WHERE state='running' AND lease_until<now() AND attempt>=3",
      );
      const job = (
        await pool.query(`UPDATE backtest_run SET state='running',attempt=attempt+1,lease_until=now()+interval '30 seconds'
 WHERE id=(SELECT id FROM backtest_run WHERE state='waiting' OR (state='running' AND lease_until<now() AND attempt<3)
 ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`)
      ).rows[0];
      if (!job) return;
      const controller = new AbortController();
      this.active = { id: job.id, controller };
      let report = null,
        error = null;
      try {
        const strategy = (
          await pool.query(
            `SELECT config,signals FROM strategy_version s JOIN workspace w ON w.id=s.workspace_id
 LEFT JOIN membership m ON m.workspace_id=w.id AND m.user_id=$3 WHERE s.workspace_id=$1 AND s.id=$2 AND (w.owner_id=$3 OR m.role IN ('admin','researcher'))`,
            [job.workspace_id, job.strategy_id, job.actor],
          )
        ).rows[0];
        if (!strategy) error = "Workspace access revoked";
        else if (job.engine !== (await engine()))
          error = "Worker revision unavailable";
        else
          report = await simulate(
            {
              bars: job.bars,
              signals: strategy.signals,
              minutes: strategy.config.frequency,
              fee: job.fee,
              slip: job.slip,
            },
            controller.signal,
          );
      } catch {
        error = "Worker failed";
      }
      await pool.query(
        `UPDATE backtest_run SET state=$3,report=$4,error=$5,lease_until=NULL
 WHERE id=$1 AND attempt=$2 AND state='running'`,
        [job.id, job.attempt, report ? "succeeded" : "failed", report, error],
      );
    } finally {
      this.active = undefined;
      this.busy = false;
    }
  }
}

@Controller("backtests")
export class Backtests {
  constructor(private readonly queue: Queue) {}
  @Sse("progress")
  progress(
    @Req() req: IncomingMessage,
    @Query("workspace") workspace: string,
    @Query("id") id: string,
  ) {
    if (!process.env.DATABASE_URL || !validId(workspace) || !validId(id))
      throw new BadRequestException();
    return timer(0, 1000).pipe(
      exhaustMap(async () => {
        const session = await identity().api.getSession({
          headers: fromNodeHeaders(req.headers),
        });
        if (!session || !allowedAccount(session.user)) throw new UnauthorizedException();
        const row = (
          await pool.query(
            `SELECT state,attempt FROM backtest_run r JOIN workspace w ON w.id=r.workspace_id
 LEFT JOIN membership m ON m.workspace_id=w.id AND m.user_id=$3
 WHERE r.workspace_id=$1 AND r.id=$2 AND (w.owner_id=$3 OR m.user_id IS NOT NULL)`,
            [workspace, id, session.user.id],
          )
        ).rows[0];
        if (!row) throw new ForbiddenException();
        return {
          data: { state: String(row.state), attempt: Number(row.attempt) },
        };
      }),
      distinctUntilChanged(
        (a, b) =>
          a.data.state === b.data.state && a.data.attempt === b.data.attempt,
      ),
      takeWhile(
        (event) => ["waiting", "running"].includes(event.data.state),
        true,
      ),
    );
  }
  @Post()
  @Header("Cache-Control", "no-store")
  async execute(
    @Req() req: IncomingMessage,
    @Body() body: Record<string, unknown>,
  ) {
    if (!process.env.DATABASE_URL)
      throw new ServiceUnavailableException(
        "Configure PostgreSQL to run backtests",
      );
    if (req.headers.origin !== origin || req.headers["x-stratovex"] !== "1")
      throw new ForbiddenException();
    const session = await identity().api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session || !allowedAccount(session.user)) throw new UnauthorizedException();
    return this.process(session.user.id, body, req.headers["idempotency-key"]);
  }
  automatedStart(actor: string, body: Record<string, unknown>, key: string) {
    return this.process(actor, { ...body, action: "start" }, key, true);
  }
  private async process(
    actor: string,
    body: Record<string, unknown>,
    key: unknown,
    automation = false,
  ) {
    const { workspace, action, id, fee, slip, strategy } = body ?? {};
    if (!validId(workspace)) throw new BadRequestException();
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const role = (
        await db.query(
          `SELECT CASE WHEN owner_id=$2 THEN 'owner' ELSE (SELECT role FROM membership WHERE workspace_id=w.id AND user_id=$2) END role FROM workspace w WHERE id=$1 FOR UPDATE`,
          [workspace, actor],
        )
      ).rows[0]?.role;
      if (!role) throw new ForbiddenException();
      const writable = role !== "viewer";
      let result;
      if (automation) await checkRun(db, workspace, actor, key, "simulate");
      if (action === "list") {
        const runs = (
          await db.query(
            "SELECT id,strategy_id,state,attempt,fee,slip,created_at,error FROM backtest_run WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 50",
            [workspace],
          )
        ).rows;
        const versions = (
          await db.query(
            "SELECT id,name,version,config->>'template' AS template FROM strategy_version WHERE workspace_id=$1 ORDER BY created_at DESC",
            [workspace],
          )
        ).rows;
        result = { runs, versions, writable };
      } else if (action === "read" && validId(id)) {
        result = (
          await db.query(
            `SELECT r.*,s.config,s.name,s.version FROM backtest_run r JOIN strategy_version s ON s.workspace_id=r.workspace_id AND s.id=r.strategy_id WHERE r.workspace_id=$1 AND r.id=$2`,
            [workspace, id],
          )
        ).rows[0];
      } else if (!writable) throw new ForbiddenException();
      else if (action === "cancel" && validId(id)) {
        result = (
          await db.query(
            "UPDATE backtest_run SET state='cancelled',lease_until=NULL WHERE workspace_id=$1 AND id=$2 AND state IN ('running','waiting') RETURNING id",
            [workspace, id],
          )
        ).rows[0];
        if (!result) throw new ConflictException("Run is no longer pending");
      } else if (action === "start" || action === "retry") {
        if (!validId(key)) throw new BadRequestException("Missing request ID");
        const prior = (
          await db.query(
            "SELECT id,payload=$4::jsonb AS matches FROM backtest_run WHERE workspace_id=$1 AND actor=$2 AND request_id=$3",
            [workspace, actor, key, body],
          )
        ).rows[0];
        if (prior) {
          if (!prior.matches) throw new ConflictException();
          result = { id: prior.id };
        } else {
          const pending = await db.query(
            "SELECT id FROM backtest_run WHERE workspace_id=$1 AND state IN ('waiting','running')",
            [workspace],
          );
          if (pending.rows.length >= 4)
            throw new ConflictException("Four runs already pending");
          await consume(db, workspace, "jobs");
          if (action === "retry" && validId(id)) {
            result = (
              await db.query(
                `INSERT INTO backtest_run(workspace_id,strategy_id,actor,request_id,fee,slip,bars,engine,payload)
 SELECT workspace_id,strategy_id,$3,$4,fee,slip,bars,engine,$5 FROM backtest_run WHERE workspace_id=$1 AND id=$2 AND state IN ('failed','cancelled') RETURNING id`,
                [workspace, id, actor, key, body],
              )
            ).rows[0];
          } else if (action === "start" && validId(strategy)) {
            if (
              ![fee, slip].every(
                (n) =>
                  typeof n === "number" &&
                  Number.isInteger(n) &&
                  n >= 0 &&
                  n <= 100,
              )
            )
              throw new BadRequestException("Use 0–100 basis points");
            const version = (
              await db.query(
                "SELECT config,dataset FROM strategy_version WHERE workspace_id=$1 AND id=$2",
                [workspace, strategy],
              )
            ).rows[0];
            if (!version) throw new ForbiddenException();
            const { config, dataset } = version;
            if (config.assets.length !== 1 || dataset[0].length < 4)
              throw new BadRequestException(
                "Select a directional strategy with at least four bars",
              );
            const bars = dataset[0].map((close: number, i: number) => {
              const minute = config.start + i * config.frequency;
              const group = Array.from({ length: config.frequency }, (_, j) =>
                synthetic(config.assets[0], minute + j),
              );
              if (group.at(-1)!.close !== close)
                throw new ConflictException("Dataset revision unavailable");
              return {
                time: group[0].time,
                open: group[0].open,
                close,
                high: Math.max(...group.map((b) => b.high)),
                low: Math.min(...group.map((b) => b.low)),
                volume: group.reduce((sum, b) => sum + b.volume, 0),
              };
            });
            result = (
              await db.query(
                "INSERT INTO backtest_run(workspace_id,strategy_id,actor,request_id,fee,slip,bars,engine,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
                [
                  workspace,
                  strategy,
                  actor,
                  key,
                  fee,
                  slip,
                  JSON.stringify(bars),
                  await engine(),
                  body,
                ],
              )
            ).rows[0];
          }
        }
      } else throw new BadRequestException();
      if (!result) throw new ForbiddenException();
      await db.query("COMMIT");
      if (action === "cancel") this.queue.cancel(result.id);
      return result;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
}
