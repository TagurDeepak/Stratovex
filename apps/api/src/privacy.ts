import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { deliver, origin, handles } from "./identity.js";

const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export async function privacy(
  db: PoolClient,
  actor: string,
  email: string,
  session: string,
  body: Record<string, unknown>,
) {
  const personal = (
    await db.query("SELECT id FROM workspace WHERE owner_id=$1 AND personal", [
      actor,
    ])
  ).rows[0]?.id;
  if (!personal) throw new ForbiddenException();
  const audit = async (action: string) =>
    db.query(
      "INSERT INTO workspace_audit(workspace_id,actor,action) VALUES($1,$2,$3)",
      [personal, actor, action],
    );
  if (body.action === "export") {
    const read = async (sql: string) => (await db.query(sql, [actor])).rows;
    await audit("privacy.export");
    return {
      generated: new Date(),
      profile: (
        await read('SELECT id,email,name,"createdAt" FROM "user" WHERE id=$1')
      )[0],
      workspaces: await read(
        "SELECT w.id,w.name,coalesce(m.role,'owner') role FROM workspace w LEFT JOIN membership m ON m.workspace_id=w.id AND m.user_id=$1 WHERE owner_id=$1 OR m.user_id IS NOT NULL",
      ),
      keys: await read(
        "SELECT id,workspace_id,scope,created,revoked,calls FROM access_key WHERE actor=$1",
      ),
      preferences: await read(
        "SELECT workspace_id,inbox,email FROM alert_preferences WHERE actor=$1 AND workspace_id IN (SELECT id FROM workspace WHERE owner_id=$1 UNION SELECT workspace_id FROM membership WHERE user_id=$1)",
      ),
      inbox: await read(
        "SELECT i.* FROM inbox_item i JOIN workflow_run r ON i.run=r.id JOIN workflow w ON r.rule=w.id WHERE w.actor=$1 AND w.workspace_id IN (SELECT id FROM workspace WHERE owner_id=$1 UNION SELECT workspace_id FROM membership WHERE user_id=$1)",
      ),
      rules: await read(
        "SELECT workspace_id,name,source,effect,enabled,created FROM workflow WHERE actor=$1 AND workspace_id IN (SELECT id FROM workspace WHERE owner_id=$1 UNION SELECT workspace_id FROM membership WHERE user_id=$1)",
      ),
      audit: await read(
        "SELECT workspace_id,action,created_at FROM workspace_audit WHERE actor=$1",
      ),
      research: await read(
        `SELECT p.workspace_id,p.name,e.seq,e.kind,e.body,e.created,encode(e.content,'base64') file FROM research_entry e JOIN research_project p ON p.id=e.project JOIN workspace w ON w.id=p.workspace_id WHERE e.actor=$1 AND (w.owner_id=$1 OR EXISTS(SELECT 1 FROM membership WHERE workspace_id=w.id AND user_id=$1))`,
      ),
      paper: await read(
        "SELECT workspace_id,portfolio_id,id,result,created_at FROM paper_event WHERE actor=$1 AND workspace_id IN (SELECT id FROM workspace WHERE owner_id=$1 UNION SELECT workspace_id FROM membership WHERE user_id=$1)",
      ),
      jobs: await read(
        "SELECT workspace_id,id,state,created_at FROM backtest_run WHERE actor=$1 AND workspace_id IN (SELECT id FROM workspace WHERE owner_id=$1 UNION SELECT workspace_id FROM membership WHERE user_id=$1)",
      ),
    };
  }
  if (
    (
      await db.query(
        "SELECT id FROM workspace WHERE owner_id=$1 AND NOT personal",
        [actor],
      )
    ).rowCount
  )
    throw new ConflictException(
      "Transfer ownership of all team workspaces first",
    );
  if (body.action === "requestClosure") {
    const token = randomBytes(32).toString("base64url");
    if (
      !(
        await db.query(
          "INSERT INTO closure_challenge(actor,session_id,verifier) VALUES($1,$2,$3) ON CONFLICT(actor) DO UPDATE SET session_id=$2,verifier=$3,issued=now() WHERE closure_challenge.issued<now()-interval '1 minute' RETURNING actor",
          [actor, session, digest(token)],
        )
      ).rowCount
    )
      throw new ConflictException(
        "Wait one minute before requesting a new code",
      );
    if (!handles) await deliver(email, origin + "/#Settings?closure=" + token);
    await audit("privacy.request");
    return handles ? { challenge: token } : { sent: true };
  }
  if (
    body.action !== "close" ||
    body.confirm !== "DELETE" ||
    typeof body.code !== "string" ||
    !(
      await db.query(
        "DELETE FROM closure_challenge WHERE actor=$1 AND session_id=$2 AND verifier=$3 AND issued>now()-interval '10 minutes' RETURNING actor",
        [actor, session, digest(body.code)],
      )
    ).rowCount
  )
    throw new ForbiddenException("Invalid or expired confirmation");
  await db.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE', [actor]);
  await db.query(
    "SELECT id FROM workspace WHERE owner_id=$1 OR id IN (SELECT workspace_id FROM membership WHERE user_id=$1) ORDER BY id FOR UPDATE",
    [actor],
  );
  if (
    (
      await db.query(
        "SELECT id FROM workspace WHERE owner_id=$1 AND NOT personal",
        [actor],
      )
    ).rowCount
  )
    throw new ConflictException("Transfer team ownership first");
  if (
    (await db.query("SELECT 1 FROM pending_paper WHERE actor=$1", [actor]))
      .rowCount
  )
    throw new ConflictException(
      "Cancel pending paper orders or wait for revoked orders to clear",
    );
  await db.query("INSERT INTO closed_account(actor) VALUES($1)", [actor]);
  await db.query(
    "INSERT INTO workspace_audit(workspace_id,actor,action) SELECT workspace_id,$1,'member.closed' FROM membership WHERE user_id=$1",
    [actor],
  );
  await db.query("DELETE FROM membership WHERE user_id=$1", [actor]);
  await db.query(
    "UPDATE access_key SET revoked=now() WHERE actor=$1 AND revoked IS NULL",
    [actor],
  );
  await db.query(
    "UPDATE test_checkout SET cancelled=true WHERE actor=$1 AND applied IS NULL",
    [actor],
  );
  await db.query(
    "UPDATE workflow SET enabled=false,name='Deleted workflow',config='{}',due=NULL WHERE actor=$1",
    [actor],
  );
  await db.query(
    "UPDATE workflow_run SET status='cancelled' WHERE rule IN (SELECT id FROM workflow WHERE actor=$1) AND status IN ('waiting','running','retry')",
    [actor],
  );
  await db.query(
    "UPDATE backtest_run SET state='cancelled',lease_until=NULL WHERE actor=$1 AND state IN ('waiting','running')",
    [actor],
  );
  await db.query(
    "DELETE FROM inbox_item WHERE run IN (SELECT r.id FROM workflow_run r JOIN workflow w ON r.rule=w.id WHERE w.actor=$1)",
    [actor],
  );
  await db.query("DELETE FROM alert_preferences WHERE actor=$1", [actor]);
  await db.query(
    "DELETE FROM research_ticket WHERE actor=$1 OR entry IN (SELECT seq FROM research_entry e JOIN research_project p ON p.id=e.project WHERE p.workspace_id=$2)",
    [actor, personal],
  );
  await db.query(
    "DELETE FROM research_entry WHERE project IN (SELECT id FROM research_project WHERE workspace_id=$1)",
    [personal],
  );
  await db.query("DELETE FROM research_project WHERE workspace_id=$1", [
    personal,
  ]);
  await db.query("DELETE FROM sol_watch WHERE workspace_id=$1", [personal]);
  await db.query("DELETE FROM invitation WHERE email=$1", [email]);
  await db.query('DELETE FROM session WHERE "userId"=$1', [actor]);
  await db.query('DELETE FROM account WHERE "userId"=$1', [actor]);
  await db.query('DELETE FROM "twoFactor" WHERE "userId"=$1', [actor]);
  await db.query("DELETE FROM verification WHERE identifier=$1 OR value=$2", [
    email,
    actor,
  ]);
  await db.query(
    `UPDATE "user" SET name='Deleted user',email=$2,"emailVerified"=false,image=NULL,"twoFactorEnabled"=false WHERE id=$1`,
    [actor, randomUUID() + "@deleted.invalid"],
  );
  await audit("privacy.closed");
  return { closed: true };
}
