import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Header,
  HttpException,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  Sse,
  UnauthorizedException,
} from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { timer, exhaustMap, distinctUntilChanged } from "rxjs";
import { fromNodeHeaders } from "better-auth/node";
import type { IncomingMessage } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import { allowedAccount, handles, identity, pool, origin } from "./identity.js";
import { Paper } from "./paper.js";
import { Backtests } from "./backtests.js";
import { parseAmount } from "./accounting.js";
import { configured, sendHook, UnsafeTarget } from "./webhook.js";

function invalid(): never {
  throw new BadRequestException(
    "Invalid workflow settings or unavailable target",
  );
}
function uuid(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
  )
    invalid();
  return value;
}
const membership = `SELECT CASE WHEN owner_id=$2 THEN 'owner' ELSE (SELECT role FROM membership WHERE workspace_id=w.id AND user_id=$2) END role FROM workspace w WHERE id=$1`;
async function actorOf(req: IncomingMessage) {
  if (!process.env.DATABASE_URL)
    throw new ServiceUnavailableException("Configure PostgreSQL");
  const session = await identity().api.getSession({
    headers: fromNodeHeaders(req.headers),
  });
  if (!session || !allowedAccount(session.user)) throw new UnauthorizedException();
  return session.user.id;
}
const localMail = () =>
  process.env.LOCAL_MAILBOX === "true" &&
  /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin);
const targetFor = (workspace: string) =>
  process.env.WORKFLOW_WEBHOOK_WORKSPACE === workspace
    ? configured()?.href
    : undefined;
async function settings(
  db: PoolClient,
  workspace: string,
  body: Record<string, unknown>,
) {
  const { source, effect, minutes, threshold, outcome, side, quantity } = body;
  const config: Record<string, unknown> = {};
  if (source === "schedule") {
    if (typeof minutes !== "number" || ![15, 60, 1440].includes(minutes))
      invalid();
    config.minutes = minutes;
  } else if (source === "fill") {
    if (
      typeof threshold !== "number" ||
      !Number.isInteger(threshold) ||
      threshold < 1 ||
      threshold > 100
    )
      invalid();
    config.threshold = threshold;
  } else if (source === "backtest") {
    if (
      typeof outcome !== "string" ||
      !["any", "succeeded", "failed", "cancelled"].includes(outcome) ||
      effect === "simulate"
    )
      invalid();
    config.outcome = outcome;
  } else if (source !== "manual") invalid();
  if (effect === "paper") {
    const portfolio = uuid(body.portfolio);
    if (
      !(
        await db.query(
          "SELECT 1 FROM paper_portfolio WHERE workspace_id=$1 AND id=$2",
          [workspace, portfolio],
        )
      ).rowCount
    )
      invalid();
    if ((side !== "buy" && side !== "sell") || parseAmount(quantity) > 1000000n)
      invalid();
    Object.assign(config, { portfolio, side, quantity });
  } else if (effect === "simulate") {
    const strategy = uuid(body.strategy);
    if (
      !(
        await db.query(
          "SELECT 1 FROM strategy_version WHERE workspace_id=$1 AND id=$2",
          [workspace, strategy],
        )
      ).rowCount
    )
      invalid();
    config.strategy = strategy;
  } else if (effect === "webhook") {
    const url = targetFor(workspace);
    if (!url || body.url !== url) invalid();
    config.url = url;
  } else if (effect !== "notify") invalid();
  return config;
}

@Controller("automations")
export class Automations {
  constructor(private readonly modules: ModuleRef) {}
  private timer?: NodeJS.Timeout;
  private busy = false;
  onModuleInit() {
    if (process.env.DATABASE_URL)
      this.timer = setInterval(
        () =>
          void this.tick().catch(() =>
            console.error("Workflow scan unavailable"),
          ),
        1000,
      );
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await pool.query(`WITH due AS (SELECT id,due FROM workflow WHERE enabled AND source='schedule' AND due<=now() ORDER BY due LIMIT 25 FOR UPDATE SKIP LOCKED),
advanced AS (UPDATE workflow w SET due=now()+make_interval(mins=>(w.config->>'minutes')::integer) FROM due d WHERE w.id=d.id RETURNING w.id,d.due)
INSERT INTO workflow_run(rule,event) SELECT id,'schedule:'||extract(epoch from due) FROM advanced ON CONFLICT DO NOTHING`);
      await pool.query(
        "UPDATE workflow_run SET status='dead',detail='Final lease expired' WHERE status='running' AND due<=now() AND attempts>=3",
      );
      const job = (
        await pool.query(`UPDATE workflow_run SET status='running',attempts=attempts+1,due=now()+interval '30 seconds'
WHERE id=(SELECT id FROM workflow_run WHERE status IN ('waiting','retry','running') AND attempts<3 AND due<=now() ORDER BY due,created LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`)
      ).rows[0];
      if (!job) return;
      let status = "succeeded",
        detail = "";
      try {
        const rule = (
          await pool.query(
            `SELECT f.*,u.email,coalesce(p.inbox,true) inbox,coalesce(p.email,false) mail
FROM workflow f JOIN workspace w ON w.id=f.workspace_id JOIN "user" u ON u.id=f.actor
LEFT JOIN alert_preferences p ON p.workspace_id=w.id AND p.actor=f.actor
WHERE f.id=$1 AND f.enabled AND (CASE WHEN $2 THEN u.email LIKE '%@demo.invalid' ELSE u."emailVerified" END) AND (w.owner_id=f.actor OR EXISTS(SELECT 1 FROM membership WHERE workspace_id=w.id AND user_id=f.actor AND role IN ('admin','researcher')))`,
            [job.rule, handles],
          )
        ).rows[0];
        if (!rule) throw new ForbiddenException();
        const { actor, workspace_id: workspace, config, effect } = rule;
        if (effect === "paper") {
          const result = await this.modules.get(Paper).automatedOrder(
            actor,
            {
              workspace,
              portfolio: config.portfolio,
              symbol: "SOL",
              quantity: config.quantity,
              side: config.side,
            },
            job.id,
          );
          detail = "Paper order " + result.result.status;
          if (result.result.status === "rejected") {
            status = "dead";
            detail += " · " + result.result.reason;
          }
        } else if (effect === "simulate") {
          const result = await this.modules
            .get(Backtests)
            .automatedStart(
              actor,
              { workspace, strategy: config.strategy, fee: 10, slip: 5 },
              job.id,
            );
          detail = "Queued backtest " + result.id;
        } else if (effect === "webhook") {
          if (config.url !== targetFor(workspace)) throw new UnsafeTarget();
          await sendHook(
            config.url,
            job.id,
            JSON.stringify({
              version: 1,
              id: job.id,
              workflow: job.rule,
              event: job.event,
            }),
          );
          detail = "Webhook delivered";
        } else {
          const summary = rule.name + " · " + job.event;
          if (rule.inbox)
            await pool.query(
              "INSERT INTO inbox_item(run,summary) SELECT id,$2 FROM workflow_run WHERE id=$1 AND status='running' ON CONFLICT DO NOTHING",
              [job.id, summary],
            );
          if (rule.mail) {
            if (!localMail()) throw Error();
            await mkdir(".mailbox", { recursive: true, mode: 0o700 });
            await writeFile(
              ".mailbox/alert-" + job.id + ".json",
              JSON.stringify({
                email: rule.email,
                summary,
                url: origin + "/#Automations",
              }),
              { mode: 0o600, flag: "wx" },
            ).catch((e) => {
              if (e.code !== "EEXIST") throw e;
            });
          }
          detail =
            [rule.inbox ? "Inbox" : "", rule.mail ? "Local email" : ""]
              .filter(Boolean)
              .join(" + ") || "Muted by preferences";
        }
      } catch (e) {
        const blocked = e instanceof ForbiddenException;
        const permanent =
          e instanceof UnsafeTarget || e instanceof BadRequestException;
        status = blocked
          ? "cancelled"
          : permanent || job.attempts >= 3
            ? "dead"
            : "retry";
        detail = blocked
          ? "Access revoked or rule paused"
          : e instanceof UnsafeTarget
            ? "Unsafe or unapproved webhook"
            : e instanceof HttpException
              ? "Action refused · " + e.getStatus()
              : "Delivery or service unavailable";
      }
      await pool.query(
        `UPDATE workflow_run SET status=$2,detail=$3,due=now()+make_interval(secs=>CASE WHEN attempts=1 THEN 5 ELSE 20 END)
WHERE id=$1 AND status='running' AND attempts=$4`,
        [job.id, status, detail, job.attempts],
      );
    } finally {
      this.busy = false;
    }
  }
  @Sse("stream")
  stream(@Req() req: IncomingMessage, @Query("workspace") workspace: string) {
    uuid(workspace);
    return timer(0, 2000).pipe(
      exhaustMap(async () => {
        const actor = await actorOf(req);
        const result = (
          await pool.query(
            `SELECT count(i.run)::int unread,max(i.created) latest FROM workspace w LEFT JOIN workflow f ON f.workspace_id=w.id AND f.actor=$2 LEFT JOIN workflow_run r ON r.rule=f.id LEFT JOIN inbox_item i ON i.run=r.id AND i.seen IS NULL WHERE w.id=$1 AND (w.owner_id=$2 OR EXISTS(SELECT 1 FROM membership WHERE workspace_id=w.id AND user_id=$2)) GROUP BY w.id`,
            [workspace, actor],
          )
        ).rows[0];
        if (!result) throw new ForbiddenException();
        return { data: result };
      }),
      distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
    );
  }
  @Post()
  @Header("Cache-Control", "no-store")
  async execute(
    @Req() req: IncomingMessage,
    @Body() body: Record<string, unknown>,
  ) {
    if (req.headers.origin !== origin || req.headers["x-stratovex"] !== "1")
      throw new ForbiddenException();
    const actor = await actorOf(req);
    const workspace = uuid(body?.workspace);
    const { action } = body;
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const scope = [workspace, actor];
      const role = (await db.query(membership + " FOR UPDATE", scope)).rows[0]
        ?.role;
      if (!role) throw new ForbiddenException();
      const writable = role !== "viewer";
      let result;
      if (action === "list") {
        const query = async (sql: string) => (await db.query(sql, scope)).rows;
        const rules = await query(
          "SELECT id,name,source,effect,enabled,config,due FROM workflow WHERE workspace_id=$1 AND actor=$2 ORDER BY created DESC",
        );
        const runs = await query(
          "SELECT r.id,f.name,r.event,r.status,r.attempts,r.due,r.detail,r.created FROM workflow_run r JOIN workflow f ON f.id=r.rule WHERE f.workspace_id=$1 AND f.actor=$2 ORDER BY r.created DESC LIMIT 50",
        );
        const inbox = await query(
          "SELECT i.* FROM inbox_item i JOIN workflow_run r ON r.id=i.run JOIN workflow f ON f.id=r.rule WHERE f.workspace_id=$1 AND f.actor=$2 ORDER BY i.seen NULLS FIRST,i.created DESC LIMIT 50",
        );
        const preferences = (
          await query(
            "SELECT inbox,email FROM alert_preferences WHERE workspace_id=$1 AND actor=$2",
          )
        )[0] ?? { inbox: true, email: false };
        const portfolios = (
          await db.query(
            "SELECT id,name FROM paper_portfolio WHERE workspace_id=$1 ORDER BY name",
            [workspace],
          )
        ).rows;
        const strategies = (
          await db.query(
            "SELECT id,name,version FROM strategy_version WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 100",
            [workspace],
          )
        ).rows;
        result = {
          writable,
          rules,
          runs,
          inbox,
          preferences,
          portfolios,
          strategies,
          mail: localMail(),
          url: targetFor(workspace),
        };
      } else if (action === "seen") {
        await db.query(
          "UPDATE inbox_item i SET seen=now() FROM workflow_run r JOIN workflow f ON f.id=r.rule WHERE r.id=i.run AND f.workspace_id=$1 AND f.actor=$2 AND i.seen IS NULL",
          scope,
        );
        result = { ok: true };
      } else if (action === "preferences") {
        if (
          typeof body.inbox !== "boolean" ||
          typeof body.email !== "boolean" ||
          (body.email && !localMail())
        )
          invalid();
        await db.query(
          "INSERT INTO alert_preferences VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,actor) DO UPDATE SET inbox=excluded.inbox,email=excluded.email",
          [...scope, body.inbox, body.email],
        );
        result = { ok: true };
      } else {
        if (!writable) throw new ForbiddenException();
        const key = uuid(req.headers["idempotency-key"]);
        if (action === "create") {
          const { name, source, effect } = body;
          if (
            typeof name !== "string" ||
            !name.trim() ||
            name.length > 80 ||
            name.includes("\0")
          )
            invalid();
          const config = await settings(db, workspace, body);
          if (
            (
              await db.query(
                "SELECT count(*)::int n FROM workflow WHERE workspace_id=$1 AND actor=$2 AND enabled",
                scope,
              )
            ).rows[0].n >= 20
          )
            invalid();
          result = (
            await db.query(
              `INSERT INTO workflow(workspace_id,actor,request,name,source,effect,config,due) VALUES($1,$2,$3,$4,$5,$6,$7,now()+make_interval(mins=>$8)) ON CONFLICT(workspace_id,actor,request) DO UPDATE SET request=excluded.request RETURNING id`,
              [
                ...scope,
                key,
                name.trim(),
                source,
                effect,
                config,
                config.minutes ?? null,
              ],
            )
          ).rows[0];
        } else {
          const id = uuid(body.id);
          const rule = (
            await db.query(
              "SELECT * FROM workflow WHERE workspace_id=$1 AND actor=$2 AND id=$3",
              [...scope, id],
            )
          ).rows[0];
          if (!rule) throw new ForbiddenException();
          if (action === "toggle" && typeof body.enabled === "boolean") {
            if (
              body.enabled &&
              !rule.enabled &&
              (
                await db.query(
                  "SELECT count(*)::int n FROM workflow WHERE workspace_id=$1 AND actor=$2 AND enabled",
                  scope,
                )
              ).rows[0].n >= 20
            )
              invalid();
            await db.query(
              "UPDATE workflow SET enabled=$2,due=now()+make_interval(mins=>(config->>'minutes')::integer) WHERE id=$1",
              [id, body.enabled],
            );
            if (!body.enabled)
              await db.query(
                "UPDATE workflow_run SET status='cancelled',detail='Rule paused' WHERE rule=$1 AND status IN ('waiting','running','retry')",
                [id],
              );
            result = { ok: true };
          } else if (
            action === "run" &&
            rule.enabled &&
            rule.source === "manual"
          ) {
            result = (
              await db.query(
                "INSERT INTO workflow_run(rule,event) VALUES($1,$2) ON CONFLICT(rule,event) DO UPDATE SET event=excluded.event RETURNING id",
                [id, "manual:" + key],
              )
            ).rows[0];
          } else invalid();
        }
      }
      await db.query("COMMIT");
      return result;
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      db.release();
    }
  }
}
