"use server";

import { msg } from "@/i18n";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { BOOK_SOURCES } from "@/collectors/ebook-downloads";
import { db } from "@/db/client";
import { downloadBooks, downloadBookLinks } from "@/db/schema";
import { requireAdmin } from "@/lib/guard";

interface LinkState { message?: string; ok?: boolean }

const selection = z.object({
  bookId: z.union([z.uuid(), z.literal("")]),
  title: z.string().trim().max(500),
  links: z.array(z.object({
    source: z.enum(BOOK_SOURCES),
    sourceBookId: z.string().trim().min(1).max(200),
  })).min(1).max(BOOK_SOURCES.length),
}).refine((form) => Boolean(form.bookId || form.title), { message: msg("Choose an existing book or enter a title.") });

class LinkConflict extends Error {}

export async function saveBookLinks(_previous: LinkState, form: FormData): Promise<LinkState> {
  await requireAdmin();
  const result = selection.safeParse({
    bookId: form.get("bookId") ?? "",
    title: form.get("title") ?? "",
    links: BOOK_SOURCES.flatMap((source) => {
      const sourceBookId = form.get(source);
      return typeof sourceBookId === "string" && sourceBookId.trim() ? [{ source, sourceBookId }] : [];
    }),
  });
  if (!result.success) return { message: msg("Choose or name a book and enter at least one valid source ID.") };

  try {
    await db().transaction(async (tx) => {
      const { title, links } = result.data;
      let { bookId } = result.data;
      if (bookId) {
        const [existing] = await tx.select({ id: downloadBooks.id }).from(downloadBooks)
          .where(eq(downloadBooks.id, bookId)).for("key share");
        if (!existing) throw new LinkConflict(msg("That book no longer exists."));
      } else {
        const [created] = await tx.insert(downloadBooks).values({ title }).returning({ id: downloadBooks.id });
        bookId = created.id;
      }
      for (const link of links) {
        const [created] = await tx.insert(downloadBookLinks).values({ ...link, bookId }).onConflictDoNothing().returning();
        if (created) continue;
        const [existing] = await tx.select({ bookId: downloadBookLinks.bookId }).from(downloadBookLinks).where(and(
          eq(downloadBookLinks.source, link.source),
          eq(downloadBookLinks.sourceBookId, link.sourceBookId),
        )).for("update");
        if (existing?.bookId !== bookId) throw new LinkConflict(msg("One of those IDs is linked to another book. Remove that link first."));
      }
    });
  } catch (error) {
    if (error instanceof LinkConflict) return { message: error.message };
    throw error;
  }
  revalidatePath("/shop/downloads");
  revalidatePath("/shop/downloads/links");
  return { message: msg("Book links saved."), ok: true };
}

export async function removeBookLink(form: FormData) {
  await requireAdmin();
  const source = z.enum(BOOK_SOURCES).safeParse(form.get("source"));
  const sourceBookId = z.string().min(1).max(200).safeParse(form.get("sourceBookId"));
  const bookId = z.uuid().safeParse(form.get("bookId"));
  if (!source.success || !sourceBookId.success || !bookId.success) return;
  await db().delete(downloadBookLinks).where(and(
    eq(downloadBookLinks.source, source.data),
    eq(downloadBookLinks.sourceBookId, sourceBookId.data),
    eq(downloadBookLinks.bookId, bookId.data),
  ));
  revalidatePath("/shop/downloads");
  revalidatePath("/shop/downloads/links");
}
