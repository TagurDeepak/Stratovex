import { decimal, parseAmount, product, type Result } from "./accounting.js";

export type Instruction = {
  side: "buy" | "sell";
  symbol: string;
  quantity: string;
  kind: "market" | "limit" | "stop";
  trigger?: string;
};
export type Pending = Instruction & { id: string; reserved: string };
export type Policy = { maxOrder: string; maxPosition: string };
export function eligible(order: Instruction, price: bigint) {
  if (order.kind === "market") return true;
  const level = parseAmount(order.trigger);
  const buy = order.side === "buy";
  return order.kind === "limit"
    ? buy
      ? price <= level
      : price >= level
    : buy
      ? price >= level
      : price <= level;
}
export function decide(
  order: Instruction,
  quote: { price: string; time: number; source: string },
  policy: Policy,
  cash: bigint,
  held: bigint,
  open: Pending[],
): Result {
  const { symbol, side, trigger } = order;
  const buy = side === "buy";
  const qty = parseAmount(order.quantity);
  const price = parseAmount(quote.price);
  const level = trigger ? parseAmount(trigger) : price;
  const executable = eligible(order, price);
  const gross = product(qty, executable ? price : level);
  const fee = (gross + 500n) / 1000n;
  const reject = (reason: string): Result => ({
    ...order,
    status: "rejected",
    reason,
  });
  if (gross < 10000n || gross > parseAmount(policy.maxOrder))
    return reject("Outside order value limits");
  let available = buy ? cash : held;
  let exposure = product(held, price) + gross;
  for (const other of open) {
    if (other.side === side && (buy || other.symbol === symbol))
      available -= parseAmount(other.reserved);
    if (other.side === "buy" && other.symbol === symbol)
      exposure += product(
        parseAmount(other.quantity),
        parseAmount(other.trigger),
      );
  }
  if (buy && exposure > parseAmount(policy.maxPosition))
    return reject("Position limit exceeded");
  const debit = buy ? gross + fee : qty;
  if (debit > available)
    return reject("Insufficient available " + (buy ? "USD" : symbol));
  if (!executable) {
    if (open.length >= 50) return reject("Maximum 50 pending orders");
    return { ...order, status: "open", reserved: decimal(debit) };
  }
  return {
    ...order,
    ...quote,
    status: "filled",
    gross: decimal(gross),
    fee: decimal(fee),
  };
}

type Series = {
  asset: string;
  value: number;
  bars: { time: number; close: number }[];
};
const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
function covariance(a: number[], b: number[]) {
  const x = mean(a),
    y = mean(b);
  return (
    a.reduce((sum, v, i) => sum + (v - x) * (b[i] - y), 0) / (a.length - 1)
  );
}
export function analytics(series: Series[], equity: number) {
  if (!series.length || !(equity > 0)) return null;
  const n = 120;
  const end = series[0].bars.at(-1)?.time;
  if (end === undefined) return null;
  const returns: number[][] = [];
  for (const item of series) {
    const bars = item.bars.slice(-n - 1);
    if (
      bars.length !== n + 1 ||
      bars.some(
        (bar, i) => bar.time !== end - (n - i) * 60000 || bar.close <= 0,
      )
    )
      return null;
    returns.push(bars.slice(1).map((bar, i) => bar.close / bars[i].close - 1));
  }
  const correlations = [];
  for (const [i, a] of returns.entries()) {
    for (let j = 0; j < i; j++) {
      const b = returns[j];
      const scale = Math.sqrt(covariance(a, a) * covariance(b, b));
      correlations.push({
        pair: series[j].asset + "/" + series[i].asset,
        value: scale ? covariance(a, b) / scale : null,
      });
    }
  }
  const changes = returns[0].map((_, i) =>
    series.reduce((sum, s, j) => sum + (returns[j][i] * s.value) / equity, 0),
  );
  let index = 1,
    peak = 1,
    drawdown = 0;
  for (const change of changes) {
    index *= 1 + change;
    peak = Math.max(peak, index);
    drawdown = Math.max(drawdown, 1 - index / peak);
  }
  const losses = changes.map((r) => -r * equity).sort((a, b) => a - b);
  return {
    volatility: Math.sqrt(covariance(changes, changes)) * 100,
    drawdown: drawdown * 100,
    var95: Math.max(0, losses[Math.ceil(0.95 * n) - 1]),
    correlations,
    end,
  };
}
