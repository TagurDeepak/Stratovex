import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import type { Book, Command, Plan } from "./book.js";

export const binary = fileURLToPath(
  new URL(
    "../../../services/exchange-engine/match" +
      (process.platform === "win32" ? ".exe" : ""),
    import.meta.url,
  ),
);
export const compiled = existsSync(binary);
export function wire(state: Book, c: Command, budget: number) {
  const line = (id: number, o: Command) =>
    "cancel" in o
      ? [o.cancel, o.account, 0, 0, 0]
      : [id, o.account, o.side === "buy" ? 1 : -1, o.price, o.qty];
  return (
    [
      state.orders.length,
      ...state.orders.flatMap((o) => line(o.id, o)),
      ...line(0, c),
      budget,
    ].join(" ") + "\n"
  );
}
export function native(input: string) {
  return new Promise<Plan>((resolve, reject) => {
    const child = execFile(
      binary,
      [],
      { windowsHide: true, timeout: 2500, maxBuffer: 16384 },
      (error, stdout) => {
        if (error) return reject(error);
        try {
          const plan = JSON.parse(stdout);
          if (!plan) throw Error();
          resolve(plan);
        } catch (e) {
          reject(e);
        }
      },
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(input);
  });
}
