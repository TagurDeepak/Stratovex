import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Header,
  Injectable,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { fromNodeHeaders } from "better-auth/node";
import { allowedAccount, identity, origin, pool } from "./identity.js";
import {
  account,
  network,
  reconcile,
  sample,
  signatures,
  transaction,
  validateKey,
  type Observation,
} from "./solana-provider.js";
import type { PoolClient } from "pg";

export async function storeObservation(
  db: PoolClient,
  id: string,
  row: Observation,
  alert: boolean,
) {
  await db.query(
    `INSERT INTO sol_observation AS old(watch_id,signature,slot,status,failed,alerted_at)
 VALUES($1,$2,$3,$4,$5,CASE WHEN $6 THEN now() END)
 ON CONFLICT(watch_id,signature) DO UPDATE SET
 slot=excluded.slot,status=excluded.status,failed=excluded.failed,observed_at=now(),alerted_at=excluded.alerted_at
 WHERE old.status!='finalized'`,
    [
      id,
      row.signature,
      row.slot,
      row.status,
      row.failed,
      alert && row.status === "finalized",
    ],
  );
}

@Injectable()
export class SolanaIndex {
  private timer?: NodeJS.Timeout;
  private busy = false;
  onModuleInit() {
    if (process.env.DATABASE_URL)
      this.timer = setInterval(
        () =>
          void this.tick().catch(() =>
            console.error("Solana index unavailable"),
          ),
        2000,
      );
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const mode = network();
      const watch = (
        await pool.query(
          `UPDATE sol_watch SET due=now()+interval '45 seconds'
 WHERE id=(SELECT id FROM sol_watch WHERE network=$1 AND due<=now() ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
          [mode],
        )
      ).rows[0];
      if (!watch) return;
      try {
        const pending = (
          await pool.query(
            "SELECT signature,slot::float8 AS slot,status,failed FROM sol_observation WHERE watch_id=$1 AND status!='finalized' ORDER BY observed_at LIMIT 100",
            [watch.id],
          )
        ).rows;
        const page = await signatures(
          watch.address,
          watch.scans,
          watch.page_before,
          watch.cursor_sig,
        );
        const updates = await reconcile(pending);
        const more = page.length === 50 && watch.scans > 0;
        const head = watch.next_head ?? page[0]?.signature ?? watch.cursor_sig;
        const db = await pool.connect();
        try {
          await db.query("BEGIN");
          const current = (
            await db.query(
              "SELECT alerts FROM sol_watch WHERE id=$1 AND scans=$2 FOR UPDATE",
              [watch.id, watch.scans],
            )
          ).rows[0];
          if (current) {
            for (const row of [...page, ...updates])
              await storeObservation(
                db,
                watch.id,
                row,
                current.alerts && watch.scans > 0,
              );
            await db.query(
              `UPDATE sol_watch SET scans=scans+1,checked=now(),error=NULL,due=now()+interval '10 seconds',
 cursor_sig=$2,page_before=$3,next_head=$4 WHERE id=$1`,
              [
                watch.id,
                more ? watch.cursor_sig : head,
                more ? page.at(-1)?.signature : null,
                more ? head : null,
              ],
            );
          }
          await db.query("COMMIT");
        } catch (e) {
          await db.query("ROLLBACK");
          throw e;
        } finally {
          db.release();
        }
      } catch {
        await pool.query(
          "UPDATE sol_watch SET error='Index unavailable · retry pending' WHERE id=$1 AND scans=$2",
          [watch.id, watch.scans],
        );
      }
    } finally {
      this.busy = false;
    }
  }
}

@Controller("solana")
export class Solana {
  @Post()
  @Header("Cache-Control", "no-store")
  async execute(
    @Req() req: IncomingMessage,
    @Body() body: Record<string, unknown>,
  ) {
    if (req.headers.origin !== origin || req.headers["x-stratovex"] !== "1")
      throw new ForbiddenException();
    const mode = network();
    const { action, workspace, address, signature, id } = body ?? {};
    if (action === "info") return { mode, sample };
    if (action === "account") {
      validateKey(address, 32);
      return { mode, ...(await account(address)) };
    }
    if (action === "transaction") {
      validateKey(signature, 64);
      return { mode, ...(await transaction(signature)) };
    }
    if (!process.env.DATABASE_URL)
      throw new ServiceUnavailableException(
        "Workspace watches require PostgreSQL",
      );
    const session = await identity().api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session || !allowedAccount(session.user)) throw new UnauthorizedException();
    if (
      typeof workspace !== "string" ||
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(workspace)
    )
      throw new BadRequestException();
    const actor = session.user.id;
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const role = (
        await db.query(
          `SELECT CASE WHEN owner_id=$2 THEN 'owner' ELSE (SELECT role FROM membership WHERE workspace_id=w.id AND user_id=$2) END role FROM workspace w WHERE id=$1 FOR UPDATE`,
          [workspace, actor],
        )
      ).rows[0]?.role;
      if (!role || (role === "viewer" && action !== "list"))
        throw new ForbiddenException();
      if (action === "watch") {
        validateKey(address, 32);
        if (mode === "demo" && address !== sample)
          throw new BadRequestException("Demo supports the sample address");
        const count = await db.query(
          "SELECT address FROM sol_watch WHERE workspace_id=$1 AND network=$2",
          [workspace, mode],
        );
        if (
          count.rows.length >= 10 &&
          !count.rows.some((row) => row.address === address)
        )
          throw new BadRequestException("Ten watches per workspace");
        await db.query(
          "INSERT INTO sol_watch(workspace_id,network,address,actor) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [workspace, mode, address, actor],
        );
      } else if (action !== "list") {
        if (typeof id !== "string") throw new BadRequestException();
        const scope = [workspace, mode, id];
        const where = " WHERE workspace_id=$1 AND network=$2 AND id::text=$3";
        if (action === "remove") {
          await db.query("DELETE FROM sol_watch" + where, scope);
        } else if (action === "alerts" && typeof body.enabled === "boolean") {
          await db.query("UPDATE sol_watch SET alerts=$4" + where, [
            ...scope,
            body.enabled,
          ]);
        } else if (action === "ack") {
          await db.query(
            "UPDATE sol_observation SET read_at=now() WHERE alerted_at IS NOT NULL AND read_at IS NULL AND watch_id IN (SELECT id FROM sol_watch" +
              where +
              ")",
            scope,
          );
        } else throw new BadRequestException();
      }
      const watches = (
        await db.query(
          `SELECT id,address,alerts,checked,error,page_before IS NOT NULL AS backfilling,
 (SELECT count(*)::int FROM sol_observation WHERE watch_id=w.id AND alerted_at IS NOT NULL AND read_at IS NULL) unread,
 COALESCE((SELECT json_agg(events) FROM (SELECT signature,slot,status,failed,alerted_at,read_at FROM sol_observation WHERE watch_id=w.id ORDER BY slot DESC,signature LIMIT 50) events),'[]') events
 FROM sol_watch w WHERE workspace_id=$1 AND network=$2 ORDER BY address`,
          [workspace, mode],
        )
      ).rows;
      await db.query("COMMIT");
      return { mode, watches, writable: role !== "viewer" };
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
}
