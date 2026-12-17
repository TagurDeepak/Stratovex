import { test, expect } from "@playwright/test";

for (const width of [360, 820, 1440]) {
  test("Overview at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.getByRole("button", { name: "1W" }).click();
    await expect(page.getByText("Past 7 days")).toBeVisible();
    await page.getByText("Chart data (UTC)").click();
    await expect(page.getByRole("table")).toBeVisible();
    expect(
      await page.locator("body").evaluate((body) => body.scrollWidth),
    ).toBe(width);
    await page.getByLabel("Use light theme").click();
    await expect(page.getByLabel("Use dark theme")).toBeVisible();
    await page.keyboard.press("Control+k");
    await page.getByLabel("Page name").fill("markets");
    await page.getByRole("dialog").getByText("Markets").click();
    await expect(page.getByText("SOL / USD")).toBeVisible();
    await expect(page.getByText("fresh", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "15m" }).click();
    await page.getByText("OHLCV table · UTC").click();
    await expect(page.getByRole("table")).toBeVisible();
    await page.getByLabel("Search assets").fill("bitcoin");
    await page.getByRole("link", { name: /BTC Bitcoin/ }).click();
    await expect(page.getByText("BTC / USD")).toBeVisible();
    await page.getByLabel("Alert price USD").fill("1");
    await page.getByText("Add alert").click();
    await expect(page.getByText(/Triggered/)).toBeVisible();
    expect(
      await page.locator("body").evaluate((body) => body.scrollWidth),
    ).toBe(width);
    await page.route("**/api/health", (route) =>
      route.fulfill({ status: 403 }),
    );
    if (width <= 1080) await page.getByLabel("Open menu").click();
    await page.getByRole("link", { name: "Operations" }).click();
    await expect(page.getByText("Access denied")).toBeVisible();
    await page.route("**/api/health", (route) =>
      route.fulfill({ json: { status: "ok" } }),
    );
    await page.getByText("Check again").click();
    await expect(page.getByText("API online")).toBeVisible();
  });
}

test("a missing stream update forces a fresh snapshot", async ({ page }) => {
  let connections = 0;
  await page.routeWebSocket("**/v1/markets/stream*", (client) => {
    connections++;
    const server = client.connectToServer();
    server.onMessage(message => {
      const frame = JSON.parse(message.toString());
      if (connections === 1 && !frame.full) {
        frame.sequence += 1;
      }
      client.send(JSON.stringify(frame));
    });
  });
  await page.goto("/#Markets");
  await expect(page.getByText("fresh", { exact: true })).toBeVisible();
  await expect.poll(() => connections, { timeout: 15000 }).toBeGreaterThan(1);
  await expect(page.getByText("fresh", { exact: true })).toBeVisible();
  await expect(page.getByText("SOL / USD")).toBeVisible();
});
