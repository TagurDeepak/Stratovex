import { chromium } from "@playwright/test";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
const root = "http://127.0.0.1:3200";
const browser = await chromium.launch();
const click = async (p, name) =>
  p.getByRole("button", { name, exact: true }).click();
const id = randomBytes(5).toString("hex");
const secret = randomBytes(19).toString("hex");
async function signup(prefix) {
  const page = await browser.newPage();
  page.setDefaultTimeout(14000);
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
  });
  await page.goto(root + "/#Workspace");
  await click(page, "Create account");
  await page.getByLabel("Username", { exact: true }).fill(prefix + id);
  await page.getByLabel("Password", { exact: true }).fill(secret);
  await click(page, "Create account");
  await page.getByLabel("Team name").waitFor();
  return page;
}
try {
  const a = await signup("owner"),
    b = await signup("guest");
  console.log("Registered two usernames");
  await a.getByLabel("Team name").fill("Test team");
  await click(a, "Create workspace");
  await a.getByLabel("Member username").fill("guest" + id);
  await a.getByLabel("Invitation role").selectOption("researcher");
  await click(a, "Invite");
  const link = await a.getByLabel("Invitation link").inputValue();
  assert.ok(link.startsWith(root + "/#Workspace?invite="));
  await b.goto(link);
  await click(b, "Accept invitation");
  await b
    .getByRole("option", { name: /Test team/ })
    .waitFor({ state: "attached" });
  console.log("Joined as researcher");
  await a.goto(root + "/#Team%20Research");
  await a.getByLabel("Project name").fill("Live test");
  await click(a, "Create project");
  await a.getByText(/Live · Can edit/).waitFor();
  await b.goto(root + "/#Team%20Research");
  await b.getByText(/Live · Can edit/).waitFor();
  await a.getByLabel("message", { exact: true }).fill("Test received");
  await click(a, "Send");
  await b.getByText("Test received", { exact: true }).waitFor();
  console.log("Live message received");
} finally {
  await browser.close();
}
