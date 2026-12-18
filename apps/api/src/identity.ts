import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

export const origin = process.env.WEB_ORIGIN ?? "http://127.0.0.1:3000";
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
});
pool.on("error", () =>
  console.warn('{"service":"postgres","status":"idle connection lost"}'),
);

export async function deliver(email: string, url: string) {
  if (
    process.env.LOCAL_MAILBOX !== "true" ||
    !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)
  )
    throw new Error("Local mail disabled");
  await mkdir(".mailbox", { recursive: true, mode: 0o700 });
  await writeFile(
    ".mailbox/" + randomUUID() + ".json",
    JSON.stringify({ email, url }),
    { mode: 0o600 },
  );
}

export function configureAuth() {
  if (
    !process.env.BETTER_AUTH_SECRET ||
    process.env.BETTER_AUTH_SECRET.length < 32
  )
    throw new Error("Set BETTER_AUTH_SECRET");
  return betterAuth({
    appName: "Stratovex",
    baseURL: origin,
    basePath: "/api/auth",
    trustedOrigins: [origin],
    database: pool,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => deliver(user.email, url),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url }) => deliver(user.email, url),
    },
    session: {
      expiresIn: 604800,
      updateAge: 86400,
      cookieCache: { enabled: false },
    },
    rateLimit: { enabled: true, window: 60, max: 100 },
    socialProviders:
      process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: process.env.GOOGLE_CLIENT_ID,
              clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            },
          }
        : {},
    plugins: [twoFactor()],
  });
}
let instance: ReturnType<typeof configureAuth> | undefined;
export function identity() {
  return (instance ??= configureAuth());
}
