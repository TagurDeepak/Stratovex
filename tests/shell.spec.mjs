import { test, expect } from "@playwright/test";

for (const width of [360, 820, 1440]) {
  test("Overview at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.getByRole("button", { name: "1W" }).click();
    await expect(page.getByText("Past 7 days")).toBeVisible();
    await page.getByText("Chart data (UTC)").click();
    await expect(page.getByRole("table")).toBeVisible();
    expect(await page.locator("body").evaluate(body => body.scrollWidth)).toBe(width);
    await page.getByLabel("Use light theme").click();
    await expect(page.getByLabel("Use dark theme")).toBeVisible();
    await page.keyboard.press("Control+k");
    await page.getByLabel("Page name").fill("markets");
    await page.getByRole("dialog").getByText("Markets").click();
    await expect(page.getByText("Markets is planned")).toBeVisible();
    await page.route("**/api/health", route => route.fulfill({ status: 403 }));
    if (width <= 1080) await page.getByLabel("Open menu").click();
    await page.getByRole("link", { name: "Operations" }).click();
    await expect(page.getByText("Access denied")).toBeVisible();
    await page.route("**/api/health", route => route.fulfill({ json: { status: "ok" } }));
    await page.getByText("Check again").click();
    await expect(page.getByText("API online")).toBeVisible();
  });
}
