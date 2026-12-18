import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Header,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
  ConflictException,
} from "@nestjs/common";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { IncomingMessage } from "node:http";
import { fromNodeHeaders } from "better-auth/node";
import { allowedAccount, identity, origin, pool } from "./identity.js";
import { synthetic } from "./markets.js";

const worker = fileURLToPath(
  new URL("../../../services/quant-worker/strategies.py", import.meta.url),
);
const hash = (data: string) => createHash("sha256").update(data).digest("hex");
const uuid = (value: unknown) =>
  typeof value === "string" &&
  /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
let running = 0;
async function evaluate(template: string, params: unknown, series: number[][]) {
  if (running >= 3)
    throw new ServiceUnavailableException("Strategy workers busy");
  running++;
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const failed = () =>
        reject(new ServiceUnavailableException("Python worker unavailable"));
      const child = execFile(
        process.env.STRATEGY_PYTHON || "python",
        ["-I", "-B", worker],
        {
          windowsHide: true,
          timeout: 8000,
          maxBuffer: 128000,
          env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
        },
        (error, stdout) => {
          if (error) return failed();
          try {
            const result = JSON.parse(stdout);
            if (Array.isArray(result) && result.length === series[0].length)
              resolve(result);
            else
              reject(
                new BadRequestException(result.error ?? "Invalid strategy"),
              );
          } catch {
            failed();
          }
        },
      );
      child.stdin?.on("error", failed);
      child.stdin?.end(JSON.stringify({ template, params, series }));
    });
  } finally {
    running--;
  }
}

@Controller("strategies")
export class Strategies {
  @Post()
  @Header("Cache-Control", "no-store")
  async execute(
    @Req() req: IncomingMessage,
    @Body() body: Record<string, unknown>,
  ) {
    if (!process.env.DATABASE_URL)
      throw new ServiceUnavailableException(
        "Configure PostgreSQL to use Strategy Lab",
      );
    if (req.headers.origin !== origin || req.headers["x-stratovex"] !== "1")
      throw new ForbiddenException();
    const session = await identity().api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session || !allowedAccount(session.user)) throw new UnauthorizedException();
    const actor = session.user.id;
    const {
      workspace,
      action,
      id,
      name,
      template,
      params,
      assets,
      frequency,
      start,
      end,
    } = body ?? {};
    if (!uuid(workspace)) throw new BadRequestException();
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const access = await db.query(
        `SELECT CASE WHEN owner_id=$2 THEN 'owner' ELSE (SELECT role FROM membership WHERE workspace_id=w.id AND user_id=$2) END role FROM workspace w WHERE id=$1 FOR UPDATE`,
        [workspace, actor],
      );
      const role = access.rows[0]?.role;
      if (!role) throw new ForbiddenException();
      if (action === "list") {
        const versions = (
          await db.query(
            "SELECT id,name,version FROM strategy_version WHERE workspace_id=$1 ORDER BY name,version DESC",
            [workspace],
          )
        ).rows;
        await db.query("COMMIT");
        return { role, versions };
      }
      const previous = uuid(id)
        ? (
            await db.query(
              "SELECT * FROM strategy_version WHERE workspace_id=$1 AND id=$2",
              [workspace, id],
            )
          ).rows[0]
        : undefined;
      if (id !== undefined && !previous) throw new ForbiddenException();
      if (action === "read" && previous) {
        await db.query("COMMIT");
        return previous;
      }
      if (role === "viewer") throw new ForbiddenException();
      if (action === "replay" && previous) {
        const { config, dataset } = previous;
        if (config.engine !== hash(await readFile(worker, "utf8")))
          throw new ConflictException("Worker revision unavailable");
        const signals = await evaluate(config.template, config.params, dataset);
        await db.query("COMMIT");
        return { signals };
      }
      if (
        action !== "save" ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 80 ||
        typeof template !== "string" ||
        template.length > 32 ||
        !params ||
        typeof params !== "object" ||
        JSON.stringify(params).length > 256 ||
        !Array.isArray(assets) ||
        assets.length < 1 ||
        assets.length > 2 ||
        new Set(assets).size !== assets.length ||
        assets.some(
          (a) =>
            typeof a !== "string" ||
            !["SOL", "BTC", "ETH", "JUP", "RAY", "LINK"].includes(a),
        ) ||
        typeof frequency !== "number" ||
        ![1, 5, 15].includes(frequency) ||
        typeof start !== "number" ||
        typeof end !== "number" ||
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        end > 720 ||
        end <= start ||
        start % frequency ||
        end % frequency
      )
        throw new BadRequestException(
          "Check the name, assets and aligned range within 0–720 minutes",
        );
      const latest = (
        await db.query(
          "SELECT id,version FROM strategy_version WHERE workspace_id=$1 AND name=$2 ORDER BY version DESC LIMIT 1",
          [workspace, name.trim()],
        )
      ).rows[0];
      if (latest && latest.id !== id)
        throw new ConflictException(
          "Open the latest version or choose a new name",
        );
      const series = assets.map((asset) =>
        Array.from(
          { length: (end - start) / frequency },
          (_, i) => synthetic(asset, start + (i + 1) * frequency - 1).close,
        ),
      );
      const engine = hash(await readFile(worker, "utf8"));
      const signals = await evaluate(template, params, series);
      const config = {
        template,
        params,
        assets,
        frequency,
        start,
        end,
        engine,
        seed: null,
        source: "Synthetic replay",
        datasetVersion: hash(
          JSON.stringify({ assets, frequency, start, end, series }),
        ),
        epoch: Date.UTC(2026, 11, 17),
      };
      const saved = await db.query(
        `INSERT INTO strategy_version(workspace_id,actor,name,version,parent,config,dataset,signals) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          workspace,
          actor,
          name.trim(),
          (latest?.version ?? 0) + 1,
          id ?? null,
          config,
          JSON.stringify(series),
          JSON.stringify(signals),
        ],
      );
      await db.query("COMMIT");
      return saved.rows[0];
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
}
