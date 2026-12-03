import { z } from "zod";
import { isDay } from "@/lib/dates";
import { collectEbookDownloads } from "./ebook-downloads";
import { bearer } from "./google-auth";
import { requestJson } from "./http";
import { emptyCollected, type Collected, type CollectContext, type Collector } from "./types";

/** CCR's eBook downloads from before its daily counts began, which have no date. */
export const CCR_UNDATED_EBOOKS = "ebook_downloads_undated";

/**
 * CCR's other tracked links, by the link type its export uses. CCR keeps only a lifetime counter
 * for each, so each is stored as a daily reading (`lifetime_clicks_audio`, …), like the app's.
 */
export const CCR_LINKS = [
  "audio", "video", "video_lessons", "purchase", "english_purchase", "english_kindle", "external",
  "missionary_download", "missionary_audio", "missionary_external",
] as const;
export type CcrLink = (typeof CCR_LINKS)[number];
export const ccrLinkMetric = (link: CcrLink) => `lifetime_clicks_${link}`;

const count = z.number().int().nonnegative().max(2_147_483_647);
const totals = z.object({
  undated: z.object({
    before: z.string().nullable(),
    ebookDownloads: count,
    books: z.array(z.object({ id: z.string().trim().min(1).max(200), title: z.string().trim().min(1).max(500), count })),
  }).optional(),
  linkClicks: z.record(z.string(), z.unknown()).optional(),
});

/** The running totals the export carries beside its daily counts, read on the day of collection. */
function collectTotals(result: Collected, value: unknown, externalId: string, context: CollectContext) {
  const source = "ccr_downloads" as const;
  // An export that is not an object at all has already been reported by the daily counts.
  if (!value || typeof value !== "object") return;
  const parsed = totals.safeParse(value);
  if (!parsed.success) {
    result.warnings.push("The CCR export's running totals have an invalid format.");
    return;
  }
  const day = context.now.toISOString().slice(0, 10);
  const { undated, linkClicks } = parsed.data;
  if (undated) {
    const sum = undated.books.reduce((total, book) => total + book.count, 0);
    if ((undated.before !== null && !isDay(undated.before)) || sum !== undated.ebookDownloads
      || new Set(undated.books.map((book) => book.id)).size !== undated.books.length) {
      result.warnings.push("The CCR export's undated eBook downloads are inconsistent.");
    } else {
      result.metrics.push({ source, externalId, metric: CCR_UNDATED_EBOOKS, day, value: undated.ebookDownloads });
      for (const book of undated.books) {
        if (book.count > 0) {
          result.breakdowns.push({ source, externalId, metric: CCR_UNDATED_EBOOKS, day, dimension: "book", key: book.id, label: book.title, value: book.count });
        }
      }
    }
  }
  for (const link of CCR_LINKS) {
    const clicks = count.safeParse(linkClicks?.[link]);
    if (clicks.success) result.metrics.push({ source, externalId, metric: ccrLinkMetric(link), day, value: clicks.data });
  }
}

export const ccrDownloadsCollector: Collector = {
  source: "ccr_downloads",
  label: "eBook library eBooks",
  requires: ["LIBRARY_DOWNLOADS_URL", "LIBRARY_DOWNLOADS_TOKEN"],
  configured: (env) => Boolean(env.LIBRARY_DOWNLOADS_URL?.trim() && env.LIBRARY_DOWNLOADS_TOKEN?.trim()),
  maxHistoryDays: 400,
  maxRangeDays: 31,
  async collect(context) {
    const source = "ccr_downloads" as const;
    const origin = new URL(context.env.LIBRARY_DOWNLOADS_URL!.trim()).origin;
    const externalId = new URL(origin).host;
    const data = await requestJson<unknown>(
      context.fetch,
      `${origin}/api/analytics/ebook-downloads?from=${context.from}&to=${context.to}`,
      { headers: bearer(context.env.LIBRARY_DOWNLOADS_TOKEN!.trim()) },
    );
    const result = emptyCollected();
    result.properties.push({ source, externalId, name: "eBook library", url: origin });
    collectEbookDownloads(result, data, source, externalId, context);
    collectTotals(result, data, externalId, context);
    return result;
  },
};
