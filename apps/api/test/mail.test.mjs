import test from "node:test";
import assert from "node:assert/strict";

test("HTTPS mail restricts links and handles delivery failure", async (t) => {
  process.env.WEB_ORIGIN = "https://demo.example.org";
  process.env.MAIL_FROM = "sender@example.org";
  process.env.BREVO_API_KEY = "fixture";
  const { deliver } = await import("../dist/identity.js");
  const link = process.env.WEB_ORIGIN + "/#Workspace?invite=fixture";
  const send = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.brevo.com/v3/smtp/email");
    assert.equal(options.redirect, "error");
    const payload = JSON.parse(options.body);
    assert.equal(payload.to[0].email, "test@example.org");
    assert.ok(payload.textContent.includes(link));
    return { ok: true };
  });
  await deliver("test@example.org", link);
  await assert.rejects(deliver("test@example.org", "https://other.example.org"));
  assert.equal(send.mock.callCount(), 1);
  send.mock.mockImplementation(async () => ({ ok: false }));
  await assert.rejects(deliver("test@example.org", link), /unavailable/);
});
