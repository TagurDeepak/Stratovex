export type Order = {
  account: number;
  side: "buy" | "sell";
  price: number;
  qty: number;
};
export type Command = Order | { account: number; cancel: number };
type Resting = Order & { id: number };
export type Plan = { fills: [number, number][]; rest: number; cancel: number };
export function initial() {
  return {
    seq: 0,
    orders: [] as Resting[],
    accounts: Array.from({ length: 3 }, () => ({
      usd: 10000000,
      sol: 100,
      heldUsd: 0,
      heldSol: 0,
    })),
  };
}
export type Book = ReturnType<typeof initial>;
function valid(condition: boolean): asserts condition {
  if (!condition)
    throw Error("Invalid order, unavailable balance or open order limit");
}
function integer(n: number, min: number, max: number) {
  return Number.isSafeInteger(n) && n >= min && n <= max;
}
export function reserve(state: Book, c: Command) {
  const a = state.accounts[c.account];
  valid(integer(c.account, 0, 2));
  if ("cancel" in c) {
    valid(
      state.orders.some((o) => o.id === c.cancel && o.account === c.account),
    );
    return 0;
  }
  valid(
    integer(c.price, 0, 1000000) &&
      integer(c.qty, 1, 100) &&
      (c.side === "buy" || c.side === "sell"),
  );
  if (c.side === "buy") {
    const amount = c.price ? c.qty * c.price : a.usd;
    valid(amount > 0 && amount <= a.usd);
    return amount;
  }
  valid(c.qty <= a.sol);
  return c.qty;
}
export function reference(orders: Resting[], c: Command, budget: number): Plan {
  const fills: Plan["fills"] = [];
  if ("cancel" in c) return { fills, rest: 0, cancel: c.cancel };
  const buy = c.side === "buy";
  const opposite = orders
    .filter((o) => o.side !== c.side)
    .sort(
      (a, b) => (buy ? a.price - b.price : b.price - a.price) || a.id - b.id,
    );
  let left = c.qty;
  for (const maker of opposite) {
    if (
      !left ||
      (c.price && (buy ? maker.price > c.price : maker.price < c.price))
    )
      break;
    if (maker.account === c.account) return { fills, rest: 0, cancel: 0 };
    const qty = Math.min(
      left,
      maker.qty,
      buy ? Math.floor(budget / maker.price) : left,
    );
    if (!qty) break;
    fills.push([maker.id, qty]);
    left -= qty;
    if (buy) budget -= maker.price * qty;
  }
  return { fills, rest: c.price ? left : 0, cancel: 0 };
}
export function apply(state: Book, c: Command, native?: Plan) {
  const amount = reserve(state, c);
  const expected = reference(state.orders, c, amount);
  if (native && JSON.stringify(native) !== JSON.stringify(expected))
    throw Error("Native plan mismatch");
  const plan = native ?? expected;
  valid(
    state.orders.length -
      plan.fills.filter(
        ([id, n]) => state.orders.find((o) => o.id === id)?.qty === n,
      ).length +
      (plan.rest ? 1 : 0) <=
      200,
  );
  const seq = ++state.seq;
  const incoming = state.accounts[c.account];
  const fills: {
    id: string;
    maker: number;
    taker: number;
    buyer: number;
    seller: number;
    qty: number;
    price: number;
  }[] = [];
  let expired = 0;
  if ("cancel" in c) {
    const o = state.orders.find((o) => o.id === plan.cancel)!;
    if (o.side === "buy") {
      incoming.heldUsd -= o.price * o.qty;
      incoming.usd += o.price * o.qty;
    } else {
      incoming.heldSol -= o.qty;
      incoming.sol += o.qty;
    }
    o.qty = 0;
  } else {
    const buy = c.side === "buy";
    if (buy) incoming.usd -= amount;
    else incoming.sol -= amount;
    let remaining = amount;
    expired = c.qty - plan.rest;
    for (const [id, qty] of plan.fills) {
      const maker = state.orders.find((o) => o.id === id)!;
      const other = state.accounts[maker.account];
      const cost = maker.price * qty;
      maker.qty -= qty;
      expired -= qty;
      if (buy) {
        other.heldSol -= qty;
        other.usd += cost;
        incoming.sol += qty;
        remaining -= cost;
      } else {
        other.heldUsd -= cost;
        other.sol += qty;
        incoming.usd += cost;
        remaining -= qty;
      }
      fills.push({
        id: seq + "." + (fills.length + 1),
        maker: id,
        taker: seq,
        buyer: buy ? c.account : maker.account,
        seller: buy ? maker.account : c.account,
        qty,
        price: maker.price,
      });
    }
    if (plan.rest) state.orders.push({ ...c, qty: plan.rest, id: seq });
    if (buy) {
      incoming.heldUsd += plan.rest * c.price;
      incoming.usd += remaining - plan.rest * c.price;
    } else {
      incoming.heldSol += plan.rest;
      incoming.sol += remaining - plan.rest;
    }
  }
  state.orders = state.orders.filter((o) => o.qty > 0);
  check(state);
  return { seq, fills, expired, rest: plan.rest, cancel: plan.cancel };
}
export function check(state: Book) {
  let usd = 0,
    sol = 0;
  state.accounts.forEach((a, i) => {
    const own = state.orders.filter((o) => o.account === i);
    valid(Object.values(a).every((n) => Number.isSafeInteger(n) && n >= 0));
    valid(
      a.heldUsd ===
        own.reduce((n, o) => n + (o.side === "buy" ? o.price * o.qty : 0), 0),
    );
    valid(
      a.heldSol ===
        own.reduce((n, o) => n + (o.side === "sell" ? o.qty : 0), 0),
    );
    usd += a.usd + a.heldUsd;
    sol += a.sol + a.heldSol;
  });
  valid(usd === 30000000 && sol === 300);
}
