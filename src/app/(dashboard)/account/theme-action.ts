"use server";

import { msg } from "@/i18n";
import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db/client";
import { user } from "@/db/schema";
import { currentUser } from "@/lib/guard";
import { isThemeId } from "@/themes/ids";

export async function chooseTheme(themeId: string) {
  const me = await currentUser();
  if (!me) return { message: msg("Sign in to change your theme.") };
  if (!isThemeId(themeId)) return { message: msg("Choose an available theme.") };

  await db().update(user).set({ theme: themeId }).where(eq(user.id, me.id));
  refresh();
  return {};
}
