import { pool } from "../dist/identity.js";
import { recover } from "../dist/exchange.js";

const [, , mode, workspace] = process.argv;
const db = await pool.connect();
if (mode === "interrupt") {
  await db.query("BEGIN");
  await db.query("SELECT id FROM workspace WHERE id=$1 FOR UPDATE", [workspace]);
  await db.query(
    `INSERT INTO exchange_event(workspace_id,seq,actor,request,command,settlement,digest,engine,queue_ms)
     SELECT workspace_id,seq+1,actor,gen_random_uuid(),command,settlement,digest,engine,0
     FROM exchange_event WHERE workspace_id=$1 ORDER BY seq DESC LIMIT 1`,
    [workspace],
  );
  process.exit(0);
}
const { state } = await recover(db, workspace, false);
console.log(JSON.stringify(state));
db.release();
await pool.end();
