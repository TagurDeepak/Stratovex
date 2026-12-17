import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  use: { baseURL: "http://127.0.0.1:3000" },
  webServer: [
    {
      command: "node apps/api/dist/main.js",
      url: "http://127.0.0.1:4000/v1/health",
      env: {
        MARKET_SOURCE: "demo",
        MARKET_SYMBOLS: "SOL,BTC,ETH,JUP,RAY,LINK",
      },
    },
    {
      command: "npm run start -w @stratovex/web",
      url: "http://127.0.0.1:3000",
    },
  ],
});
