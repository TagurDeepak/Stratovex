import { BadRequestException } from "@nestjs/common";

const unit = 1000000n;
export function parseAmount(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,10}(\.\d{1,6})?$/.test(value))
    throw new BadRequestException("Use up to six decimal places");
  const [whole, part = ""] = value.split(".");
  const amount = BigInt(whole) * unit + BigInt(part.padEnd(6, "0"));
  if (amount <= 0n) throw new BadRequestException("Amount must be positive");
  return amount;
}
export function decimal(value: bigint) {
  const n = value < 0n ? -value : value;
  return (
    (value < 0n ? "-" : "") +
    String(n / unit) +
    "." +
    String(n % unit).padStart(6, "0")
  );
}
export function product(quantity: bigint, price: bigint) {
  return (quantity * price + unit / 2n) / unit;
}
export type Entry = {
  asset: string;
  debit: string;
  credit: string;
  amount: string;
};
export type Result = {
  status: "allocated" | "filled" | "rejected" | "open" | "cancelled" | "policy";
  kind?:string;
  trigger?:string;
  reserved?:string;
  orderId?:string;
  maxOrder?:string;
  maxPosition?:string;
  reason?: string;
  symbol?: string;
  side?: string;
  quantity?: string;
  price?: string;
  gross?: string;
  fee?: string;
  time?: number;
  source?: string;
};
export function postings(result: Result) {
  const entries: Entry[] = [];
  function move(asset: string, debit: string, credit: string, amount: bigint) {
    if (amount > 0n)
      entries.push({ asset, debit, credit, amount: String(amount) });
  }
  if (result.status === "allocated")
    move("USD", "issuer", "available", parseAmount(result.quantity));
  if(result.reserved){
    const asset=result.side==="buy"?"USD":result.symbol!;
    const opening=result.status==="open";
    move(asset,opening?"available":"reserved",opening?"reserved":"available",parseAmount(result.reserved));
  }
  if (result.status === "filled") {
    const buy = result.side === "buy";
    const symbol = result.symbol!;
    const quantity = parseAmount(result.quantity),
      gross = parseAmount(result.gross);
    const fee = result.fee === "0.000000" ? 0n : parseAmount(result.fee);
    move(
      buy ? "USD" : symbol,
      "available",
      "reserved",
      buy ? gross + fee : quantity,
    );
    move(
      symbol,
      buy ? "venue" : "reserved",
      buy ? "available" : "venue",
      quantity,
    );
    move("USD", buy ? "reserved" : "venue", buy ? "venue" : "available", gross);
    move("USD", buy ? "reserved" : "available", "fees", fee);
  }
  return entries;
}
export function replay(rows: { result: Result; entries: Entry[] }[]) {
  let cash = 0n,
    realized = 0n;
  const positions = new Map<string, { quantity: bigint; cost: bigint }>();
  const balances = new Map<string, bigint>();
  const holds=new Map<string,bigint>();
  for (const { result, entries } of rows) {
    if(result.reserved){
      const asset=result.side==="buy"?"USD":result.symbol!;
      const amount=parseAmount(result.reserved);
      holds.set(asset,(holds.get(asset)??0n)+(result.status==="open"?amount:-amount));
    }
    const expected = postings(result);
    if (
      entries.length !== expected.length ||
      expected.some(
        (line, i) =>
          line.amount !== entries[i].amount ||
          line.asset !== entries[i].asset ||
          line.debit !== entries[i].debit ||
          line.credit !== entries[i].credit,
      )
    )
      throw Error("Ledger mismatch");
    for (const entry of entries) {
      for (const [account, sign] of [
        [entry.debit, -1n],
        [entry.credit, 1n],
      ] as const) {
        if (account !== "available" && account !== "reserved") continue;
        const key = entry.asset + account;
        const next = (balances.get(key) ?? 0n) + sign * BigInt(entry.amount);
        if (next < 0n) throw Error("Negative paper balance");
        balances.set(key, next);
      }
    }
    if (result.status === "allocated") cash += parseAmount(result.quantity);
    if (result.status !== "filled") continue;
    const symbol = result.symbol!;
    const position = positions.get(symbol) ?? { quantity: 0n, cost: 0n };
    const qty = parseAmount(result.quantity),
      gross = parseAmount(result.gross);
    const fee = result.fee === "0.000000" ? 0n : parseAmount(result.fee);
    if (result.side === "buy") {
      cash -= gross + fee;
      position.quantity += qty;
      position.cost += gross + fee;
    } else {
      const relieved =
        (position.cost * qty + position.quantity / 2n) / position.quantity;
      position.cost -= relieved;
      position.quantity -= qty;
      cash += gross - fee;
      realized += gross - fee - relieved;
    }
    positions.set(symbol, position);
  }
  function verify(asset: string, quantity: bigint) {
    if (
      (balances.get(asset + "available") ?? 0n)+(holds.get(asset)??0n) !== quantity ||
      (balances.get(asset + "reserved")??0n)!==(holds.get(asset)??0n)
    )
      throw Error("Reconciliation failed");
  }
  verify("USD", cash);
  for (const [symbol, p] of positions) verify(symbol, p.quantity);
  return { cash, realized, positions,holds };
}
