const apiOrigin = process.env.STRATOVEX_API_ORIGIN || "http://127.0.0.1:4000";

/** @type {import("next").NextConfig} */
const config = {
  poweredByHeader: false,
  async rewrites() {
    return [
      { source: "/api/operations/:path*", destination: apiOrigin + "/v1/operations/:path*" },
      { source: "/api/automations/:path*", destination: apiOrigin + "/v1/automations/:path*" },
      { source: "/api/exchange", destination: apiOrigin + "/v1/exchange" },
      { source: "/api/research/:path*", destination: apiOrigin + "/v1/research/:path*" },
      { source: "/api/solana", destination: apiOrigin + "/v1/solana" },
      { source: "/api/backtests/progress", destination: apiOrigin + "/v1/backtests/progress" },
      { source: "/api/backtests", destination: apiOrigin + "/v1/backtests" },
      { source: "/api/strategies", destination: apiOrigin + "/v1/strategies" },
      { source: "/api/paper", destination: apiOrigin + "/v1/paper" },
      { source: "/api/markets/candles", destination: apiOrigin + "/v1/markets/candles" },
      { source: "/api/auth/:path*", destination: apiOrigin + "/api/auth/:path*" },
      { source: "/api/workspaces/:path*", destination: apiOrigin + "/v1/workspaces/:path*" },
      { source: "/api/health", destination: new URL("/v1/health", apiOrigin).href }
    ];
  },
};

export default config;
