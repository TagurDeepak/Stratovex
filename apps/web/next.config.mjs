const apiOrigin = process.env.STRATOVEX_API_ORIGIN || "http://127.0.0.1:4000";

/** @type {import("next").NextConfig} */
const config = {
  distDir: process.env.STRATOVEX_BUILD_DIR || ".next",
  async headers() {
    return [{source:"/:path*", headers:[
      {key:"X-Content-Type-Options",value:"nosniff"},
      {key:"Referrer-Policy",value:"no-referrer"},
      {key:"Content-Security-Policy",value:"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' wss: ws://127.0.0.1:4000 ws://127.0.0.1:4100; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"}
    ]}];
  },
  poweredByHeader: false,
  async rewrites() {
    return [
      { source: "/v1/markets/stream", destination: apiOrigin + "/v1/markets/stream" },
      { source: "/v1/research/stream", destination: apiOrigin + "/v1/research/stream" },
      { source: "/api/ready", destination: apiOrigin + "/v1/health/ready" },
      { source: "/api/login-mode", destination: apiOrigin + "/v1/health/login" },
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
