import test from "node:test";
import assert from "node:assert/strict";
import { analytics, decide } from "../dist/risk.js";
import { parseAmount } from "../dist/accounting.js";

test("aligned historical risk uses current weights and rejects gaps", () => {
  const bars = Array.from({ length: 121 }, (_, i) => ({
    time: i * 60000,
    close: i % 2 ? 90 : 100,
  }));
  const series = ["SOL", "ETH"].map((asset) => ({ asset, value: 250, bars }));
  const risk = analytics(series, 1000);
  assert.ok(Math.abs(risk.var95 - 50) < 1e-8);
  assert.ok(Math.abs(risk.drawdown - 5) < 1e-8);
  assert.ok(Math.abs(risk.correlations[0].value - 1) < 1e-8);
  assert.ok(
    Math.abs(
      risk.volatility - ((100 * (0.05 + 1 / 18)) / 2) * Math.sqrt(120 / 119),
    ) < 1e-8,
  );
  bars[10].time++;
  assert.equal(analytics(series, 1000), null);
});

test("limits receive price improvement, stops execute at the observed close", () => {
  const policy = { maxOrder: "1000", maxPosition: "1000" };
  function check(kind, side, price) {
    return decide(
      { kind, side, symbol: "SOL", quantity: "1", trigger: "100" },
      { price, time: 0, source: "fixture" },
      policy,
      parseAmount("500"),
      parseAmount("2"),
      [],
    );
  }
  for (const side of ["buy", "sell"]) {
    const favorable = side === "buy" ? "99" : "101";
    const adverse = side === "buy" ? "101" : "99";
    assert.equal(check("limit", side, favorable).price, favorable);
    assert.equal(check("limit", side, adverse).status, "open");
    assert.equal(check("stop", side, favorable).status, "open");
    assert.equal(check("stop", side, adverse).price, adverse);
    assert.equal(check("limit", side, "100").status, "filled");
  }
});
