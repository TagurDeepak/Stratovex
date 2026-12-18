// Start from apps/api. Render terminates TLS at its public edge.
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
const publicPort = process.env.PORT || "10000";
const internal = process.env.INTERNAL_PORT || "4000";
const hosted = !!process.env.RENDER_EXTERNAL_URL;
const origin = process.env.RENDER_EXTERNAL_URL || process.env.WEB_ORIGIN;
if (
  !origin ||
  !process.env.DATABASE_URL ||
  !process.env.BETTER_AUTH_SECRET ||
  (hosted && !origin.startsWith("https://")) ||
  publicPort === internal
)
  throw Error("Invalid public host, database, auth or port settings");
const env = {
  ...process.env,
  WEB_ORIGIN: origin,
  PORT: internal,
  API_BIND: "local",
  DEMO_MARKET_EVENTS: "off",
  STREAM_MODE: "embedded",
  LOCAL_MAILBOX: hosted ? "false" : process.env.LOCAL_MAILBOX,
};
execFileSync(process.execPath, ["dist/migrate.js"], { env, stdio: "inherit" });
const api = spawn(process.execPath, ["dist/main.js"], {
  env,
  stdio: "inherit",
});
const web = spawn(
  process.execPath,
  [
    resolve(root, "node_modules/next/dist/bin/next"),
    "start",
    resolve(root, "apps/web"),
    "-H",
    hosted ? "0.0.0.0" : "127.0.0.1",
    "-p",
    publicPort,
  ],
  {
    stdio: "inherit",
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      STRATOVEX_API_ORIGIN: "http://127.0.0.1:" + internal,
      STRATOVEX_BUILD_DIR: process.env.STRATOVEX_BUILD_DIR,
    },
  },
);
let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  if (process.connected) process.disconnect();
  process.exitCode = code;
  for (const child of [api, web]) if (child.exitCode === null) child.kill();
}
for (const child of [api, web]) child.once("exit", () => shutdown(1));
process.once("SIGTERM", () => shutdown(0));
process.once("SIGINT", () => shutdown(0));
process.on("message", (msg) => {
  if (msg === "stop") shutdown(0);
});
