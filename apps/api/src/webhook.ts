import { createHmac } from "node:crypto";
import { resolve4 } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";

export class UnsafeTarget extends Error {}
export function configured() {
  const value = process.env.WORKFLOW_WEBHOOK_URL;
  const secret = process.env.WORKFLOW_WEBHOOK_SECRET;
  if (!value || !secret || secret.length < 32) return;
  try {
    return validate(value);
  } catch {
    return;
  }
}
export function validate(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UnsafeTarget();
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    url.href !== value ||
    !/^([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/.test(url.hostname) ||
    isIP(url.hostname) ||
    /\.(localhost|local|internal|home|lan|invalid)$/.test(url.hostname)
  )
    throw new UnsafeTarget();
  return url;
}
export function pin(addresses: string[]) {
  if (
    !addresses.length ||
    addresses.some((ip) => {
      if (isIP(ip) !== 4 || ip === "168.63.129.16") return true;
      const [a, b, c] = ip.split(".").map(Number);
      return (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        a >= 224 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
        (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
        (a === 203 && b === 0 && c === 113)
      );
    })
  )
    throw new UnsafeTarget();
  return addresses[0];
}
export function sign(secret: string, stamp: string, id: string, body: string) {
  return createHmac("sha256", secret)
    .update(stamp + "." + id + "." + body)
    .digest("hex");
}
export async function sendHook(
  target: string,
  id: string,
  body: string,
  transport = { resolve4, request },
) {
  const url = configured();
  if (!url || url.href !== target) throw new UnsafeTarget();
  const signal = AbortSignal.timeout(5000);
  const address = pin(
    await Promise.race([
      transport.resolve4(url.hostname),
      new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(Error()), { once: true }),
      ),
    ]),
  );
  const stamp = String(Math.floor(Date.now() / 1000));
  const signature = sign(process.env.WORKFLOW_WEBHOOK_SECRET!, stamp, id, body);
  return new Promise<void>((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: "POST",
        signal,
        agent: false,
        family: 4,
        servername: url.hostname,
        lookup: (_host, _opts, cb) => cb(null, address, 4),
        rejectUnauthorized: true,
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": id,
          "X-Stratovex-Time": stamp,
          "X-Stratovex-Signature": "sha256=" + signature,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.destroy();
        if (status >= 200 && status < 300) resolve();
        else if (status >= 300 && status < 400) reject(new UnsafeTarget());
        else reject(Error());
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
