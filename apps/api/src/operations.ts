import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { fromNodeHeaders } from "better-auth/node";
import type { IncomingMessage } from "node:http";
import type { PoolClient } from "pg";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { allowedAccount, handles, identity, origin, pool } from "./identity.js";
import { consume, usage, plan } from "./quotas.js";
import { privacy } from "./privacy.js";
import { streamReport } from "./stream.js";

const mockSecret = randomBytes(32);
const billingSecret = () =>
  process.env.TEST_BILLING_SECRET &&
  process.env.TEST_BILLING_SECRET.length >= 32
    ? process.env.TEST_BILLING_SECRET
    : mockSecret;
function invalid(): never {
  throw new BadRequestException("Invalid operation or settings");
}
function deny(): never {
  throw new ForbiddenException("Access denied");
}
function uuid(v: unknown) {
  if (
    typeof v !== "string" ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
  )
    invalid();
  return v;
}
const verifier = (token: string) =>
  createHash("sha256").update(token).digest("hex");
async function tx<T>(work: (db: PoolClient) => Promise<T>) {
  if (!process.env.DATABASE_URL)
    throw new ServiceUnavailableException("Configure PostgreSQL");
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}
async function audit(
  db: PoolClient,
  workspace: string,
  actor: string,
  action: string,
  target?: string,
) {
  await db.query(
    "INSERT INTO workspace_audit(workspace_id,actor,action,target) VALUES($1,$2,$3,$4)",
    [workspace, actor, action, target],
  );
}
type Event = { checkout: string; event: string; stamp: number };
function sign(e: Event) {
  return createHmac("sha256", billingSecret())
    .update(["test.paid", e.checkout, e.event, e.stamp].join("."))
    .digest();
}
async function settle(db: PoolClient, e: Event, signature: unknown) {
  if (
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/.test(signature) ||
    !Number.isSafeInteger(e.stamp) ||
    Math.abs(Date.now() - e.stamp) > 300000 ||
    !timingSafeEqual(sign(e), Buffer.from(signature, "hex"))
  )
    deny();
  const w = (
    await db.query(
      "SELECT w.id,w.owner_id FROM workspace w JOIN test_checkout c ON c.workspace_id=w.id WHERE c.id=$1 FOR UPDATE OF w",
      [uuid(e.checkout)],
    )
  ).rows[0];
  if (!w) deny();
  const order = (
    await db.query(
      "SELECT *,expires>now() valid FROM test_checkout WHERE id=$1 FOR UPDATE",
      [e.checkout],
    )
  ).rows[0];
  if (order.applied && order.event_id === e.event) return { applied: false };
  if (
    !order.valid ||
    order.cancelled ||
    order.applied ||
    order.actor !== w.owner_id
  )
    throw new ConflictException("Checkout expired or already used");
  if (
    (
      await db.query(
        "SELECT count(*)::int n FROM access_key WHERE workspace_id=$1 AND revoked IS NULL",
        [w.id],
      )
    ).rows[0].n > plan(order.tier).keys
  )
    throw new ConflictException("Revoke excess keys before downgrading");
  if (
    (
      await db.query("SELECT id FROM test_checkout WHERE event_id=$1", [
        uuid(e.event),
      ])
    ).rowCount
  )
    throw new ConflictException("Duplicate event");
  await db.query(
    "UPDATE test_checkout SET applied=now(),event_id=$2 WHERE id=$1",
    [e.checkout, e.event],
  );
  await db.query("UPDATE workspace SET tier=$2 WHERE id=$1", [
    w.id,
    order.tier,
  ]);
  await audit(db, w.id, order.actor, "billing." + order.tier, e.checkout);
  return { applied: true };
}
@Controller("operations")
export class Operations {
  @Post("billing")
  @Header("Cache-Control", "no-store")
  callback(
    @Body() input: Event,
    @Headers("x-test-signature") signature: string,
  ) {
    if (
      !input ||
      typeof input.event !== "string" ||
      typeof input.checkout !== "string"
    )
      deny();
    return tx((db) => settle(db, input, signature));
  }
  @Get("data/:workspace/:scope")
  @Header("Cache-Control", "no-store")
  read(
    @Param("workspace") workspace: string,
    @Param("scope") scope: string,
    @Headers("authorization") auth: string,
  ) {
    if (
      !/^Bearer sv_[A-Za-z0-9_-]{43}$/.test(auth ?? "") ||
      !["usage", "backtests"].includes(scope)
    )
      deny();
    return tx(async (db) => {
      const owner = (
        await db.query(
          "SELECT owner_id FROM workspace WHERE id=$1 FOR UPDATE",
          [uuid(workspace)],
        )
      ).rows[0]?.owner_id;
      const key = (
        await db.query(
          "UPDATE access_key SET calls=calls+1,last_used=now() WHERE workspace_id=$1 AND verifier=$2 AND scope=$3 AND revoked IS NULL AND actor=$4 RETURNING id,actor",
          [workspace, verifier(auth.slice(7)), scope, owner],
        )
      ).rows[0];
      if (!key) deny();
      await consume(db, workspace, "api");
      await audit(db, workspace, key.actor, "api." + scope, key.id);
      if (scope === "usage") return usage(db, workspace);
      return (
        await db.query(
          "SELECT id,state,created_at FROM backtest_run WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 25",
          [workspace],
        )
      ).rows;
    });
  }
  @Post()
  @Header("Cache-Control", "no-store")
  async execute(
    @Req() req: IncomingMessage,
    @Body() body: Record<string, unknown>,
  ) {
    if (req.headers.origin !== origin || req.headers["x-stratovex"] !== "1")
      deny();
    if (!process.env.DATABASE_URL)
      throw new ServiceUnavailableException("Configure PostgreSQL");
    const session = await identity().api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session || !allowedAccount(session.user))
      throw new UnauthorizedException();
    const actor = session.user.id;
    const { action } = body ?? {};
    return tx(async (db) => {
      if (action !== "close") {
        await db.query('SELECT id FROM "user" WHERE id=$1 FOR SHARE', [actor]);
        if (
          (
            await db.query("SELECT 1 FROM closed_account WHERE actor=$1", [
              actor,
            ])
          ).rowCount
        )
          deny();
      }
      if (action === "operator") {
        if (
          !process.env.OPERATIONS_USER_ID ||
          actor !== process.env.OPERATIONS_USER_ID
        )
          deny();
        await db.query(
          "INSERT INTO operator_log(actor,action) VALUES($1,'health.read')",
          [actor],
        );
        const metrics = (
          await db.query(
            `SELECT (SELECT count(*) FROM workspace) workspaces,(SELECT count(*) FROM backtest_run WHERE state IN ('waiting','running')) jobs,(SELECT count(*) FROM workflow_run WHERE status='dead') failures,(SELECT coalesce(sum(api),0) FROM daily_usage WHERE day=(now() AT TIME ZONE 'UTC')::date) calls`,
          )
        ).rows[0];
        return { ...metrics, stream: await streamReport(db) };
      }
      if (handles && action === "requestClosure") {
        if (typeof body.password !== "string" || !body.password)
          throw new ForbiddenException();
        await identity().api.verifyPassword({
          body: { password: body.password },
          headers: fromNodeHeaders(req.headers),
        });
      }
      if (
        action === "export" ||
        action === "requestClosure" ||
        action === "close"
      )
        return privacy(db, actor, session.user.email, session.session.id, body);
      const workspace = uuid(body.workspace);
      const row = (
        await db.query(
          "SELECT owner_id,tier FROM workspace WHERE id=$1 FOR UPDATE",
          [workspace],
        )
      ).rows[0];
      const owner = row?.owner_id === actor;
      const role = owner
        ? "owner"
        : (
            await db.query(
              "SELECT role FROM membership WHERE workspace_id=$1 AND user_id=$2",
              [workspace, actor],
            )
          ).rows[0]?.role;
      if (!role) deny();
      const manager = owner || role === "admin";
      if (action === "list") {
        const keys = manager
          ? (
              await db.query(
                "SELECT id,scope,created,last_used,calls FROM access_key WHERE workspace_id=$1 AND revoked IS NULL ORDER BY created DESC",
                [workspace],
              )
            ).rows
          : [];
        const history = manager
          ? (
              await db.query(
                "SELECT id,actor,action,created_at,CASE WHEN target ~ '^[a-f0-9-]{36}$' THEN target END reference FROM workspace_audit WHERE workspace_id=$1 ORDER BY id DESC LIMIT 60",
                [workspace],
              )
            ).rows
          : [];
        const checkout = owner
          ? (
              await db.query(
                "SELECT id,tier,expires FROM test_checkout WHERE workspace_id=$1 AND applied IS NULL AND NOT cancelled AND expires>now()",
                [workspace],
              )
            ).rows[0]
          : undefined;
        return {
          role,
          activity: manager
            ? (
                await db.query(
                  "SELECT kind,total,latest FROM activity_count WHERE channel=$1 ORDER BY latest DESC",
                  [workspace],
                )
              ).rows
            : [],
          keys,
          history,
          checkout,
          operator: actor === process.env.OPERATIONS_USER_ID,
          ...(await usage(db, workspace)),
        };
      }
      if (action === "revoke" && manager) {
        const id = uuid(body.id);
        if (
          !(
            await db.query(
              "UPDATE access_key SET revoked=now() WHERE id=$1 AND workspace_id=$2 AND revoked IS NULL",
              [id, workspace],
            )
          ).rowCount
        )
          deny();
        await audit(db, workspace, actor, "key.revoke", id);
        return { ok: true };
      }
      if (!owner) deny();
      if (action === "checkout") {
        const tier = body.tier;
        if ((tier !== "plus" && tier !== "starter") || tier === row.tier)
          invalid();
        if (
          tier === "starter" &&
          (
            await db.query(
              "SELECT count(*)::int n FROM access_key WHERE workspace_id=$1 AND revoked IS NULL",
              [workspace],
            )
          ).rows[0].n > plan(tier).keys
        )
          throw new ConflictException("Revoke excess keys before downgrading");
        await db.query(
          "UPDATE test_checkout SET cancelled=true WHERE workspace_id=$1 AND applied IS NULL AND NOT cancelled",
          [workspace],
        );
        const checkout = (
          await db.query(
            "INSERT INTO test_checkout(workspace_id,actor,tier) VALUES($1,$2,$3) RETURNING id",
            [workspace, actor, tier],
          )
        ).rows[0];
        await audit(db, workspace, actor, "billing.checkout", checkout.id);
        return checkout;
      }
      if (action === "confirm" || action === "cancel") {
        const checkout = uuid(body.id);
        if (
          !(
            await db.query(
              "SELECT 1 FROM test_checkout WHERE workspace_id=$1 AND id=$2 AND actor=$3",
              [workspace, checkout, actor],
            )
          ).rowCount
        )
          deny();
        if (action === "cancel") {
          await db.query(
            "UPDATE test_checkout SET cancelled=true WHERE id=$1 AND applied IS NULL",
            [checkout],
          );
          await audit(db, workspace, actor, "billing.cancel", checkout);
          return { ok: true };
        }
        const event = { checkout, event: checkout, stamp: Date.now() };
        return settle(db, event, sign(event).toString("hex"));
      }
      const limits = plan(row.tier);
      if (action === "caps") {
        const { api, jobs } = body;
        if (
          typeof api !== "number" ||
          typeof jobs !== "number" ||
          !Number.isInteger(api) ||
          !Number.isInteger(jobs) ||
          api < 0 ||
          jobs < 0 ||
          api > limits.api ||
          jobs > limits.jobs
        )
          invalid();
        await db.query(
          "UPDATE workspace SET api_cap=$2,job_cap=$3 WHERE id=$1",
          [workspace, api, jobs],
        );
        await audit(db, workspace, actor, "quota.change");
        return { ok: true };
      }
      if (action === "issue" || action === "rotate") {
        let scope = body.scope;
        if (action === "rotate") {
          const old = (
            await db.query(
              "UPDATE access_key SET revoked=now() WHERE workspace_id=$1 AND id=$2 AND revoked IS NULL RETURNING scope",
              [workspace, uuid(body.id)],
            )
          ).rows[0];
          if (!old) deny();
          scope = old.scope;
        }
        if (scope !== "usage" && scope !== "backtests") invalid();
        if (
          (
            await db.query(
              "SELECT count(*)::int n FROM access_key WHERE workspace_id=$1 AND revoked IS NULL",
              [workspace],
            )
          ).rows[0].n >= limits.keys
        )
          throw new ConflictException("Active key limit reached");
        const token = "sv_" + randomBytes(32).toString("base64url");
        const key = (
          await db.query(
            "INSERT INTO access_key(workspace_id,actor,scope,verifier) VALUES($1,$2,$3,$4) RETURNING id",
            [workspace, actor, scope, verifier(token)],
          )
        ).rows[0];
        await audit(db, workspace, actor, "key." + action, key.id);
        return { token, id: key.id };
      }
      invalid();
    });
  }
}
