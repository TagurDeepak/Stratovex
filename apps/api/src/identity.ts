import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

export const origin = process.env.WEB_ORIGIN ?? "http://127.0.0.1:3000";
export const handles = process.env.DEMO_HANDLES === "true";
const alias = /^[a-z0-9_]{3,24}@demo\.invalid$/;
export function allowedAccount(user: {
  email: string;
  emailVerified: boolean;
}) {
  return handles ? alias.test(user.email) : user.emailVerified;
}
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
});
pool.on("error", () =>
  console.warn('{"service":"postgres","status":"idle connection lost"}'),
);

export async function deliver(email: string, url: string) {
  if (handles) throw Error("Email is disabled for demo accounts");
  if (origin.startsWith("https://")) {
    const key = process.env.BREVO_API_KEY;
    const sender = process.env.MAIL_FROM;
    if (!sender || !key || new URL(url).origin !== origin)
      throw Error("Check transactional mail settings");
    const subject = url.includes("#Workspace?invite=")
      ? "Join a Stratovex workspace"
      : url.includes("#Settings?closure=")
        ? "Confirm Stratovex account deletion"
        : url.includes("/reset-password/")
          ? "Reset your Stratovex password"
          : "Verify your Stratovex email";
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        sender: { email: sender, name: "Stratovex" },
        to: [{ email }],
        subject,
        textContent:
          subject +
          "\n\n" +
          url +
          "\n\nIf unexpected, ignore this message. Do not share this link.",
      }),
    });
    if (!response.ok) throw Error("Email delivery unavailable");
    return;
  }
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
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (handles && !alias.test(user.email)) return false;
            return { data: user };
          },
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      requireEmailVerification: !handles,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => deliver(user.email, url),
    },
    emailVerification: {
      sendOnSignUp: !handles,
      sendVerificationEmail: async ({ user, url }) => deliver(user.email, url),
    },
    session: {
      expiresIn: 604800,
      updateAge: 86400,
      cookieCache: { enabled: false },
    },
    rateLimit: { enabled: true, window: 60, max: 100 },
    socialProviders:
      !handles &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET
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
