import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Header,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { fromNodeHeaders } from "better-auth/node";
import type { IncomingMessage } from "node:http";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PoolClient } from "pg";
import { allowedAccount, identity, pool, origin } from "./identity.js";
import { apply, initial, reserve, type Book, type Command } from "./book.js";
import { compiled, native, wire } from "./native.js";

const uuid = (value: unknown) =>
  typeof value === "string" &&
  /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
function digest(state: Book) {
  return createHash("sha256")
    .update(
      JSON.stringify(state, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest("hex");
}
export async function recover(
  db: PoolClient,
  workspace: string,
  full: boolean,
) {
  let state = initial();
  const saved = (
    await db.query(
      "SELECT c.seq,c.state,e.digest FROM exchange_checkpoint c JOIN exchange_event e USING(workspace_id,seq) WHERE workspace_id=$1",
      [workspace],
    )
  ).rows[0];
  const intact =
    saved &&
    saved.state?.seq === saved.seq &&
    digest(saved.state) === saved.digest;
  if (!full && intact) state = saved.state;
  for (;;) {
    const batch = await db.query(
      "SELECT seq,version,command,settlement,digest FROM exchange_event WHERE workspace_id=$1 AND seq>$2 ORDER BY seq LIMIT 100",
      [workspace, state.seq],
    );
    for (const event of batch.rows) {
      if (
        event.version !== 1 ||
        event.seq !== state.seq + 1 ||
        !isDeepStrictEqual(apply(state, event.command), event.settlement) ||
        digest(state) !== event.digest
      )
        throw new ConflictException("Replay mismatch. Exchange paused.");
    }
    if (batch.rows.length < 100) break;
  }
  return { state, checkpoint: intact ? saved.seq : 0 };
}
async function save(db: PoolClient, workspace: string, state: Book) {
  await db.query(
    "INSERT INTO exchange_checkpoint VALUES($1,$2,$3) ON CONFLICT(workspace_id) DO UPDATE SET seq=excluded.seq,state=excluded.state",
    [workspace, state.seq, state],
  );
}
@Controller("exchange")
export class Exchange {
  @Post()
  @Header("Cache-Control", "no-store")
  async execute(
    @Req() req: IncomingMessage,
    @Body() body: Record<string, unknown>,
  ) {
    if (req.headers.origin !== origin || req.headers["x-stratovex"] !== "1")
      throw new ForbiddenException();
    if (!process.env.DATABASE_URL)
      throw new ServiceUnavailableException("Configure PostgreSQL");
    const session = await identity().api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session || !allowedAccount(session.user)) throw new UnauthorizedException();
    const actor = session.user.id;
    const { workspace, action } = body ?? {};
    if (!uuid(workspace) || typeof workspace !== "string")
      throw new BadRequestException();
    const start = performance.now();
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SET LOCAL synchronous_commit=on");
      await db.query("SET LOCAL lock_timeout='5s'");
      const owner = (
        await db.query(
          "SELECT owner_id FROM workspace WHERE id=$1 FOR UPDATE",
          [workspace],
        )
      ).rows[0]?.owner_id;
      const role =
        owner === actor
          ? "owner"
          : (
              await db.query(
                "SELECT role FROM membership WHERE workspace_id=$1 AND user_id=$2",
                [workspace, actor],
              )
            ).rows[0]?.role;
      const queue = performance.now() - start;
      if (!role) throw new ForbiddenException();
      const writable = role !== "viewer";
      const engine = compiled ? "C++ + reference" : "Reference";
      if (action === "read" || action === "replay") {
        const { state, checkpoint } = await recover(
          db,
          workspace,
          action === "replay",
        );
        const events = (
          await db.query(
            "SELECT seq,command,settlement,queue_ms,engine,created FROM exchange_event WHERE workspace_id=$1 ORDER BY seq DESC LIMIT 40",
            [workspace],
          )
        ).rows;
        await db.query("COMMIT");
        return {
          state,
          events,
          checkpoint,
          writable,
          engine,
          verified: action === "replay",
          digest: digest(state),
        };
      }
      if (!writable) throw new ForbiddenException();
      const key = req.headers["idempotency-key"];
      if (!uuid(key) || (action !== "order" && action !== "cancel"))
        throw new BadRequestException();
      const command: Command =
        action === "cancel"
          ? ({ account: body.account, cancel: body.cancel } as Command)
          : ({
              account: body.account,
              side: body.side,
              qty: body.qty,
              price: body.price,
            } as Command);
      const prior = (
        await db.query(
          "SELECT command,settlement FROM exchange_event WHERE workspace_id=$1 AND actor=$2 AND request=$3",
          [workspace, actor, key],
        )
      ).rows[0];
      if (prior) {
        if (!isDeepStrictEqual(prior.command, command))
          throw new ConflictException("Request key already used");
        await db.query("COMMIT");
        return prior.settlement;
      }
      const { state, checkpoint } = await recover(db, workspace, false);
      let amount;
      try {
        amount = reserve(state, command);
      } catch {
        throw new BadRequestException(
          "Check tick, quantity, account, available balance or cancellation target",
        );
      }
      const plan = compiled
        ? await native(wire(state, command, amount)).catch(() => {
            throw new ServiceUnavailableException("Native engine unavailable");
          })
        : undefined;
      let result;
      try {
        result = apply(state, command, plan);
      } catch {
        throw new ConflictException(
          "Engine disagreement or book limit reached",
        );
      }
      await db.query(
        "INSERT INTO exchange_event(workspace_id,seq,actor,request,command,settlement,digest,engine,queue_ms) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [
          workspace,
          state.seq,
          actor,
          key,
          command,
          result,
          digest(state),
          engine,
          queue,
        ],
      );
      if (state.seq - checkpoint >= 20) await save(db, workspace, state);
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
