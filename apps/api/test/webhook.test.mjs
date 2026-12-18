import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { validate, pin, sendHook, UnsafeTarget } from "../dist/webhook.js";

test("webhooks reject unsafe URLs and mixed public/private DNS results", () => {
  for (const target of [
    "http://example.org/",
    "https://example.org:8080/",
    "https://example.org/?key=s",
    "https://user@example.org/",
    "https://localhost/",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://2130706433/",
    "https://example.org/#x",
  ])
    assert.throws(() => validate(target), UnsafeTarget);
  for (const ip of [
    "10.0.0.1",
    "127.1.2.3",
    "0.0.0.0",
    "100.64.0.1",
    "172.31.255.1",
    "192.168.1.1",
    "169.254.169.254",
    "168.63.129.16",
    "203.0.113.4",
    "::ffff:127.0.0.1",
    "::1",
    "fc00::",
    "224.0.0.1",
  ])
    assert.throws(() => pin(["8.8.8.8", ip]), UnsafeTarget);
});
test("approved HTTPS hook pins DNS, signs raw payload, rejects redirects and rechecks DNS", async () => {
  const target = "https://example.org/events";
  const secret = "test-only-key".repeat(4);
  process.env.WORKFLOW_WEBHOOK_URL = target;
  process.env.WORKFLOW_WEBHOOK_SECRET = secret;
  let calls = 0,
    address = "8.8.8.8",
    status = 204;
  const transport = {
    resolve4: async () => [address],
    request(url, options, response) {
      calls++;
      assert.equal(url.href, target);
      assert.equal(options.servername, "example.org");
      assert.equal(options.rejectUnauthorized, true);
      options.lookup("example.org", {}, (err, ip, family) => {
        assert.equal(err, null);
        assert.equal(ip, "8.8.8.8");
        assert.equal(family, 4);
      });
      return {
        on() {},
        end(body) {
          const h = options.headers;
          assert.equal(h["Idempotency-Key"], "run-id");
          const expected = createHmac("sha256", secret)
            .update(h["X-Stratovex-Time"] + ".run-id." + body)
            .digest("hex");
          assert.equal(h["X-Stratovex-Signature"], "sha256=" + expected);
          response({ statusCode: status, destroy() {} });
        },
      };
    },
  };
  const deliver = () => sendHook(target, "run-id", "{}", transport);
  await deliver();
  status = 302;
  await assert.rejects(deliver(), UnsafeTarget);
  assert.equal(calls, 2);
  address = "127.0.0.1";
  await assert.rejects(deliver(), UnsafeTarget);
  await assert.rejects(
    sendHook("https://example.org/other", "run-id", "{}", transport),
    UnsafeTarget,
  );
  assert.equal(calls, 2);
});
