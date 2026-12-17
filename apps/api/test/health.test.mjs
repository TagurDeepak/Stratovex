import assert from "node:assert/strict";
import test from "node:test";
import { createApplication } from "../dist/application.js";

test("the versioned health route reports API liveness", async (context) => {
  const app = await createApplication();
  context.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const baseUrl = await app.getUrl();

  const response = await fetch(new URL("/v1/health", baseUrl));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-powered-by"), null);
  assert.deepEqual(await response.json(), { status: "ok" });

  const unversioned = await fetch(new URL("/health", baseUrl));
  assert.equal(unversioned.status, 404);
  await unversioned.body?.cancel();
});
