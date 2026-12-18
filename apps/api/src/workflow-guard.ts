import { ForbiddenException } from "@nestjs/common";
import type { PoolClient } from "pg";
export async function checkRun(
  db: PoolClient,
  workspace: string,
  actor: string,
  key: unknown,
  effect: string,
) {
  const active = await db.query(
    `SELECT 1 FROM workflow_run r JOIN workflow w ON w.id=r.rule WHERE r.id=$1 AND w.workspace_id=$2 AND w.actor=$3 AND w.effect=$4 AND w.enabled AND r.status='running' AND r.due>now() FOR UPDATE OF r`,
    [key, workspace, actor, effect],
  );
  if (!active.rowCount) throw new ForbiddenException();
}
