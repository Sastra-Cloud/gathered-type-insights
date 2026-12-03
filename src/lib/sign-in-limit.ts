import { createHmac } from "node:crypto";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { pool } from "@/db/client";

const LIMIT = 20;
const PAUSE_MS = 15 * 60_000;

export function accountSignInHooks(secret: string) {
  const key = (email: unknown) => typeof email === "string"
    ? createHmac("sha256", secret).update(email.toLowerCase()).digest("hex")
    : null;

  return {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/email") return;
      const emailKey = key(ctx.body?.email);
      if (!emailKey) return;
      const result = await pool().query(
        "SELECT 1 FROM sign_in_failures WHERE email_key = $1 AND paused_until > now()",
        [emailKey],
      );
      if (result.rowCount) throw new APIError("TOO_MANY_REQUESTS", { message: "Too many attempts. Try again in a few minutes." });
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/email") return;
      const emailKey = key(ctx.body?.email);
      if (!emailKey) return;
      if (ctx.context.newSession) {
        await pool().query("DELETE FROM sign_in_failures WHERE email_key = $1", [emailKey]);
      } else {
        const outcome = ctx.context.returned;
        if (!(outcome instanceof APIError) || outcome.body?.code !== "INVALID_EMAIL_OR_PASSWORD") return;
        await pool().query(
          `INSERT INTO sign_in_failures (email_key, failures) VALUES ($1, 1)
           ON CONFLICT (email_key) DO UPDATE SET
             updated_at = now(),
             failures = CASE WHEN sign_in_failures.paused_until IS NULL THEN sign_in_failures.failures + 1 ELSE 1 END,
             paused_until = CASE WHEN sign_in_failures.paused_until IS NULL AND sign_in_failures.failures + 1 >= $2
               THEN now() + $3 * interval '1 millisecond' ELSE NULL END
           WHERE sign_in_failures.paused_until IS NULL OR sign_in_failures.paused_until <= now()`,
          [emailKey, LIMIT, PAUSE_MS],
        );
        // A failure is recorded for unknown addresses too, so stale rows are cleared as we go.
        await pool().query("DELETE FROM sign_in_failures WHERE updated_at < now() - interval '1 day'");
      }
    }),
  };
}
