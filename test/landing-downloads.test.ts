import { describe, expect, it, vi } from "vitest";
import { collectorFor } from "@/collectors";
import { EBOOK_DOWNLOADS, EBOOK_TIME_ZONE } from "@/collectors/ebook-downloads";
import { landingDownloadsCollector } from "@/collectors/landing-downloads";
import { addDays, daysBetween, eachDay } from "@/lib/dates";

const origin = "https://marketing.press.example.org";
const path = "/_gathered-type/analytics/ebook-downloads";
const token = "landing-export-test-token";
const from = "2026-11-18";
const to = "2026-11-20";

const env = { LANDING_DOWNLOADS_URL: origin, LANDING_DOWNLOADS_TOKEN: token };
const range = { from, to, now: new Date("2026-11-21T03:00:00Z") };
const history = (days: unknown[]) => Response.json({ timeZone: EBOOK_TIME_ZONE, days });

describe("landing page eBook downloads", () => {
  it("registers the collector and requires both settings", () => {
    expect(collectorFor("landing_downloads")).toBe(landingDownloadsCollector);
    expect(landingDownloadsCollector.configured(env)).toBe(true);
    expect(landingDownloadsCollector.configured({ LANDING_DOWNLOADS_URL: origin })).toBe(false);
    expect(landingDownloadsCollector.configured({ LANDING_DOWNLOADS_TOKEN: token })).toBe(false);
  });

  it("requests complete daily counts with a header-only bearer token and preserves the distinction between zero and missing", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(history([
      { date: "2026-11-19", books: [{ id: "one", title: "Book one", count: 3 }, { id: "two", title: "Book two", count: 2 }] },
      { date: to, books: [] },
    ]));
    const result = await landingDownloadsCollector.collect({ ...range, env, fetch });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${origin}${path}?from=${from}&to=${to}`, expect.objectContaining({
      method: "GET",
      headers: expect.objectContaining({ authorization: `Bearer ${token}` }),
      redirect: "error",
    }));
    const property = { source: "landing_downloads", externalId: "marketing-companion" };
    expect(result.properties).toMatchObject([{ ...property, url: origin }]);
    const metric = { ...property, metric: EBOOK_DOWNLOADS };
    expect(result.metrics).toEqual([
      { ...metric, day: "2026-11-19", value: 5 },
      { ...metric, day: to, value: 0 },
    ]);
    expect(result.breakdowns).toEqual([
      { ...metric, day: "2026-11-19", dimension: "book", key: "one", label: "Book one", value: 3 },
      { ...metric, day: "2026-11-19", dimension: "book", key: "two", label: "Book two", value: 2 },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("rejects redirects to other hosts", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, {
      status: 302, headers: { location: "https://other.example/collect" },
    }));
    await expect(landingDownloadsCollector.collect({ ...range, env, fetch })).rejects.toThrow("HTTP 302");
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${origin}${path}?from=${from}&to=${to}`, expect.objectContaining({ redirect: "error" }));
  });

  it("covers a 400-day backfill in disjoint windows of at most 31 inclusive days", async () => {
    const start = addDays(to, -399);
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input) => {
      const { searchParams } = new URL(String(input));
      const from = searchParams.get("from")!;
      const to = searchParams.get("to")!;
      expect(daysBetween(from, to) + 1).toBeLessThanOrEqual(31);
      return history(eachDay(from, to).map((date) => ({ date, books: [] })));
    });
    const result = await landingDownloadsCollector.collect({ ...range, from: start, env, fetch });
    expect(landingDownloadsCollector.maxHistoryDays).toBe(400);
    expect(fetch).toHaveBeenCalledTimes(13);
    expect(result.metrics.map(({ day }) => day)).toEqual(eachDay(start, to));
    expect(result.warnings).toEqual([]);
  });

  it("warns on a malformed day and keeps a neighboring complete day", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(history([
      { date: from, books: { id: "invalid" } },
      { date: to, books: [{ id: "valid", title: "Valid book", count: 4 }] },
    ]));
    const result = await landingDownloadsCollector.collect({ ...range, env, fetch });
    expect(result.warnings).toEqual([expect.stringContaining(from)]);
    expect(result.metrics).toMatchObject([{ day: to, value: 4 }]);
    expect(result.breakdowns).toMatchObject([{ day: to, key: "valid", value: 4 }]);
  });

  it("keeps later windows after a failed request and removes echoed credentials from warnings", async () => {
    const start = addDays(to, -31);
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(`Invalid credential ${token}`, { status: 502 }))
      .mockResolvedValueOnce(history([{ date: to, books: [] }]));
    const result = await landingDownloadsCollector.collect({ ...range, from: start, env, fetch });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.metrics).toMatchObject([{ day: to, value: 0 }]);
    expect(result.warnings).toEqual([expect.stringContaining("HTTP 502")]);
    expect(result.warnings[0]).not.toContain(token);
  });

  it("uses the shared loopback exception for development and rejects remote HTTP before fetching", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(history([]));
    const input = { ...range, fetch };
    await expect(landingDownloadsCollector.collect({ ...input, env: { ...env, LANDING_DOWNLOADS_URL: "http://example.org" } }))
      .rejects.toThrow("use https");
    expect(fetch).not.toHaveBeenCalled();

    const local = "http://127.0.0.1:3001";
    const result = await landingDownloadsCollector.collect({ ...input, env: { ...env, LANDING_DOWNLOADS_URL: local } });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${local}${path}?from=${from}&to=${to}`, expect.anything());
    expect(result.properties).toMatchObject([{ externalId: "marketing-companion", url: local }]);
    expect(result.metrics).toEqual([]);
  });
});
