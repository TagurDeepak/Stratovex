import test from "node:test";
import { execFileSync } from "node:child_process";
import { compiled, binary, wire } from "../dist/native.js";
import assert from "node:assert/strict";
import { initial, apply, reference, reserve, check } from "../dist/book.js";
const order = (account, side, price, qty) => ({ account, side, price, qty });
test("mismatched plan and invalid ticks cannot settle, market buy respects cash", () => {
  const state = initial();
  apply(state, order(0, "sell", 1000000, 20));
  const before = JSON.stringify(state);
  assert.throws(() =>
    apply(state, order(1, "buy", 0, 20), { fills: [], cancel: 0, rest: 0 }),
  );
  assert.throws(() => apply(state, order(1, "buy", 0.1, 1)));
  assert.throws(() => apply(state, order(1, "buy", 100, 1.5)));
  assert.equal(JSON.stringify(state), before);
  const fill = apply(state, order(1, "buy", 0, 20));
  assert.equal(fill.expired, 10);
  assert.equal(state.accounts[1].usd, 0);
  assert.equal(state.accounts[0].heldSol, 10);
});
test("seeded mixed commands conserve assets, replay and match native plans", () => {
  let seed = 711;
  function random(n) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  }
  const state = initial(),
    log = [],
    plans = [];
  let input = "";
  for (let i = 0; i < 3000; i++) {
    const target = state.orders[random(state.orders.length)];
    const c =
      target && random(5) === 0
        ? { account: target.account, cancel: target.id }
        : order(
            random(3),
            random(2) ? "sell" : "buy",
            random(5) ? 14997 + random(7) : 0,
            1 + random(7),
          );
    let amount;
    try {
      amount = reserve(state, c);
    } catch {
      continue;
    }
    input += wire(state, c, amount);
    plans.push(reference(state.orders, c, amount));
    log.push([c, apply(state, c)]);
    check(state);
  }
  assert.ok(log.length > 2000);
  const replay = initial();
  for (const [command, result] of log)
    assert.deepEqual(apply(replay, command), result);
  assert.deepEqual(replay, state);
  if (compiled) {
    const output = execFileSync(binary, [], {
      input,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 4000000,
    });
    assert.deepEqual(
      output
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line)),
      plans,
    );
  }
});
test("best price, FIFO, partial cancellation and settlement", () => {
  const state = initial();
  const run = (c) => apply(state, c);
  run(order(0, "sell", 10200, 4));
  run(order(0, "sell", 10100, 3));
  run(order(1, "sell", 10100, 3));
  const result = run(order(2, "buy", 10300, 5));
  assert.deepEqual(
    result.fills.map((f) => [f.maker, f.qty, f.price]),
    [
      [2, 3, 10100],
      [3, 2, 10100],
    ],
  );
  assert.equal(state.accounts[2].usd, 10000000 - 50500);
  assert.equal(state.accounts[1].heldSol, 1);
  run({ account: 1, cancel: 3 });
  assert.equal(state.accounts[1].heldSol, 0);
  assert.equal(state.accounts[1].sol, 98);
  assert.throws(() => run({ account: 1, cancel: 3 }));
  check(state);
});
test("self-cross expires incoming, market residual expires, insufficient funds fail", () => {
  const state = initial();
  apply(state, order(0, "buy", 15000, 3));
  assert.equal(apply(state, order(0, "sell", 14000, 2)).expired, 2);
  assert.equal(apply(state, order(1, "sell", 0, 5)).expired, 2);
  assert.equal(state.orders.length, 0);
  assert.throws(() => reserve(state, order(1, "buy", 1000000, 100)));
  assert.deepEqual(
    reference(state.orders, order(1, "buy", 0, 2), 10).fills,
    [],
  );
  check(state);
});
