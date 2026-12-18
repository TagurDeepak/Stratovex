import assert from "node:assert/strict";
import test from "node:test";
import { parseAmount, postings, product, replay } from "../dist/accounting.js";

test("fractional fills round half up and full liquidation releases residual cost", () => {
  assert.equal(product(1n, 500000n), 1n);
  assert.throws(() => parseAmount("0.0000001"));
  assert.throws(() => parseAmount("-1"));
  const fill = (side, quantity, gross, fee) => ({
    status: "filled", symbol: "SOL", side, quantity, gross, fee,
  });
  const rows = [
    { status: "allocated", quantity: "100" },
    fill("buy", "1", "10", "0.01"),
    fill("buy", "2", "40", "0.04"),
    fill("sell", "1", "20", "0.02"),
    fill("sell", "2", "40", "0.04"),
  ].map(result => ({ result, entries: postings(result) }));
  const partial = replay(rows.slice(0, 4));
  assert.equal(partial.positions.get("SOL").cost, 33366667n);
  const final = replay(rows);
  assert.deepEqual(final.positions.get("SOL"), { quantity: 0n, cost: 0n });
  assert.equal(final.realized, 9890000n);
  assert.equal(final.cash, 109890000n);
  rows[1].entries[0].amount = "1";
  assert.throws(() => replay(rows), /Ledger mismatch/);
});
