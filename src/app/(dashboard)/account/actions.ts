"use server";

import { msg } from "@/i18n";
import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, passwordProblem } from "@/lib/password";
import { currentUser } from "@/lib/guard";

export interface FormState {
  ok?: boolean;
  message?: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

/** Present actionable library errors using the same language as the form. */
function failure(error: unknown, fallback: string): FormState {
  if (error instanceof APIError) {
    switch (error.body?.code) {
      case "INVALID_PASSWORD":
        return { message: msg("Invalid password") };
      case "USER_ALREADY_EXISTS":
      case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
        return { message: msg("User already exists. Use another email.") };
      case "USER_NOT_FOUND":
        return { message: msg("User not found") };
    }
  }
  console.error("[account]", error);
  return { message: fallback };
}

async function passwordFeedback(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) return msg("Use at least {count} characters.", { count: MIN_PASSWORD_LENGTH });
  if (password.length > MAX_PASSWORD_LENGTH) return msg("Use at most {count} characters.", { count: MAX_PASSWORD_LENGTH });
  const problem = await passwordProblem(password);
  if (!problem) return null;
  return problem === "This password appeared in a data breach. Choose a different password."
    ? msg("This password appeared in a data breach. Choose a different password.")
    : msg("The password could not be checked for breaches. Try again later.");
}

export async function changePassword(_previous: FormState, form: FormData): Promise<FormState> {
  if (!(await currentUser())) return { message: msg("Sign in again.") };
  const newPassword = String(form.get("newPassword") ?? "");
  const problem = await passwordFeedback(newPassword);
  if (problem) return { message: problem };
  try {
    await auth().api.changePassword({
      body: { currentPassword: String(form.get("currentPassword") ?? ""), newPassword, revokeOtherSessions: true },
      headers: await headers(),
    });
    return { ok: true, message: msg("Password changed. Other devices were signed out.") };
  } catch (error) {
    return failure(error, msg("The password could not be changed."));
  }
}

/** Each admin action re-checks the role here: a server action can be called by anyone who is signed in. */
async function adminOnly() {
  const user = await currentUser();
  return user?.admin ? user : null;
}

export async function addPerson(_previous: FormState, form: FormData): Promise<FormState> {
  if (!(await adminOnly())) return { message: msg("Only an admin can add people.") };
  const name = text(form, "name");
  const email = text(form, "email").toLowerCase();
  const password = String(form.get("password") ?? "");
  const role = text(form, "role") === "admin" ? "admin" : "user";
  if (!name) return { message: msg("Enter a name.") };
  if (!EMAIL.test(email)) return { message: msg("Enter a valid email address.") };
  const problem = await passwordFeedback(password);
  if (problem) return { message: problem };
  try {
    await auth().api.createUser({ body: { name, email, password, role }, headers: await headers() });
    revalidatePath("/account");
    return { ok: true, message: msg("{name} can now sign in. Share the password with them privately.", { name }) };
  } catch (error) {
    return failure(error, msg("That person could not be added."));
  }
}

export async function removePerson(userId: string): Promise<FormState> {
  const admin = await adminOnly();
  if (!admin) return { message: msg("Only an admin can remove people.") };
  if (userId === admin.id) return { message: msg("You cannot remove your own account.") };
  try {
    await auth().api.removeUser({ body: { userId }, headers: await headers() });
    revalidatePath("/account");
    return { ok: true };
  } catch (error) {
    return failure(error, msg("That person could not be removed."));
  }
}
