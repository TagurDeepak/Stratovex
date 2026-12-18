import test from "node:test";
import { performance } from "node:perf_hooks";
import { Buffer } from "node:buffer";
const { AbortSignal } = globalThis;
import * as Y from "yjs";
import { WebSocket } from "ws";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHmac } from "node:crypto";
import { readdir, readFile, unlink } from "node:fs/promises";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";

test(
  "verified accounts, workspace isolation and session revocation",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const origin = "http://127.0.0.1:3000";
    Object.assign(process.env, {
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      WEB_ORIGIN: origin,
      SOLANA_NETWORK: "demo",
      STREAM_MODE: "external",
      LOCAL_MAILBOX: "true",
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    });
    execFileSync(process.execPath, ["dist/migrate.js"]);
    const { createApplication } = await import("../dist/application.js");
    const { pool } = await import("../dist/identity.js");
    const app = await createApplication();
    t.after(async () => {
      await app.close();
      await pool.end();
    });
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    async function request(
      path,
      body,
      cookie = "",
      status = 200,
      key = randomUUID(),
    ) {
      const response = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin,
          cookie,
          "content-type": "application/json",
          "x-stratovex": "1",
          "idempotency-key": key,
        },
        body: JSON.stringify(body),
        redirect: "manual",
      });
      const data = await response.text();
      assert.ok(
        [status].flat().includes(response.status),
        path +
          " " +
          body?.action +
          " " +
          (response.ok ? "" : data.slice(0, 150)),
      );
      return {
        data: data ? JSON.parse(data) : null,
        cookie: response.headers
          .getSetCookie()
          .map((s) => s.split(";")[0])
          .join("; "),
      };
    }
    async function mail(email) {
      for (const file of await readdir(".mailbox")) {
        const path = ".mailbox/" + file;
        const message = JSON.parse(await readFile(path, "utf8"));
        if (message.email === email) {
          await unlink(path);
          return new URL(message.url);
        }
      }
      throw Error("Missing message");
    }
    async function signup() {
      const email = randomUUID() + "@example.com",
        password = randomUUID();
      await request("/api/auth/sign-up/email", {
        email,
        password,
        name: "Test",
        callbackURL: origin + "/#Workspace",
      });
      const verify = await mail(email);
      await request(verify.pathname + verify.search, undefined, "", 302);
      const { cookie, data } = await request("/api/auth/sign-in/email", {
        email,
        password,
      });
      return { email, cookie, id: data.user.id };
    }
    const a = await signup(),
      b = await signup();
    const run = async (person, action, body = {}, code = 201) =>
      (
        await request(
          "/v1/workspaces",
          { action, ...body },
          person.cookie,
          code,
        )
      ).data;
    assert.equal((await run(a, "list")).length, 1);
    const { id } = await run(a, "create", { name: "Team" });
    const { project: consumeEvent, publishOne } =
      await import("../dist/stream.js");
    {
      const db = await pool.connect();
      const stream = "drill:" + id;
      const emit = "SELECT emit_event($1,$2,'OrderAccepted',$3,'fixture') id";
      try {
        await db.query("BEGIN");
        await db.query(emit, [id, stream, randomUUID()]);
        await db.query("ROLLBACK");
        assert.equal(
          (
            await db.query("SELECT 1 FROM event_outbox WHERE aggregate=$1", [
              stream,
            ])
          ).rowCount,
          0,
        );
      } finally {
        db.release();
      }
      const first = (await pool.query(emit, [id, stream, randomUUID()])).rows[0]
        .id;
      await pool.query(emit, [id, stream, randomUUID()]);
      const results = [];
      for (let i = 0; i < 5; i++) {
        await pool.query(
          "UPDATE event_outbox SET available=now()-interval '1 day' WHERE id=$1",
          [first],
        );
        await assert.rejects(
          publishOne(async (key, body) => {
            assert.equal(key, stream);
            results.push(await consumeEvent(key, body));
            throw Error("Lost acknowledgement");
          }),
          /Lost acknowledgement/,
        );
      }
      assert.deepEqual(results, [
        "applied",
        "duplicate",
        "duplicate",
        "duplicate",
        "duplicate",
      ]);
      assert.equal(
        (
          await pool.query("SELECT parked FROM event_outbox WHERE id=$1", [
            first,
          ])
        ).rows[0].parked,
        true,
      );
      assert.equal(
        (
          await pool.query(
            "SELECT attempts FROM event_outbox WHERE aggregate=$1 AND seq=2",
            [stream],
          )
        ).rows[0].attempts,
        0,
      );
      await pool.query(
        "UPDATE event_outbox SET parked=false,attempts=0,available=now()-interval '1 day' WHERE id=$1",
        [first],
      );
      await publishOne(async (key, body) => {
        assert.equal(await consumeEvent(key, body), "duplicate");
      });
    }
    const ops = async (person, fields = {}, status = 201) =>
      (
        await request(
          "/v1/operations",
          { workspace: id, action: "list", ...fields },
          person.cookie,
          status,
        )
      ).data;
    {
      process.env.OPERATIONS_USER_ID = b.id;
      await ops(a, { action: "operator" }, 403);
      assert.ok((await ops(b, { action: "operator" })).workspaces);
      await ops(b, {}, 403);
      await ops(a, { action: "requestClosure" }, 409);
      process.env.TEST_BILLING_SECRET = randomBytes(32).toString("hex");
      const checkout = await ops(a, { action: "checkout", tier: "plus" });
      const event = {
        checkout: checkout.id,
        event: randomUUID(),
        stamp: Date.now(),
      };
      const callback = (signature) =>
        fetch(base + "/v1/operations/billing", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-test-signature": signature,
          },
          body: JSON.stringify(event),
        });
      assert.equal((await callback("0".repeat(64))).status, 403);
      assert.equal((await ops(a)).tier, "starter");
      const signed = createHmac("sha256", process.env.TEST_BILLING_SECRET)
        .update(
          ["test.paid", event.checkout, event.event, event.stamp].join("."),
        )
        .digest("hex");
      assert.equal((await (await callback(signed)).json()).applied, true);
      assert.equal((await (await callback(signed)).json()).applied, false);
      const current = await ops(a);
      assert.equal(current.tier, "plus");
      assert.equal(
        current.history.filter((r) => r.action === "billing.plus").length,
        1,
      );
      const issue = await ops(a, { action: "issue", scope: "usage" });
      const use = (key, scope = "usage", workspace = id) =>
        fetch(base + "/v1/operations/data/" + workspace + "/" + scope, {
          headers: { authorization: "Bearer " + key },
        });
      assert.equal((await use(issue.token, "backtests")).status, 403);
      assert.equal((await use(issue.token, "usage", randomUUID())).status, 403);
      const rotated = await ops(a, { action: "rotate", id: issue.id });
      assert.equal((await use(issue.token)).status, 403);
      await ops(a, { action: "caps", api: 1, jobs: 1 });
      const requests = await Promise.all([
        use(rotated.token),
        use(rotated.token),
      ]);
      assert.deepEqual(requests.map((r) => r.status).sort(), [200, 429]);
      const list = await ops(a);
      assert.equal(Number(list.keys[0].calls), 1);
      assert.ok(!JSON.stringify(list).includes(rotated.token));
      await ops(a, { action: "revoke", id: rotated.id });
      assert.equal((await use(rotated.token)).status, 403);
    }
    const lab = async (person, fields, status = 201, key = randomUUID()) =>
      (
        await request(
          "/v1/exchange",
          { workspace: id, ...fields },
          person.cookie,
          status,
          key,
        )
      ).data;
    {
      const ask = {
        action: "order",
        account: 0,
        side: "sell",
        qty: 5,
        price: 15000,
      };
      const market = {
        action: "order",
        account: 1,
        side: "buy",
        qty: 2,
        price: 0,
      };
      await lab(b, { action: "read" }, 403);
      await lab(a, ask);
      const tradeKey = randomUUID();
      const [one, two] = await Promise.all([
        lab(a, market, 201, tradeKey),
        lab(a, market, 201, tradeKey),
      ]);
      assert.deepEqual(one, two);
      await lab(a, ask, 409, tradeKey);
      const live = await lab(a, { action: "read" });
      assert.equal(live.state.accounts[0].heldSol, 3);
      assert.equal(live.state.accounts[1].usd, 9970000);
      const cancelOrder = { action: "cancel", account: 0, cancel: 1 };
      const race = await Promise.all([
        lab(a, cancelOrder, [201, 400]),
        lab(a, cancelOrder, [201, 400]),
      ]);
      assert.equal(race.filter((r) => r.cancel === 1).length, 1);
      const bench = process.env.EXCHANGE_BENCH === "1";
      const samples = [];
      const begin = performance.now();
      for (let i = 0; i < (bench ? 120 : 20); i++) {
        const start = performance.now();
        const seller = Math.floor(i / 2) % 2;
        await lab(
          a,
          i % 2
            ? { ...market, account: 1 - seller }
            : { ...ask, account: seller, qty: 2 },
        );
        samples.push(performance.now() - start);
      }
      if (bench) {
        const elapsed = performance.now() - begin;
        const lag = (
          await pool.query(
            "SELECT queue_ms FROM exchange_event WHERE workspace_id=$1 AND seq>3",
            [id],
          )
        ).rows.map((r) => r.queue_ms);
        const percentiles = (values) => {
          values.sort((x, y) => x - y);
          return [0.5, 0.95, 0.99].map((p) =>
            values[Math.ceil(values.length * p) - 1].toFixed(3),
          );
        };
        console.log(
          "Exchange orders/s",
          (samples.length * 1000) / elapsed,
          "latency ms",
          percentiles(samples),
          "lock wait ms",
          percentiles(lag),
          live.engine,
        );
      }
      await lab(a, ask);
      const snapshot = await lab(a, { action: "read" });
      assert.ok(snapshot.checkpoint >= 20);
      assert.equal(snapshot.state.accounts[0].heldSol, 5);
      // Exit a writer with an uncommitted journal row, then recover in a fresh process.
      const restart = (mode) =>
        promisify(execFile)(
          process.execPath,
          ["test-support/exchange-restart.mjs", mode, id],
          { encoding: "utf8", timeout: 15000, windowsHide: true },
        );
      await restart("interrupt");
      assert.deepEqual(
        JSON.parse((await restart("recover")).stdout),
        snapshot.state,
      );
      assert.equal(
        snapshot.digest,
        (await lab(a, { action: "replay" })).digest,
      );
      await pool.query(
        "DELETE FROM exchange_checkpoint WHERE workspace_id=$1",
        [id],
      );
      assert.deepEqual(
        (await lab(a, { action: "read" })).state,
        snapshot.state,
      );
    }
    const { SolanaIndex } = await import("../dist/solana.js");
    const index = app.get(SolanaIndex);
    index.onModuleDestroy();
    const sol = async (person, action, fields = {}, code = 201) =>
      (
        await request(
          "/v1/solana",
          { workspace: id, action, ...fields },
          person.cookie,
          code,
        )
      ).data;
    const { sample: address } = await sol(a, "info");
    const snapshot = await sol(a, "account", { address });
    assert.equal(snapshot.tokens[0].amount, "4.25");
    await sol(a, "account", { address: "invalid" }, 400);
    await sol(b, "list", {}, 403);
    const [watch] = (await sol(a, "watch", { address })).watches;
    assert.equal((await sol(a, "watch", { address })).watches.length, 1);
    await index.tick();
    const latest = async () => (await sol(a, "list")).watches[0];
    assert.equal((await latest()).unread, 0);
    const advance = async () => {
      await pool.query("UPDATE sol_watch SET due=now() WHERE id=$1", [
        watch.id,
      ]);
      await index.tick();
    };
    await advance();
    const indexed = await latest();
    assert.equal(indexed.events.length, 4);
    assert.equal(indexed.unread, 1);
    assert.equal(indexed.events[1].status, "finalized");
    assert.equal(
      (await sol(a, "transaction", { signature: indexed.events[1].signature }))
        .fee,
      5000,
    );
    await sol(a, "ack", { id: watch.id });
    await sol(a, "alerts", { id: watch.id, enabled: false });
    await advance();
    assert.equal((await latest()).unread, 0);
    await run(b, "read", { id }, 403);
    const strategy = async (person, body, status = 201) =>
      (
        await request(
          "/v1/strategies",
          { workspace: id, ...body },
          person.cookie,
          status,
        )
      ).data;
    const draft = {
      action: "save",
      name: "Trend",
      template: "Momentum",
      assets: ["SOL"],
      frequency: 5,
      start: 0,
      end: 300,
      params: { period: 10 },
    };
    await strategy(a, { ...draft, params: { period: 0 } }, 400);
    const original = await strategy(a, draft);
    const { Queue } = await import("../dist/backtests.js");
    const queue = app.get(Queue);
    queue.onModuleDestroy();
    const job = async (body, code = 201, key = randomUUID()) =>
      (
        await request(
          "/v1/backtests",
          { workspace: id, ...body },
          a.cookie,
          code,
          key,
        )
      ).data;
    const start = { action: "start", strategy: original.id, fee: 10, slip: 5 };
    const retryKey = randomUUID();
    const competed = await Promise.all([
      job(start, [201, 429]),
      job(start, [201, 429]),
    ]);
    assert.equal(competed.filter((r) => r.id).length, 1);
    await job({ action: "cancel", id: competed.find((r) => r.id).id });
    await ops(a, { action: "caps", api: 100, jobs: 20 });
    const first = await job(start, 201, retryKey);
    assert.equal((await job(start, 201, retryKey)).id, first.id);
    await job({ ...start, fee: 11 }, 409, retryKey);
    await job({ action: "cancel", id: first.id });
    const retry = await job({ action: "retry", id: first.id });
    await pool.query(
      "UPDATE backtest_run SET state='running',attempt=1,lease_until=now()-interval '1 minute' WHERE id=$1",
      [retry.id],
    );
    await queue.tick();
    const finished = await job({ action: "read", id: retry.id });
    assert.equal(finished.state, "succeeded");
    assert.equal(finished.attempt, 2);
    assert.equal(finished.report.curve.length, 60);
    const crash = await job(start);
    const interpreter = process.env.STRATEGY_PYTHON;
    try {
      process.env.STRATEGY_PYTHON = "missing-test-interpreter";
      await queue.tick();
    } finally {
      if (interpreter) process.env.STRATEGY_PYTHON = interpreter;
      else delete process.env.STRATEGY_PYTHON;
    }
    assert.equal((await job({ action: "read", id: crash.id })).state, "failed");
    const recovery = await job({ action: "retry", id: crash.id });
    await queue.tick();
    assert.deepEqual(
      (await job({ action: "read", id: recovery.id })).report,
      finished.report,
    );
    assert.equal(
      (await job({ action: "read", id: first.id })).state,
      "cancelled",
    );
    await request(
      "/v1/backtests",
      { workspace: id, action: "read", id: retry.id },
      b.cookie,
      403,
    );
    const queued = await Promise.all(
      Array.from({ length: 4 }, () => job(start)),
    );
    await job(start, 409);
    for (const run of queued) await job({ action: "cancel", id: run.id });
    const readStrategy = { action: "read", id: original.id };
    await strategy(b, readStrategy, 403);
    const personal = (await run(a, "list")).find((w) => w.personal);
    const research = async (
      person,
      action,
      fields = {},
      code = 201,
      key = randomUUID(),
    ) =>
      (
        await request(
          "/v1/research",
          { workspace: id, action, ...fields },
          person.cookie,
          code,
          key,
        )
      ).data;
    const { id: project } = await research(a, "create", { name: "Alpha" });
    const chatKey = randomUUID();
    const chat = { project, body: "confidential momentum" };
    const firstMessage = await research(a, "message", chat, 201, chatKey);
    assert.deepEqual(
      await research(a, "message", chat, 201, chatKey),
      firstMessage,
    );
    await research(b, "read", { project }, 403);
    await research(a, "read", { workspace: personal.id, project }, 403);
    assert.equal(
      (
        await research(a, "search", {
          workspace: personal.id,
          query: "momentum",
        })
      ).length,
      0,
    );
    assert.equal(
      (await research(a, "search", { query: "momentum" })).length,
      1,
    );
    const upload = {
      project,
      body: "data.csv",
      data: Buffer.from("day,price\n1,2").toString("base64"),
    };
    await research(a, "file", { ...upload, body: "data.exe" }, 400);
    await research(
      a,
      "file",
      { ...upload, data: Buffer.from("day,price\n1,=cmd").toString("base64") },
      400,
    );
    const { seq } = await research(a, "file", upload);
    await research(a, "ticket", { workspace: personal.id, project, seq }, 403);
    const download = (person, url) =>
      fetch(base + url.replace("/api/", "/v1/"), {
        headers: { cookie: person.cookie },
      });
    const link = await research(a, "ticket", { project, seq });
    assert.equal((await download(b, link.url)).status, 403);
    assert.equal(await (await download(a, link.url)).text(), "day,price\n1,2");
    assert.equal((await download(a, link.url)).status, 403);
    await strategy(a, { ...readStrategy, workspace: personal.id }, 403);
    const revised = await strategy(a, {
      ...draft,
      id: original.id,
      params: { period: 5 },
    });
    assert.equal(revised.version, 2);
    assert.deepEqual(await strategy(a, readStrategy), original);
    assert.deepEqual(
      (await strategy(a, { action: "replay", id: original.id })).signals,
      original.signals,
    );
    await assert.rejects(
      pool.query("DELETE FROM strategy_version WHERE id=$1", [original.id]),
      /immutable/,
    );
    await run(a, "invite", { id, target: b.email, role: "viewer" });
    const token = (await mail(b.email)).hash.split("=")[1];
    await run(a, "accept", { token }, 400);
    await run(b, "accept", { token, role: "owner" });
    assert.equal((await run(b, "read", { id })).role, "viewer");
    await ops(b, { action: "issue", scope: "usage" }, 403);
    assert.equal((await ops(b)).history.length, 0);
    await lab(b, { action: "order" }, 403);
    assert.equal((await lab(b, { action: "read" })).writable, false);
    await research(b, "message", chat, 403);
    assert.equal((await research(b, "read", { project })).entries.length, 2);
    assert.equal((await sol(b, "list")).writable, false);
    await sol(b, "remove", { id: watch.id }, 403);
    assert.equal((await sol(a, "remove", { id: watch.id })).watches.length, 0);
    assert.equal((await strategy(b, readStrategy)).id, original.id);
    await strategy(b, draft, 403);
    const { Markets } = await import("../dist/markets.js");
    const { Paper } = await import("../dist/paper.js");
    const scanner = app.get(Paper);
    scanner.onModuleDestroy();
    let state = "fresh";
    let close = 100;
    t.mock.method(app.get(Markets), "snapshot", () => ({
      source: "fixture",
      sequence: 0,
      bars: [],
      quotes: [{ symbol: "SOL", state, last: { close, time: 0 } }],
    }));
    const paper = async (person, body, status = 201, key = randomUUID()) =>
      (
        await request(
          "/v1/paper",
          { workspace: id, ...body },
          person.cookie,
          status,
          key,
        )
      ).data;
    const { portfolio_id: portfolio } = await paper(a, {
      action: "create",
      name: "Replay",
    });
    const buy = {
      action: "order",
      portfolio,
      symbol: "SOL",
      quantity: "600",
      side: "buy",
    };
    await paper(b, buy, 403);
    const key = randomUUID();
    const results = await Promise.all([
      paper(a, buy, 201, key),
      paper(a, buy, 201, key),
      paper(a, buy),
    ]);
    assert.equal(results[0].id, results[1].id);
    assert.equal(
      new Set(
        results.filter((r) => r.result.status === "filled").map((r) => r.id),
      ).size,
      1,
    );
    await paper(a, { ...buy, quantity: "1" }, 409, key);
    const read = { action: "read", portfolio };
    assert.equal((await paper(a, read)).cash, "39940.000000");
    close = 120;
    await paper(a, { ...buy, quantity: "200", side: "sell" });
    const summary = await paper(a, read);
    assert.equal(summary.realized, "3956.000000");
    assert.equal(summary.positions[0].unrealized, "7960.000000");
    assert.equal(summary.equity, "111916.000000");
    state = "stale";
    assert.equal((await paper(a, buy)).result.status, "rejected");
    assert.equal((await paper(a, read)).equity, null);
    assert.equal((await paper(a, read)).cash, "63916.000000");
    await run(b, "accept", { token }, 400);
    await run(b, "role", { id, target: b.id, role: "admin" }, 403);
    await run(a, "role", { id, target: b.id, role: "admin" });
    {
      const key = await ops(a, { action: "issue", scope: "backtests" });
      await ops(b, { action: "caps", api: 1, jobs: 1 }, 403);
      await ops(b, { action: "checkout", tier: "starter" }, 403);
      await ops(b, { action: "revoke", id: key.id });
      assert.ok(
        (await ops(a)).history.some(
          (e) => e.actor === b.id && e.action === "key.revoke",
        ),
      );
      const transferred = await ops(a, { action: "issue", scope: "backtests" });
      const pending = await ops(a, { action: "checkout", tier: "starter" });
      await run(a, "transfer", { id, target: b.id });
      assert.equal((await ops(b)).keys.length, 0);
      assert.equal(
        (
          await fetch(base + "/v1/operations/data/" + id + "/backtests", {
            headers: { authorization: "Bearer " + transferred.token },
          })
        ).status,
        403,
      );
      await run(b, "transfer", { id, target: a.id });
      await ops(a, { action: "confirm", id: pending.id }, 409);
      await assert.rejects(
        pool.query(
          "UPDATE workspace_audit SET action='changed' WHERE workspace_id=$1",
          [id],
        ),
        /append only/,
      );
    }
    await run(a, "role", { id, target: b.id, role: "researcher" });
    const ws = new WebSocket(
      base.replace("http:", "ws:") + "/v1/research/stream?workspace=" + id,
      { headers: { cookie: b.cookie, origin } },
    );
    await once(ws, "message", { signal: AbortSignal.timeout(5000) });
    const edits = ["First", "Second"].map((text) => {
      const doc = new Y.Doc();
      doc.getText("note").insert(0, text);
      return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
    });
    await Promise.all(
      [a, b].map((person, i) =>
        research(person, "revision", { project, data: edits[i] }),
      ),
    );
    const merged = await research(b, "read", { project });
    assert.equal(
      merged.entries.filter((row) => row.kind === "revision").length,
      2,
    );
    const restored = new Y.Doc();
    Y.applyUpdate(restored, Buffer.from(merged.snapshot, "base64"));
    assert.match(
      restored.getText("note").toString(),
      /^(FirstSecond|SecondFirst)$/,
    );
    await research(b, "comment", { project, body: "Review", target: a.id });
    const task = await research(a, "task", {
      project,
      body: "Verify",
      target: b.id,
    });
    await research(b, "complete", { project, seq: task.seq, done: true });
    const offline = new Y.Doc();
    Y.applyUpdate(offline, Buffer.from(merged.snapshot, "base64"));
    offline.getText("note").insert(0, "Offline ");
    restored.getText("note").insert(restored.getText("note").length, " Online");
    const saveDoc = (person, doc) =>
      research(person, "revision", {
        project,
        data: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"),
      });
    await saveDoc(a, restored);
    await saveDoc(b, offline);
    const reconnected = await research(b, "read", { project });
    for (const doc of [offline, restored]) {
      Y.applyUpdate(doc, Buffer.from(reconnected.snapshot, "base64"));
      assert.match(
        doc.getText("note").toString(),
        /^Offline (FirstSecond|SecondFirst) Online$/,
      );
    }
    const expired = await research(b, "ticket", { project, seq });
    await pool.query(
      "UPDATE research_ticket SET expires=now() WHERE actor=$1",
      [b.id],
    );
    assert.equal((await download(b, expired.url)).status, 403);
    const pendingLink = await research(b, "ticket", { project, seq });
    state = "fresh";
    const policy = {
      action: "policy",
      portfolio,
      maxOrder: "5000",
      maxPosition: "50000",
    };
    await paper(b, policy, 403);
    await paper(a, policy);
    assert.equal(
      (await paper(a, { ...buy, quantity: "50" })).result.reason,
      "Outside order value limits",
    );
    const limit = { ...buy, kind: "limit", trigger: "100", quantity: "15" };
    const competing = await Promise.all([paper(a, limit), paper(a, limit)]);
    assert.equal(competing.filter((e) => e.result.status === "open").length, 1);
    assert.equal((await paper(a, read)).reserved, "1501.500000");
    await scanner.scan();
    assert.equal((await paper(a, read)).open.length, 1);
    close = 99;
    await scanner.scan();
    await scanner.scan();
    const filled = await paper(a, read);
    assert.equal(filled.reserved, "0.000000");
    assert.equal(filled.positions[0].quantity, "415.000000");
    assert.equal(filled.history[0].result.price, "99.000000");
    const stop = { ...limit, side: "sell", kind: "stop", trigger: "90" };
    const resting = await paper(a, stop);
    assert.equal((await paper(a, read)).positions[0].reserved, "15.000000");
    await paper(a, { action: "cancel", portfolio, orderId: resting.id });
    const second = await paper(a, stop);
    close = 89;
    await Promise.all([
      scanner.scan(),
      paper(a, { action: "cancel", portfolio, orderId: second.id }, [201, 409]),
    ]);
    const afterRace = await paper(a, read);
    assert.equal(
      afterRace.history.filter((e) => e.result.orderId === second.id).length,
      1,
    );
    assert.equal(afterRace.positions[0].reserved, "0.000000");
    {
      const { Automations } = await import("../dist/automations.js");
      const worker = app.get(Automations);
      worker.onModuleDestroy();
      const auto = async (
        person,
        fields = {},
        status = 201,
        key = randomUUID(),
      ) =>
        (
          await request(
            "/v1/automations",
            { workspace: id, action: "list", ...fields },
            person.cookie,
            status,
            key,
          )
        ).data;
      const notify = {
        action: "create",
        name: "Fill watch",
        source: "fill",
        threshold: 2,
        effect: "notify",
      };
      const watchRule = await auto(a, notify);
      await auto(
        b,
        { action: "toggle", id: watchRule.id, enabled: false },
        403,
      );
      const cross = {
        action: "order",
        side: "buy",
        account: 1,
        price: 0,
        qty: 1,
      };
      await lab(a, cross);
      assert.equal((await auto(a)).runs.length, 0);
      await lab(a, { ...cross, qty: 2 });
      await worker.tick();
      const activity = await auto(a);
      assert.equal(activity.inbox.length, 1, JSON.stringify(activity.runs));
      assert.equal((await auto(b)).inbox.length, 0);
      await auto(a, { action: "seen" });
      assert.ok((await auto(a)).inbox[0].seen);
      const rule = {
        action: "create",
        source: "manual",
        name: "Simulated SOL",
        effect: "paper",
        portfolio,
        side: "buy",
        quantity: "1",
      };
      await auto(a, { ...rule, workspace: personal.id }, 400);
      await auto(a, { ...rule, quantity: "2" }, 400);
      await auto(
        a,
        { ...rule, effect: "webhook", url: "https://127.0.0.1/" },
        400,
      );
      const manual = await auto(a, rule);
      const keyAuto = randomUUID();
      const trigger = { action: "run", id: manual.id };
      const invocation = await auto(a, trigger, 201, keyAuto);
      assert.deepEqual(await auto(a, trigger, 201, keyAuto), invocation);
      await worker.tick();
      const retryRun = async () =>
        pool.query(
          "UPDATE workflow_run SET status='retry',due=now() WHERE id=$1",
          [invocation.id],
        );
      await retryRun();
      await worker.tick();
      const events = await pool.query(
        "SELECT result FROM paper_event WHERE retry_key=$1",
        [invocation.id],
      );
      assert.equal(events.rowCount, 1);
      assert.equal(events.rows[0].result.status, "filled");
      const schedule = await auto(a, {
        ...notify,
        source: "schedule",
        minutes: 15,
      });
      await pool.query("UPDATE workflow SET due=now() WHERE id=$1", [
        schedule.id,
      ]);
      await worker.tick();
      assert.equal((await auto(a)).inbox.length, 2);
      const simulation = await auto(a, {
        ...rule,
        effect: "simulate",
        strategy: original.id,
      });
      const queued = await auto(a, { action: "run", id: simulation.id });
      await worker.tick();
      assert.equal(
        (
          await pool.query("SELECT id FROM backtest_run WHERE request_id=$1", [
            queued.id,
          ])
        ).rowCount,
        1,
      );
      await auto(a, { ...notify, source: "backtest", outcome: "cancelled" });
      await auto(a, { action: "preferences", inbox: false, email: true });
      await pool.query(
        "UPDATE backtest_run SET state='cancelled' WHERE request_id=$1",
        [queued.id],
      );
      await worker.tick();
      const notices = await auto(a);
      const delivered = notices.runs.find((r) =>
        r.event.endsWith(":cancelled"),
      );
      assert.equal(delivered.detail, "Local email");
      assert.equal(notices.inbox.length, 2);
      const copy = ".mailbox/alert-" + delivered.id + ".json";
      assert.equal(JSON.parse(await readFile(copy, "utf8")).email, a.email);
      await unlink(copy);
      const failure = t.mock.method(scanner, "automatedOrder", async () => {
        throw Error("temporary");
      });
      const failing = await auto(a, trigger);
      for (let attempt = 1; attempt <= 3; attempt++) {
        await pool.query("UPDATE workflow_run SET due=now() WHERE id=$1", [
          failing.id,
        ]);
        await worker.tick();
        const attemptRow = (await auto(a)).runs.find(
          (row) => row.id === failing.id,
        );
        assert.equal(attemptRow.attempts, attempt);
        assert.equal(attemptRow.status, attempt === 3 ? "dead" : "retry");
      }
      failure.mock.restore();
      await pool.query(
        "INSERT INTO workflow_run(rule,event) SELECT $1,'capacity:'||n FROM generate_series(1,26) n",
        [manual.id],
      );
      assert.equal(
        (
          await pool.query(
            "SELECT count(*)::int n FROM workflow_run WHERE rule=$1 AND detail='Queue limit reached'",
            [manual.id],
          )
        ).rows[0].n,
        1,
      );
      await auto(a, { action: "toggle", id: manual.id, enabled: false });
      const blockedRule = await auto(b, rule);
      const blockedRun = await auto(b, { action: "run", id: blockedRule.id });
      await run(a, "remove", { id, target: b.id });
      await worker.tick();
      await auto(b, {}, 403);
      assert.equal(
        (
          await pool.query("SELECT status FROM workflow_run WHERE id=$1", [
            blockedRun.id,
          ])
        ).rows[0].status,
        "cancelled",
      );
    }
    await research(b, "ticket", { project, seq }, 403);
    await research(b, "search", { query: "momentum" }, 403);
    await research(b, "message", chat, 403);
    assert.equal((await download(b, pendingLink.url)).status, 403);
    if (ws.readyState !== 3)
      await once(ws, "close", { signal: AbortSignal.timeout(8000) });
    await paper(b, read, 403);
    await run(b, "read", { id }, 403);
    const beforeClosure = await paper(a, read);
    {
      let drained = 0;
      while (
        drained < 1000 &&
        (await publishOne(async (key, body) => {
          assert.equal(await consumeEvent(key, body), "applied");
        }))
      )
        drained++;
      assert.ok(drained > 25 && drained < 1000);
      const report = await ops(a);
      for (const kind of [
        "OrderAccepted",
        "OrderMatched",
        "OrderRejected",
        "FillSettled",
        "OrderCancelled",
        "BacktestQueued",
        "BacktestCompleted",
        "ChainEventObserved",
        "WorkflowTriggered",
        "NotificationCreated",
      ])
        assert.ok(
          report.activity.some((item) => item.kind === kind),
          kind,
        );
      assert.equal(
        (await ops(a, { workspace: personal.id })).activity.length,
        0,
      );
    }
    const exported = await ops(b, { action: "export" });
    assert.equal(exported.profile.email, b.email);
    assert.equal(exported.research.length, 0);
    assert.ok(!JSON.stringify(exported).includes(b.cookie));
    await ops(b, { action: "requestClosure" });
    const code = (await mail(b.email)).hash.split("=")[1];
    await ops(b, { action: "close", confirm: "DELETE", code: "invalid" }, 403);
    await ops(b, { action: "close", confirm: "DELETE", code });
    await run(b, "list", {}, 401);
    assert.equal(
      (await pool.query('SELECT 1 FROM "user" WHERE email=$1', [b.email]))
        .rowCount,
      0,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT 1 FROM workspace_audit WHERE actor=$1 AND action='privacy.closed'",
          [b.id],
        )
      ).rowCount,
      1,
    );
    assert.deepEqual((await paper(a, read)).positions, beforeClosure.positions);
    await request("/api/auth/sign-out", {}, a.cookie);
    await run(a, "list", {}, 401);
  },
);
