import test from "node:test";
import assert from "node:assert/strict";
import {
  account,
  fixturePage,
  network,
  reconcile,
  sample,
  signatures,
  validateKey,
} from "../dist/solana-provider.js";

test("offline fixtures, key validation and unsupported networks", async (t) => {
  t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected network");
  });
  process.env.SOLANA_NETWORK = "demo";
  assert.equal((await account(sample)).activity.length, 3);
  for (const row of fixturePage(47)) validateKey(row.signature, 64);
  assert.throws(() => validateKey("0".repeat(32), 32));
  assert.throws(() => validateKey("1".repeat(33), 32));
  assert.equal(fetch.mock.calls.length, 0);
  process.env.SOLANA_NETWORK = "unknown";
  assert.throws(() => network(), /Unsupported/);
});

test("Devnet pagination, missing observations, corrected slots and throttling", async (t) => {
  process.env.SOLANA_NETWORK = "devnet";
  const rows = fixturePage(0);
  const pending = rows
    .slice(0, 2)
    .map((row) => ({ ...row, status: "confirmed" }));
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.devnet.solana.com");
    const body = JSON.parse(options.body);
    calls.push(body);
    const result =
      body.method === "getSignatureStatuses"
        ? {
            value: [
              null,
              { slot: 555, confirmationStatus: "finalized", err: {} },
            ],
          }
        : [];
    return calls.length === 3
      ? new globalThis.Response("", { status: 429 })
      : globalThis.Response.json({ id: 1, result });
  });
  await signatures(sample, 1, "before", "until");
  assert.deepEqual(calls[0].params[1], {
    before: "before",
    until: "until",
    limit: 50,
    commitment: "confirmed",
  });
  const updated = await reconcile(pending);
  assert.equal(updated[0].status, "unresolved");
  assert.deepEqual(updated[1], {
    ...pending[1],
    slot: 555,
    status: "finalized",
    failed: true,
  });
  await assert.rejects(signatures(sample, 1), /unavailable/);
  await assert.rejects(signatures(sample, 1), /rate limit/);
  assert.equal(calls.length, 3);
});
