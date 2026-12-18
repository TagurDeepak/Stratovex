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
import { origin, identity, pool } from "./identity.js";
import { Markets } from "./markets.js";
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
    if (!session?.user.emailVerified) throw new UnauthorizedException();
    const actor = session.user.id;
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
      if (!role || (role === "viewer" && action !== "read"))
        throw new ForbiddenException();
      const key = req.headers["idempotency-key"];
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
      frame = this.markets.snapshot();
      if (action === "read") {
        const positions = [];
        let equity: bigint | null = state.cash;
        for (const [asset, p] of state.positions) {
          if (!p.quantity) continue;
          const quote = mark(asset);
          const value = quote
            ? product(p.quantity, parseAmount(quote.price))
            : null;
          equity = value === null || equity === null ? null : equity + value;
          positions.push({
            asset,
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
          cash: decimal(state.cash),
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
      const order = { side, symbol, quantity: decimal(qty) };
      const reject = (reason: string) =>
        record(selected.id, { ...order, status: "rejected", reason });
      const quote = mark(symbol);
      if (!quote)
        return await reject("Price is stale, unavailable or from another feed");
      const gross = product(qty, parseAmount(quote.price));
      const fee = (gross + 500n) / 1000n;
      if (
        gross < 10000n ||
        gross > parseAmount(process.env.PAPER_MAX_ORDER_USD ?? "100000")
      )
        return await reject("Outside order value limits");
      if (side === "buy" && gross + fee > state.cash)
        return await reject("Insufficient virtual USD");
      if (
        side === "sell" &&
        qty > (state.positions.get(symbol)?.quantity ?? 0n)
      )
        return await reject("Insufficient " + symbol);
      return await record(selected.id, {
        ...order,
        ...quote,
        status: "filled",
        gross: decimal(gross),
        fee: decimal(fee),
      });
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
}
