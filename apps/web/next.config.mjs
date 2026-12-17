const apiOrigin = process.env.STRATOVEX_API_ORIGIN || "http://127.0.0.1:4000";

/** @type {import("next").NextConfig} */
const config = {
  poweredByHeader: false,
  async rewrites() {
    return [{ source: "/api/health", destination: new URL("/v1/health", apiOrigin).href }];
  },
};

export default config;
