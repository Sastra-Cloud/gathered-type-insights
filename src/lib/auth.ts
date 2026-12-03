import { readIdentity } from "@/config/identity";
import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin, haveIBeenPwned } from "better-auth/plugins";
import { db } from "@/db/client";
import { account, rateLimit, session, user, verification } from "@/db/schema";

import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./password";
import { accountSignInHooks } from "./sign-in-limit";

export { MIN_PASSWORD_LENGTH };

function authSecret() {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET must be set to at least 32 random characters");
  return secret;
}

const ADMIN_HTTP_PATHS = [
  "/admin/set-role",
  "/admin/create-user",
  "/admin/update-user",
  "/admin/remove-user",
  "/admin/set-user-password",
  "/admin/list-users",
  "/admin/get-user",
  "/admin/list-user-sessions",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
  "/admin/ban-user",
  "/admin/unban-user",
  "/admin/impersonate-user",
  "/admin/stop-impersonating",
  "/admin/has-permission",
];

function createAuth() {
  const production = process.env.NODE_ENV === "production";
  const trustedProxies = (process.env.AUTH_TRUSTED_PROXIES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const secret = authSecret();
  return betterAuth({
    appName: readIdentity(process.env).name,
    baseURL: process.env.APP_URL?.trim() || undefined,
    secret,
    hooks: accountSignInHooks(secret),
    database: drizzleAdapter(db(), { provider: "pg", schema: { user, session, account, verification, rateLimit } }),
    user: { additionalFields: { theme: { type: "string", required: false, input: false } } },
    emailAndPassword: {
      enabled: true,
      // Nobody can register: an admin adds each person on the Account page.
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
    },
    session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24 },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 120,
      // Five password attempts per address every five minutes.
      customRules: { "/sign-in/email": { window: 300, max: 5 } },
    },
    advanced: {
      cookiePrefix: "insights",
      useSecureCookies: production,
      ipAddress: {
        // The sign-in limit counts per address, read from a header the proxy in front sets itself.
        // Traefik (Coolify) overwrites x-real-ip; behind Cloudflare use cf-connecting-ip. A header
        // that carries a chain of addresses, like x-forwarded-for, is ignored unless the proxies
        // in the chain are listed in AUTH_TRUSTED_PROXIES.
        ipAddressHeaders: [process.env.AUTH_IP_HEADER?.trim().toLowerCase() || "x-real-ip"],
        ...(trustedProxies.length ? { trustedProxies } : {}),
      },
    },
    // The admin plugin's HTTP endpoints are closed: nothing in the browser calls them, and
    // set-role would let the only admin demote themselves. People are managed through the
    // server actions on the Account page, which call the same functions in-process.
    disabledPaths: [...ADMIN_HTTP_PATHS, "/change-password"],
    // Our server actions and bootstrap check passwords before calling the API.
    plugins: [admin(), haveIBeenPwned({ paths: ["/sign-up/email", "/reset-password", "/admin/set-user-password"] }), nextCookies()],
  });
}

const globalForAuth = globalThis as unknown as { insightsAuth?: ReturnType<typeof createAuth> };

/** Created on first use, so a build without a database or secret still succeeds. */
export function auth() {
  globalForAuth.insightsAuth ??= createAuth();
  return globalForAuth.insightsAuth;
}
