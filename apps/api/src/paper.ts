import {
  Body,
  Controller,
  Post,
  Header,
  Req,
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
  ConflictException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { fromNodeHeaders } from "better-auth/node";
import { allowedAccount, origin, identity, pool } from "./identity.js";
import { Markets } from "./markets.js";
import { checkRun } from "./workflow-guard.js";
import { randomUUID } from "node:crypto";
import { analytics, decide, eligible, type Pending } from "./risk.js";
import {
  decimal,
  parseAmount,
  postings,
  product,
  replay,
  type Result,
} from "./accounting.js";

const uuid = (id: unknown): id is string =>
  typeof id === "string" &&
  /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
@Controller("paper")
export class Paper {
  constructor(private readonly markets: Markets) {}
  private timer?: NodeJS.Timeout;
  private busy = false;
  private cursor = "0";
  onModuleInit() {
    if (process.env.DATABASE_URL)
      this.timer = setInterval(
        () => void this.scan().catch(() => console.error("Order scan failed")),
        1000,
      );
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async scan() {
    if (this.busy) return;
    this.busy = true;
    try {
      const batch = await pool.query(
        "SELECT seq,id,workspace_id,portfolio_id,actor FROM pending_paper WHERE seq>$1 ORDER BY seq LIMIT 25",
        [this.cursor],
      );
      for (const row of batch.rows) {
        this.cursor = row.seq;
        await this.process(
          row.actor,
          {
            action: "settle",
            workspace: row.workspace_id,
            portfolio: row.portfolio_id,
            orderId: row.id,
          },
          randomUUID(),
          true,
        );
      }
      if (batch.rows.length < 25) this.cursor = "0";
    } finally {
      this.busy = false;
    }
  }
  @Post()
  @Header("Cache-Control", "no-store")
  async execute(
    @Req() req: IncomingMessage,
    @Body() body: Record<string, unknown>,
  ) {
    if (!process.env.DATABASE_URL)
      throw new ServiceUnavailableException(
        "Configure PostgreSQL to use paper trading",
      );
    if (req.headers.origin !== origin || req.headers["x-stratovex"] !== "1")
      throw new ForbiddenException();
    const session = await identity().api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session || !allowedAccount(session.user)) throw new UnauthorizedException();
    const actor = session.user.id;
    return this.process(actor, body, req.headers["idempotency-key"], false);
  }
  automatedOrder(actor: string, body: Record<string, unknown>, key: string) {
    return this.process(actor, { ...body, action: "order" }, key, false, true);
  }
  private async process(
    actor: string,
    body: Record<string, unknown>,
    key: unknown,
    internal: boolean,
    automation = false,
  ) {
    const { workspace, portfolio, action, name, side, symbol, quantity } =
      body ?? {};
    if (!uuid(workspace)) throw new BadRequestException();
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const access = await db.query(
        `SELECT CASE WHEN owner_id=$2 THEN 'owner' ELSE (SELECT role FROM membership WHERE workspace_id=w.id AND user_id=$2) END role FROM workspace w WHERE id=$1 FOR UPDATE`,
        [workspace, actor],
      );
      const role = access.rows[0]?.role;
      if (automation) await checkRun(db, workspace, actor, key, "paper");
      if (!internal && (!role || (role === "viewer" && action !== "read")))
        throw new ForbiddenException();
      if (action === "policy" && role !== "owner")
        throw new ForbiddenException();
      if (action !== "read") {
        if (!uuid(key))
          throw new BadRequestException("Idempotency-Key required");
        const prior = (
          await db.query(
            "SELECT id,portfolio_id,result,payload=$4::jsonb AS matches FROM paper_event WHERE workspace_id=$1 AND actor=$2 AND retry_key=$3",
            [workspace, actor, key, body],
          )
        ).rows[0];
        if (prior) {
          if (!prior.matches)
            throw new ConflictException("Key already used for another request");
          await db.query("COMMIT");
          return prior;
        }
      }
      const portfolios = (
        await db.query(
          "SELECT id,name,source FROM paper_portfolio WHERE workspace_id=$1 ORDER BY name",
          [workspace],
        )
      ).rows;
      const selected = portfolios.find((p) => p.id === portfolio);
      let frame = this.markets.snapshot();
      function mark(asset: string) {
        const quote = frame.quotes.find((q) => q.symbol === asset);
        if (
          selected?.source !== frame.source ||
          quote?.state !== "fresh" ||
          !quote.last
        )
          return null;
        const price = quote.last.close.toFixed(6);
        if (price === "0.000000") return null;
        return { price, time: quote.last.time, source: frame.source };
      }
      async function record(id: string, result: Result) {
        const event = (
          await db.query(
            "INSERT INTO paper_event(workspace_id,portfolio_id,actor,retry_key,payload,result) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,portfolio_id,result,true AS matches",
            [workspace, id, actor, key, body, result],
          )
        ).rows[0];
        for (const [i, line] of postings(result).entries()) {
          await db.query(
            "INSERT INTO paper_transfer VALUES($1,$2,$3,$4,$5,$6)",
            [event.id, i, line.asset, line.debit, line.credit, line.amount],
          );
        }
        await db.query("COMMIT");
        return event;
      }
      if (action === "create") {
        if (
          typeof name !== "string" ||
          !name.trim() ||
          name.length > 60 ||
          portfolios.length >= 20
        )
          throw new BadRequestException(
            "Use a short name. Maximum 20 portfolios",
          );
        const credit = parseAmount(process.env.PAPER_CREDIT_USD ?? "100000");
        const created = await db.query(
          "INSERT INTO paper_portfolio(workspace_id,name,source) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",
          [workspace, name.trim(), frame.source],
        );
        if (!created.rowCount)
          throw new ConflictException("Portfolio name already exists");
        return await record(created.rows[0].id, {
          status: "allocated",
          quantity: decimal(credit),
        });
      }
      if (action === "read" && !portfolio) {
        await db.query("COMMIT");
        return { portfolios, role, source: frame.source };
      }
      if (!selected) throw new ForbiddenException();
      const rows = (
        await db.query(
          `SELECT id,created_at,result,COALESCE((SELECT json_agg(json_build_object('asset',asset,'amount',amount::text,'debit',debit,'credit',credit) ORDER BY line) FROM paper_transfer WHERE event_id=e.id),'[]') entries FROM paper_event e WHERE portfolio_id=$1 AND workspace_id=$2 ORDER BY seq`,
          [portfolio, workspace],
        )
      ).rows;
      const state = replay(rows);
      const open: Pending[] = (
        await db.query(
          "SELECT id,result FROM pending_paper WHERE portfolio_id=$1 AND workspace_id=$2 ORDER BY seq",
          [portfolio, workspace],
        )
      ).rows.map((r) => ({ ...r.result, id: r.id }));
      const ceiling = parseAmount(process.env.PAPER_MAX_ORDER_USD ?? "100000");
      const latest = rows
        .slice()
        .reverse()
        .find((r) => r.result.status === "policy")?.result;
      const policy = {
        maxOrder: latest?.maxOrder ?? decimal(ceiling),
        maxPosition: latest?.maxPosition ?? "100000.000000",
      };
      if (parseAmount(policy.maxOrder) > ceiling)
        policy.maxOrder = decimal(ceiling);
      if (action === "policy") {
        const maxOrder = parseAmount(body.maxOrder),
          maxPosition = parseAmount(body.maxPosition);
        if (maxOrder > ceiling || maxOrder < 10000n || maxPosition < 10000n)
          throw new BadRequestException(
            "Limits must be at least 0.01 USD and within the server order cap",
          );
        if (open.length)
          throw new ConflictException(
            "Cancel pending orders before changing limits",
          );
        return await record(selected.id, {
          status: "policy",
          maxOrder: decimal(maxOrder),
          maxPosition: decimal(maxPosition),
        });
      }
      frame = this.markets.snapshot();
      if (internal || action === "cancel") {
        const pending = open.find((p) => p.id === body.orderId);
        if (!pending) {
          if (!internal)
            throw new ConflictException("Order already closed or unavailable");
          await db.query("COMMIT");
          return;
        }
        const { id: orderId, reserved, ...instruction } = pending;
        if (!internal || !role || role === "viewer")
          return await record(selected.id, {
            ...instruction,
            orderId,
            reserved,
            status: "cancelled",
            reason: internal ? "Permission revoked" : "Cancelled",
          });
        const quote = mark(instruction.symbol);
        if (quote && eligible(instruction, parseAmount(quote.price))) {
          const result = decide(
            instruction,
            quote,
            policy,
            state.cash,
            state.positions.get(instruction.symbol)?.quantity ?? 0n,
            open.filter((p) => p.id !== orderId),
          );
          if (result.status !== "open")
            return await record(selected.id, { ...result, orderId, reserved });
        }
        await db.query("COMMIT");
        return;
      }
      if (action === "read") {
        const positions = [];
        const series = [];
        let equity: bigint | null = state.cash;
        for (const [asset, p] of state.positions) {
          if (!p.quantity) continue;
          const quote = mark(asset);
          const value = quote
            ? product(p.quantity, parseAmount(quote.price))
            : null;
          equity = value === null || equity === null ? null : equity + value;
          if (value !== null)
            series.push({
              asset,
              value: Number(decimal(value)),
              bars: this.markets.snapshot(asset).bars,
            });
          positions.push({
            asset,
            reserved: decimal(state.holds.get(asset) ?? 0n),
            value: value === null ? null : decimal(value),
            quantity: decimal(p.quantity),
            cost: decimal(p.cost),
            price: quote?.price,
            unrealized: value === null ? null : decimal(value - p.cost),
          });
        }
        await db.query("COMMIT");
        return {
          portfolios,
          role,
          source: frame.source,
          policy,
          open,
          risk:
            equity === null ? null : analytics(series, Number(decimal(equity))),
          exposure: equity === null ? null : decimal(equity - state.cash),
          reserved: decimal(state.holds.get("USD") ?? 0n),
          cash: decimal(state.cash - (state.holds.get("USD") ?? 0n)),
          equity: equity === null ? null : decimal(equity),
          realized: decimal(state.realized),
          positions,
          history: rows.slice(-100).reverse(),
        };
      }
      if (
        action !== "order" ||
        typeof symbol !== "string" ||
        !frame.quotes.some((q) => q.symbol === symbol) ||
        (side !== "buy" && side !== "sell")
      )
        throw new BadRequestException("Invalid market order");
      const qty = parseAmount(quantity);
      const kind = body.kind ?? "market";
      if (kind !== "market" && kind !== "limit" && kind !== "stop")
        throw new BadRequestException("Unknown order type");
      const trigger =
        kind === "market" ? undefined : decimal(parseAmount(body.trigger));
      const order = {
        side,
        symbol,
        quantity: decimal(qty),
        kind,
        trigger,
      } as const;
      const quote = mark(symbol);
      if (!quote)
        return await record(selected.id, {
          ...order,
          status: "rejected",
          reason: "Price is stale, unavailable or from another feed",
        });
      return await record(
        selected.id,
        decide(
          order,
          quote,
          policy,
          state.cash,
          state.positions.get(symbol)?.quantity ?? 0n,
          open,
        ),
      );
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
}
