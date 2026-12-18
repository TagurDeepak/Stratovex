import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
export const sample = "So11111111111111111111111111111111111111112";
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function validateKey(
  value: unknown,
  bytes: number,
): asserts value is string {
  if (typeof value !== "string" || value.length > 88 || value.length < bytes)
    throw new BadRequestException("Invalid public identifier");
  let n = 0n;
  for (const c of value) {
    const digit = alphabet.indexOf(c);
    if (digit < 0) throw new BadRequestException("Expected Base58");
    n = n * 58n + BigInt(digit);
  }
  const length =
    (value.match(/^1*/)?.[0].length ?? 0) +
    (n ? Math.ceil(n.toString(16).length / 2) : 0);
  if (length !== bytes)
    throw new BadRequestException("Wrong identifier length");
}
export type Observation = {
  signature: string;
  slot: number;
  status: "confirmed" | "finalized" | "unresolved";
  failed: boolean;
};
type Status = { slot: number; confirmationStatus: string; err: unknown };
function observation(signature: string, row: Status): Observation {
  validateKey(signature, 64);
  if (
    !Number.isSafeInteger(row.slot) ||
    row.slot < 0 ||
    !["confirmed", "finalized"].includes(row.confirmationStatus)
  )
    throw new Error("Unexpected RPC status");
  return {
    signature,
    slot: row.slot,
    status: row.confirmationStatus === "finalized" ? "finalized" : "confirmed",
    failed: row.err !== null,
  };
}
function fixture(i: number, final: boolean): Observation {
  return {
    signature: "1".repeat(62) + "6" + alphabet[i + 1],
    slot: 10000 + i,
    status: final ? "finalized" : "confirmed",
    failed: false,
  };
}
export function fixturePage(scan: number) {
  const head = Math.min(48, scan + 2);
  return Array.from({ length: head + 1 }, (_, i) =>
    fixture(head - i, i > 0 || scan > 46),
  );
}
let requests: number[] = [];
let blockedUntil = 0;
async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const now = Date.now();
  requests = requests.filter((t) => now - t < 10000);
  if (requests.length >= 24 || now < blockedUntil)
    throw new ServiceUnavailableException(
      "Devnet rate limit · Try again shortly",
    );
  requests.push(now);
  try {
    const response = await fetch("https://api.devnet.solana.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    if (response.status === 429) blockedUntil = Date.now() + 30000;
    if (!response.ok || !response.body) throw Error();
    let size = 0;
    const chunks = [];
    for await (const part of response.body) {
      size += part.length;
      if (size > 2000000) throw Error();
      chunks.push(part);
    }
    const payload = JSON.parse(Buffer.concat(chunks).toString());
    if (payload.id !== 1 || payload.error || !("result" in payload))
      throw Error();
    return payload.result;
  } catch {
    throw new ServiceUnavailableException(
      "Devnet unavailable, unsupported response or RPC limit reached",
    );
  }
}

export function network() {
  const mode = process.env.SOLANA_NETWORK ?? "demo";
  if (mode !== "demo" && mode !== "devnet")
    throw new ServiceUnavailableException("Unsupported Solana network");
  return mode;
}
export async function signatures(
  address: string,
  scan: number,
  before?: string,
  until?: string,
) {
  if (network() === "demo") {
    if (address !== sample)
      throw new BadRequestException("Use the sample address in demo mode");
    return fixturePage(scan);
  }
  const rows = await rpc<(Status & { signature: string })[]>(
    "getSignaturesForAddress",
    [
      address,
      {
        limit: 50,
        commitment: "confirmed",
        before: before ?? undefined,
        until: until ?? undefined,
      },
    ],
  );
  return rows.map((row) => observation(row.signature, row));
}
export async function reconcile(pending: Observation[]) {
  if (!pending.length || network() === "demo") return [];
  const result = await rpc<{ value: (Status | null)[] }>(
    "getSignatureStatuses",
    [pending.map((p) => p.signature), { searchTransactionHistory: true }],
  );
  return pending.map((p, i) => {
    const row = result.value[i];
    if (!row || row.confirmationStatus === "processed")
      return { ...p, status: "unresolved" as const };
    return observation(p.signature, row);
  });
}
export async function account(address: string) {
  const activity = await signatures(address, 0);
  if (network() === "demo")
    return {
      activity,
      slot: 10002,
      owner: "Synthetic wallet",
      lamports: "3250000000",
      tokens: [{ mint: sample, amount: "4.25" }],
    };
  const info = await rpc<{
    context: { slot: number };
    value: { owner: string; lamports: number } | null;
  }>("getAccountInfo", [
    address,
    {
      encoding: "base64",
      dataSlice: { offset: 0, length: 0 },
      commitment: "confirmed",
    },
  ]);
  if (!info.value)
    throw new BadRequestException("Account unavailable on Devnet");
  const tokens = [];
  for (const programId of [
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  ]) {
    const balances = await rpc<{
      value: {
        account: {
          data: {
            parsed: {
              info: { mint: string; tokenAmount: { uiAmountString: string } };
            };
          };
        };
      }[];
    }>("getTokenAccountsByOwner", [
      address,
      { programId },
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]);
    for (const item of balances.value) {
      const token = item.account.data.parsed.info;
      tokens.push({
        mint: token.mint,
        amount: token.tokenAmount.uiAmountString,
      });
    }
  }
  return {
    activity,
    slot: info.context.slot,
    owner: info.value.owner,
    lamports: Number.isSafeInteger(info.value.lamports)
      ? String(info.value.lamports)
      : "Beyond safe integer range",
    tokens,
  };
}
export async function transaction(signature: string) {
  if (network() === "demo") {
    const row = fixturePage(47).find((item) => item.signature === signature);
    if (!row) throw new BadRequestException("Unknown demo signature");
    return {
      ...row,
      status: "finalized",
      fee: 5000,
      accounts: [sample],
      programs: ["Synthetic transfer"],
    };
  }
  const result = await rpc<{
    slot: number;
    meta: { fee: number; err: unknown } | null;
    transaction: {
      message: {
        accountKeys: { pubkey: string }[];
        instructions: { programId: string }[];
      };
    };
  } | null>("getTransaction", [
    signature,
    {
      commitment: "finalized",
      encoding: "jsonParsed",
      maxSupportedTransactionVersion: 0,
    },
  ]);
  if (!result?.meta)
    throw new BadRequestException(
      "Transaction unavailable or awaiting finality",
    );
  return {
    signature,
    slot: result.slot,
    status: "finalized",
    failed: result.meta.err !== null,
    fee: result.meta.fee,
    accounts: result.transaction.message.accountKeys.map((a) => a.pubkey),
    programs: result.transaction.message.instructions.map((i) => i.programId),
  };
}
