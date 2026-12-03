import { z } from "zod";
import { fromDay, isDay, toDay } from "@/lib/dates";
import type { Collected, CollectContext, Source } from "./types";

export const EBOOK_DOWNLOADS = "ebook_download_requests";
export const EBOOK_TIME_ZONE = "Asia/Phnom_Penh";
export const BOOK_SOURCES = ["book_shop", "reader_app", "ccr_downloads", "landing_downloads"] as const satisfies readonly Source[];
export type BookSource = (typeof BOOK_SOURCES)[number];

const book = z.object({
  id: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(500),
  count: z.number().int().nonnegative().max(2_147_483_647),
});
const history = z.object({
  timeZone: z.literal(EBOOK_TIME_ZONE),
  days: z.array(z.unknown()),
});
const exportDay = z.object({ date: z.string(), books: z.unknown().optional() });

/** Complete daily counts of full eBook requests owned by this source. An empty day is an observed zero. */
export function collectEbookDownloads(
  result: Collected, value: unknown, source: BookSource, externalId: string, context: CollectContext,
) {
  const parsed = history.safeParse(value);
  if (!parsed.success) {
    result.warnings.push("The eBook export has an invalid format or reporting timezone.");
    return;
  }
  const days = new Map<string, unknown>();
  const duplicates = new Set<string>();
  for (const entry of parsed.data.days) {
    const day = exportDay.safeParse(entry);
    if (!day.success) {
      result.warnings.push("The eBook export contains a day with a missing or invalid date.");
      continue;
    }
    const { date, books } = day.data;
    if (days.has(date)) duplicates.add(date);
    days.set(date, books);
  }
  for (const [date, entries] of days) {
    if (!isDay(date) || toDay(fromDay(date)) !== date || date < context.from || date > context.to) {
      result.warnings.push("The eBook export contains a date outside the requested range.");
      continue;
    }
    const books = z.array(book).safeParse(entries);
    if (duplicates.has(date) || !books.success || new Set(books.data.map((entry) => entry.id)).size !== books.data.length) {
      result.warnings.push(`The eBook export for ${date} is invalid or contains duplicate records.`);
      continue;
    }
    const metric = { source, externalId, metric: EBOOK_DOWNLOADS, day: date };
    result.metrics.push({ ...metric, value: books.data.reduce((sum, entry) => sum + entry.count, 0) });
    for (const entry of books.data) {
      if (entry.count > 0) {
        result.breakdowns.push({ ...metric, value: entry.count, dimension: "book", key: entry.id, label: entry.title });
      }
    }
  }
}
