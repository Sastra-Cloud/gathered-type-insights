import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { normalizeThemeId } from "@/themes/ids";
import type { ThemeId } from "@/themes/types";
import { auth } from "./auth";

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  admin: boolean;
  theme: ThemeId;
}

/** The signed-in user, verified against the database, or null. */
export const currentUser = cache(async (): Promise<CurrentUser | null> => {
  // Read the request first. During a build there is no request, so rendering stops here and
  // never needs the auth secret or the database.
  const requestHeaders = await headers();
  const result = await auth().api.getSession({ headers: requestHeaders });
  if (!result?.user || result.user.banned) return null;
  return { id: result.user.id, name: result.user.name, email: result.user.email, admin: result.user.role === "admin", theme: normalizeThemeId(result.user.theme) };
});

/**
 * Every page and server action calls this before touching data. The proxy only checks that a
 * session cookie is present; this is the check that counts.
 */
export async function requireUser(): Promise<CurrentUser> {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}

export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!user.admin) redirect("/");
  return user;
}
