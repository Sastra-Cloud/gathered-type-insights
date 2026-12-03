import "server-only";
import { hashPassword } from "better-auth/crypto";
import { auth } from "./auth";
import { passwordProblem } from "./password";

/**
 * Creates the first admin from ADMIN_EMAIL and ADMIN_PASSWORD, so a fresh deployment can be signed
 * in to. An existing account is left alone unless ADMIN_RESET=true, which is the way back in after
 * a forgotten password: set it for one deploy, sign in, then remove it.
 */
export async function ensureAdmin(env: Record<string, string | undefined> = process.env) {
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;
  if (!email || !password) return;
  const context = await auth().$context;
  const existing = await context.internalAdapter.findUserByEmail(email);
  if (existing && env.ADMIN_RESET !== "true") return;
  const problem = await passwordProblem(password, true);
  if (problem) {
    console.error(`[auth] ADMIN_PASSWORD refused. ${problem}`);
    return;
  }
  if (!existing) {
    // Called without request headers, this is a trusted server-side call and needs no session.
    await auth().api.createUser({
      body: { email, password, name: env.ADMIN_NAME?.trim() || "Admin", role: "admin" },
    });
    console.log(`[auth] created the first admin, ${email}`);
    return;
  }

  if (env.ADMIN_RESET === "true") {
    await context.internalAdapter.updatePassword(existing.user.id, await hashPassword(password));
    await context.internalAdapter.updateUser(existing.user.id, { role: "admin", banned: false });
    await context.internalAdapter.deleteUserSessions(existing.user.id);
    console.log(`[auth] reset the password of ${email} and signed out its sessions. Remove ADMIN_RESET now.`);
  }
}
