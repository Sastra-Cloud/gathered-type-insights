import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { removeBookLink, saveBookLinks } from "@/app/(dashboard)/shop/downloads/links/actions";
import DownloadHistoryPage from "@/app/(dashboard)/shop/downloads/page";
import { CCR_UNDATED_EBOOKS, ccrDownloadsCollector, ccrLinkMetric } from "@/collectors/ccr-downloads";
import { EBOOK_DOWNLOADS, EBOOK_TIME_ZONE } from "@/collectors/ebook-downloads";
import { readerAppCollector } from "@/collectors/reader-app";
import { shopCollector } from "@/collectors/book-shop";
import type { CollectContext } from "@/collectors/types";
import { loadDownloadHistory } from "@/data/download-history";
import { suggestBookLinks } from "@/lib/book-links";
import { addDays, yesterday } from "@/lib/dates";

vi.mock("server-only", () => ({}));
const { query, db, requireAdmin, requireUser } = vi.hoisted(() => ({
  query: vi.fn(), db: vi.fn(), requireAdmin: vi.fn(), requireUser: vi.fn(),
}));
vi.mock("@/db/client", () => ({ pool: () => ({ query }), db }));
vi.mock("@/lib/guard", () => ({ requireAdmin, requireUser }));
vi.mock("@/components/filter-transition", () => ({ PageContent: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/themes", () => ({ resolveKit: () => ({ Section: "section", Skeleton: () => null }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const from = "2026-11-19";
const to = "2026-11-20";
const title = { id: "book-1", title: "A Brief Introduction to the Bible", count: 1 };
const history = { timeZone: EBOOK_TIME_ZONE, days: [{ date: from, books: [title] }, { date: to, books: [] }] };

function context(body: unknown): CollectContext {
  return {
    fetch: vi.fn<typeof fetch>().mockResolvedValue(Response.json(body)),
    from,
    to,
    now: new Date("2026-11-21T03:00:00Z"),
    env: {
      LIBRARY_DOWNLOADS_URL: "https://ccr.example",
      LIBRARY_DOWNLOADS_TOKEN: "read-token",
      READER_APP_API_URL: "https://app.example",
      READER_APP_INSIGHTS_TOKEN: "app-token",
      SHOP_URL: "https://shop.example",
      SHOP_INSIGHTS_KEY: "shop-token",
    },
  };
}

describe("eBook download collectors", () => {
  it("collects dated titles and an explicit zero from the CCR read-only feed", async () => {
    const input = context(history);
    const result = await ccrDownloadsCollector.collect(input);
    expect(input.fetch).toHaveBeenCalledWith(`https://ccr.example/api/analytics/ebook-downloads?from=${from}&to=${to}`, expect.objectContaining({
      method: "GET",
      headers: expect.objectContaining({ authorization: "Bearer read-token" }),
      redirect: "error",
    }));
    expect(result.metrics.map(({ day, value, metric }) => [day, value, metric])).toEqual([
      [from, 1, EBOOK_DOWNLOADS], [to, 0, EBOOK_DOWNLOADS],
    ]);
    expect(result.breakdowns).toMatchObject([{ dimension: "book", key: title.id, label: title.title, value: 1 }]);
  });

  it("keeps CCR's undated downloads and link counters as readings on the day of collection", async () => {
    const result = await ccrDownloadsCollector.collect(context({
      ...history,
      undated: { before: "2026-11-25", ebookDownloads: 13_700, books: [{ id: "bible", title: "ព្រះគម្ពីរ", count: 13_664 }, { id: "old", title: "Old", count: 36 }] },
      linkClicks: { audio: 5223, purchase: 2651, missionary_download: 0, unknown_link: 9, video: -1 },
    }));
    const day = "2026-11-21";
    expect(result.metrics).toEqual(expect.arrayContaining([
      expect.objectContaining({ metric: CCR_UNDATED_EBOOKS, day, value: 13_700 }),
      expect.objectContaining({ metric: ccrLinkMetric("audio"), day, value: 5223 }),
      expect.objectContaining({ metric: ccrLinkMetric("purchase"), day, value: 2651 }),
      expect.objectContaining({ metric: ccrLinkMetric("missionary_download"), day, value: 0 }),
    ]));
    // Unknown links and impossible counts are not stored.
    expect(result.metrics.some(({ metric }) => metric.endsWith("unknown_link") || metric === ccrLinkMetric("video"))).toBe(false);
    expect(result.breakdowns).toContainEqual(expect.objectContaining({ metric: CCR_UNDATED_EBOOKS, day, dimension: "book", key: "bible", label: "ព្រះគម្ពីរ", value: 13_664 }));
    expect(result.warnings).toEqual([]);
  });

  it("reports undated totals that do not add up and still keeps the daily counts", async () => {
    const result = await ccrDownloadsCollector.collect(context({
      ...history,
      undated: { before: "2026-11-25", ebookDownloads: 99, books: [{ id: "bible", title: "Bible", count: 5 }] },
    }));
    expect(result.metrics.some(({ metric }) => metric === CCR_UNDATED_EBOOKS)).toBe(false);
    expect(result.metrics.filter(({ metric }) => metric === EBOOK_DOWNLOADS)).toHaveLength(2);
    expect(result.warnings).toEqual([expect.stringContaining("undated")]);
  });

  it("accepts an export without running totals", async () => {
    const result = await ccrDownloadsCollector.collect(context(history));
    expect(result.warnings).toEqual([]);
    expect(result.metrics.every(({ metric }) => metric === EBOOK_DOWNLOADS)).toBe(true);
  });

  it("drops ambiguous days and keeps other complete days", async () => {
    const result = await ccrDownloadsCollector.collect(context({
      ...history,
      days: [{ date: from, books: [title, title] }, { date: to, books: [] }],
    }));
    expect(result.metrics).toMatchObject([{ day: to, value: 0 }]);
    expect(result.warnings).toEqual([expect.stringContaining(from)]);
  });

  it("does not mistake legacy Shop clicks, app completions or a truncated app export for complete coverage", async () => {
    const shop = await shopCollector.collect(context({ days: [{ date: from, downloads: 5 }] }));
    const app = await readerAppCollector.collect(context({
      truncated: true,
      ebookDownloadHistory: history,
      days: [{ date: from, events: { book_download_completed: 2 } }],
    }));
    expect(shop.metrics).toMatchObject([{ metric: "downloads", value: 5 }]);
    expect(app.metrics).toContainEqual(expect.objectContaining({ metric: "downloads", value: 2 }));
    expect(app.metrics.some(({ metric }) => metric === EBOOK_DOWNLOADS)).toBe(false);
  });

  it.each([shopCollector, readerAppCollector])("accepts complete history from $source", async (collector) => {
    const result = await collector.collect(context({ ebookDownloadHistory: history }));
    expect(result.metrics).toMatchObject([{ day: from, value: 1 }, { day: to, value: 0 }]);
  });
});

it("suggests title matches across sources and leaves ambiguous editions for manual review", () => {
  const shop = { source: "book_shop" as const, sourceBookId: "shop-book", title: "A Brief Introduction to the Bible" };
  const app = { source: "reader_app" as const, sourceBookId: "app-book", title: "A brief introduction to the Bible!" };
  expect(suggestBookLinks([shop, app])).toEqual([[shop, app]]);
  expect(suggestBookLinks([shop, app, { ...app, sourceBookId: "other-edition" }])).toEqual([]);
});

it("checks administrator access before writing or removing a link", async () => {
  const error = new Error("Access denied");
  requireAdmin.mockRejectedValue(error);
  await expect(saveBookLinks({}, new FormData())).rejects.toBe(error);
  await expect(removeBookLink(new FormData())).rejects.toBe(error);
  expect(db).not.toHaveBeenCalled();
});

it("allows an administrator to confirm IDs for all four book sources", async () => {
  const bookId = "b040de8e-8213-41d2-ab41-9cd0fab7e44d";
  const form = new FormData();
  form.set("bookId", bookId);
  form.set("book_shop", "shop-book");
  form.set("reader_app", "app-book");
  form.set("ccr_downloads", "ccr-book");
  form.set("landing_downloads", "landing-book");
  const values = vi.fn(() => ({ onConflictDoNothing: () => ({ returning: async () => [{}] }) }));
  requireAdmin.mockResolvedValueOnce({ admin: true });
  db.mockReturnValueOnce({ transaction: (run: (tx: unknown) => unknown) => run({
    select: () => ({ from: () => ({ where: () => ({ for: async () => [{ id: bookId }] }) }) }),
    insert: () => ({ values }),
  }) });

  await expect(saveBookLinks({}, form)).resolves.toMatchObject({ ok: true });
  expect(values).toHaveBeenCalledTimes(4);
  expect(values).toHaveBeenCalledWith({ bookId, source: "landing_downloads", sourceBookId: "landing-book" });
});

function verified(source: string, day: string, value: number | null) {
  return { source, metric: EBOOK_DOWNLOADS, day, value };
}

it("combines only dates with complete coverage and does not double count overlapping source properties", async () => {
  query.mockResolvedValueOnce({ rows: [
    verified("book_shop", from, 2),
    verified("reader_app", from, 0),
    verified("ccr_downloads", from, 1),
    verified("landing_downloads", from, 4),
    verified("book_shop", to, 5),
    verified("book_shop", to, 5),
    verified("ccr_downloads", to, 1),
  ] });
  expect(await loadDownloadHistory(from, to)).toMatchObject([
    { day: from, app: 0, landing: 4, total: 3 },
    { day: to, shop: null, app: null, total: null },
  ]);
});

it("renders landing counts and observed zeroes when Shop, App and CCR have no coverage", async () => {
  const to = yesterday();
  const from = addDays(to, -1);
  requireUser.mockResolvedValue({ admin: false, theme: "strip" });
  db.mockReturnValueOnce({ select: () => ({ from: () => ({ orderBy: async () => [] }) }) });
  query.mockResolvedValueOnce({ rows: [
    verified("landing_downloads", from, 17),
    verified("landing_downloads", to, 0),
  ] });
  const stream = await renderToReadableStream(DownloadHistoryPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve({ from, to }),
  }));
  await stream.allReady;
  const html = await new Response(stream).text();
  expect(query).toHaveBeenLastCalledWith(expect.any(String), [expect.arrayContaining(["landing_downloads"]), from, to, EBOOK_DOWNLOADS, null]);
  expect(html).toContain("Landing pages</th>");
  expect(html).toContain("Shop + App + eBook library</th>");
  expect(html).toMatch(/<td[^>]*>17<\/td>/);
  expect(html).toMatch(/<td[^>]*>0<\/td>/);
});
