/* global document, innerWidth */
import { Buffer } from "node:buffer";
import { chromium } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFile, readFile, readdir, unlink } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
let browser;
try {
  browser = await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  const base = "http://127.0.0.1:3100";
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(base + "/api/health")).ok) break;
    } catch {
      // Wait for the local server to start accepting requests.
    }
    await wait(500);
  }
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "/#Workspace");
  const email = randomUUID() + "@example.com",
    password = randomUUID();
  if (process.env.SAVE_DEMO === "1")
    await writeFile(
      ".npm-cache/demo-login.json",
      JSON.stringify({ email, password }),
      { mode: 0o600 },
    );
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 10000 });
  const credentials = async () => {
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password").fill(password);
  };
  await click("Create account");
  await credentials();
  await click("Create account");
  await page.getByText(/Open the verification/).waitFor({ timeout: 8000 });
  for (const file of await readdir("apps/api/.mailbox")) {
    const path = "apps/api/.mailbox/" + file;
    const msg = JSON.parse(await readFile(path, "utf8"));
    if (msg.email === email) {
      await page.goto(msg.url);
      await unlink(path);
      break;
    }
  }
  await page.goto(base + "/#Workspace");
  await credentials();
  await click("Sign in");
  await page.getByLabel("Team name").fill("Demo", { timeout: 8000 });
  await click("Create workspace");
  await page.getByLabel("Member email").waitFor({ timeout: 8000 });

  {
    console.log("risk-browser");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "Trade", exact: true }).click();
    await page.getByLabel("New portfolio name").fill("Browser");
    await click("Create portfolio");
    await page.getByLabel("Quantity", { exact: true }).fill("1");
    await click("Place paper order");
    await page.getByText(/Filled at/).waitFor({ timeout: 10000 });
    await page.getByText("Edit limits").click();
    await page.getByLabel("Order USD", { exact: true }).fill("5000");
    await click("Save limits");
    await page.getByText("Limits updated").waitFor({ timeout: 8000 });
    await page.getByLabel("Order type").selectOption("limit");
    await page.getByLabel("Trigger price USD").fill("100");
    await click("Place paper order");
    await click("Cancel order");
    await page
      .getByRole("status")
      .filter({ hasText: "Cancelled" })
      .waitFor({ timeout: 8000 });
    await page.getByText(/Historical 95% VaR/).waitFor({ timeout: 8000 });
    console.log("Policy, cancellation and risk display passed");
    await page.getByRole("link", { name: "Portfolio", exact: true }).click();
    await page.getByText("1.000000 SOL", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("1.000000 SOL", { exact: true }).waitFor();
    console.log("Browser paper order and persisted position passed");
  }

  {
    console.log("bt-browser");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "Strategy Lab", exact: true }).click();
    await page.getByLabel("Strategy name").fill("Trend");
    await click("Save experiment");
    await page
      .getByText("Trend · v1", { exact: true })
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 10000 });
    await click("Verify replay");
    await page
      .getByText("Replay matched all saved observations")
      .waitFor({ timeout: 10000 });
    await click("Save new version");
    await page
      .getByRole("heading", { name: "Trend · v2" })
      .waitFor({ timeout: 10000 });
    await click("Clone");
    await click("Save experiment");
    await page
      .getByRole("heading", { name: "Trend copy · v1" })
      .waitFor({ timeout: 10000 });
    await page.getByRole("link", { name: "Backtests", exact: true }).click();
    await click("Run backtest");
    await page
      .getByRole("heading", { name: "Performance" })
      .waitFor({ timeout: 15000 });
    for (const button of ["Trades CSV", "Report JSON"]) {
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        click(button),
      ]);
      if (await file.failure()) throw Error("Export failed");
      console.log(button, "passed");
    }
    await page.reload();
    await page
      .getByRole("heading", { name: "Performance" })
      .waitFor({ timeout: 15000 });
    console.log("Saved report passed");
  }

  {
    console.log("browser9");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + "/#Solana%20Intelligence");
    await click("Watch account");
    await page.getByText(/^1 unread/).waitFor({ timeout: 25000 });
    await click("Mark all read");
    await page.getByText(/^0 unread/).waitFor({ timeout: 4000 });
    await page.locator("table button").first().click();
    await page.getByText(/Fee 5000/).waitFor({ timeout: 4000 });
    await page.setViewportSize({ width: 375, height: 810 });
    if (
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      )
    )
      throw Error("Mobile overflow");
    console.log("Browser Solana passed");
  }

  {
    console.log("browser10");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + "/#Team%20Research");
    await page.reload();
    page.setDefaultTimeout(9000);
    await page.getByLabel("Project name").fill("Signals");
    await click("Create project");
    await page.getByText(/Live · Can edit/).waitFor();
    const note = page.getByLabel("Shared notebook", { exact: true });
    await note.fill("Momentum study");
    await click("Save revision");
    await page.getByText("Saved revision").waitFor();
    const other = await page.context().newPage();
    other.setDefaultTimeout(10000);
    await other.goto(base + "/#Team%20Research");
    await other.waitForFunction(
      () => document.querySelector("textarea")?.value === "Momentum study",
    );
    await note.fill("New Momentum study");
    await other
      .getByLabel("Shared notebook", { exact: true })
      .fill("Momentum study results");
    await Promise.all([
      click("Save revision"),
      other.getByRole("button", { name: "Save revision" }).click(),
    ]);
    for (const tab of [page, other])
      await tab.waitForFunction(
        () =>
          document.querySelector("textarea")?.value ===
          "New Momentum study results",
      );
    await page.getByLabel("message", { exact: true }).fill("volatility");
    await click("Send");
    await other.getByText("volatility", { exact: true }).waitFor();
    await click("Comments");
    await page.getByLabel("comment", { exact: true }).fill("check assumptions");
    await click("Post comment");
    await page.getByText("check assumptions", { exact: true }).waitFor();
    await click("Files");
    await page
      .getByLabel("Upload file")
      .setInputFiles({
        name: "sample.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("id,value\n1,45"),
      });
    await page.getByText("Download sample.csv").waitFor();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      click("Download sample.csv"),
    ]);
    if (await download.failure()) throw Error("download failed");
    await page
      .getByLabel("Search research", { exact: true })
      .fill("volatility");
    await click("Search research");
    await page.getByText(/Signals · message/).waitFor();
    await page.setViewportSize({ width: 375, height: 810 });
    if (
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      )
    )
      throw Error("Mobile overflow");
    console.log("Browser research passed");

    await other.close();
  }

  {
    console.log("browser12");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + "/#Automations");
    page.setDefaultTimeout(12000);
    await page.getByLabel("Workflow name").fill("Review notes");
    await click("Create workflow");
    await click("Run now");
    await page.getByText(/New · Review notes/).waitFor();
    await page
      .getByRole("button", { name: "Notifications", exact: true })
      .getByText("1")
      .waitFor();
    await click("Mark all read");
    await click("Pause");
    await page.getByText(/Review notes · Paused/).waitFor();
    await page.reload();
    await page.getByText(/Review notes · Paused/).waitFor();
    await page.getByText("succeeded", { exact: true }).waitFor();
    await click("Resume");
    await page.getByText(/Review notes · Active/).waitFor();
    await page.setViewportSize({ width: 375, height: 810 });
    if (
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      )
    )
      throw Error("Mobile overflow");
    console.log("Browser workflows passed");
  }

  {
    console.log("browser14");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + "/#Exchange%20Lab");
    await click("Submit order");
    await page.getByText("Cancel #1").waitFor({ timeout: 8000 });
    await page.waitForTimeout(1200);
    await page.goto(base + "/#Settings");
    await page.getByText(/Workspace activity/).click();
    await click("Refresh usage");
    await page
      .getByText("OrderAccepted", { exact: true })
      .waitFor({ timeout: 8000 });
    await page.setViewportSize({ width: 375, height: 810 });
    if (
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      )
    )
      throw Error("Mobile overflow");
    console.log("Browser settings passed");
  }

  {
    console.log("browser13");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + "/#Settings");
    page.setDefaultTimeout(15000);
    page.on("dialog", (d) => d.accept());
    await click("Start test checkout");
    await click("Confirm test checkout");
    await page.getByText("Plus", { exact: true }).waitFor();
    await click("Issue key");
    await page.getByText(/Copy this key now/).waitFor();
    const first = await page
      .locator("code")
      .filter({ hasText: /^sv_/ })
      .textContent();
    await click("Rotate");
    await page.waitForFunction(
      (t) =>
        Array.from(document.querySelectorAll("code")).some(
          (c) => c.textContent.startsWith("sv_") && c.textContent !== t,
        ),
      first,
    );
    await click("Revoke key");
    await page.getByText(/Read-only API keys · 0/).waitFor();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      click("Export my data"),
    ]);
    if (await download.failure()) throw Error("Download failed");
    await page.getByText(/Workspace audit/).click();
    await page.getByText("key.rotate", { exact: true }).waitFor();
    await page.setViewportSize({ width: 375, height: 810 });
    if (
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      )
    )
      throw Error("Mobile overflow");
  }
  if (errors.length) throw Error(errors.join(", "));
  console.log("Signed-in demo passed");
} finally {
  await browser?.close();
}
