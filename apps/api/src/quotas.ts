import { HttpException } from "@nestjs/common";
import type { PoolClient } from "pg";

export function plan(tier: string) {
  return tier === "plus"
    ? { api: 1000, jobs: 100, keys: 10 }
    : { api: 100, jobs: 20, keys: 2 };
}
export async function usage(db: PoolClient, workspace: string) {
  const row = (
    await db.query(
      `SELECT tier,api_cap,job_cap,coalesce(api,0) api,coalesce(jobs,0) jobs FROM workspace w LEFT JOIN daily_usage d ON d.workspace_id=w.id AND day=(now() AT TIME ZONE 'UTC')::date WHERE w.id=$1`,
      [workspace],
    )
  ).rows[0];
  const limits = plan(row.tier);
  return {
    tier: row.tier,
    limits,
    used: { api: row.api, jobs: row.jobs },
    caps: {
      api: Math.min(row.api_cap ?? limits.api, limits.api),
      jobs: Math.min(row.job_cap ?? limits.jobs, limits.jobs),
    },
  };
}
// Called under the same workspace lock and transaction as the metered operation.
export async function consume(
  db: PoolClient,
  workspace: string,
  kind: "api" | "jobs",
) {
  const { caps, used } = await usage(db, workspace);
  if (used[kind] >= caps[kind])
    throw new HttpException("Daily workspace quota reached", 429);
  await db.query(
    `INSERT INTO daily_usage(workspace_id,${kind}) VALUES($1,1) ON CONFLICT(workspace_id,day) DO UPDATE SET ${kind}=daily_usage.${kind}+1`,
    [workspace],
  );
}
