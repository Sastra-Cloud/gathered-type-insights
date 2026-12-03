import { describe, expect, it, vi } from "vitest";
import { channelPeriod, combineViews, coverageNote, loadChannelHistory, type ChannelHistory, type ChannelSeries } from "@/data/channel-history";
import { notableChanges } from "@/data/overview";
import { resolveRange } from "@/data/range";
import { eachDay, type Day } from "@/lib/dates";

vi.mock("server-only", () => ({}));

const range = resolveRange({ range: "28d" }, { now: new Date("2026-11-24T12:00:00Z") });

/** The same value on every day from `from` to `to`. */
const days = (from: Day, to: Day, value: number) => new Map(eachDay(from, to).map((day) => [day, value]));

function series(basis: ChannelSeries["basis"], daily: Map<Day, number>, note: string | null = null): ChannelSeries {
  const sorted = [...daily.keys()].sort();
  return { basis, note, daily, first: sorted[0], last: sorted.at(-1) };
}

const history = (key: ChannelHistory["key"], options: ChannelSeries[]): ChannelHistory => ({ key, connected: true, options });

describe("a channel's figure for a period", () => {
  it("compares a complete period with the one before", () => {
    const period = channelPeriod(history("web", [series("daily", days("2026-09-01", "2026-11-23", 1))]), range);
    expect(period).toMatchObject({ value: 28, previous: 28, coverage: "ok", since: null, through: null });
    expect(coverageNote(period)).toBeNull();
  });

  it("keeps the preferred way even when it covers fewer days, and doesn't compare a period it only partly covers", () => {
    // The app's counters began on Oct 28; its opt-in events stopped and only write zeros.
    const period = channelPeriod(history("app", [
      series("counter", days("2026-10-28", "2026-11-22", 2)),
      series("daily", days("2026-09-01", "2026-11-23", 0), "from opted-in app analytics"),
    ]), range);
    expect(period).toMatchObject({ value: 52, previous: null, coverage: "ok", since: "Oct 28" });
    expect(coverageNote(period)).toBe("Since Oct 28");
  });

  it("falls back when the preferred way has nothing in the period", () => {
    const period = channelPeriod(history("youtube", [
      series("daily", days("2026-08-01", "2026-08-31", 5)),
      series("counter", days("2026-09-01", "2026-11-23", 3), "from the public view count"),
    ]), range);
    expect(period).toMatchObject({ value: 84, previous: 84, coverage: "ok", note: "from the public view count" });
    expect(coverageNote(period)).toBe("From the public view count");
  });

  it("says when nothing came in, and when collection stopped early, without a change either way", () => {
    const none = channelPeriod(history("app", [series("daily", days("2026-09-01", "2026-10-20", 4))]), range);
    expect(none).toMatchObject({ value: 0, previous: null, coverage: "none", through: "Oct 20, 2026" });
    expect(coverageNote(none)).toBe("No data since Oct 20, 2026");

    const partial = channelPeriod(history("facebook", [series("daily", days("2026-09-01", "2026-11-10", 1))]), range);
    expect(partial).toMatchObject({ value: 15, previous: null, coverage: "partial", through: "Nov 10" });
    expect(coverageNote(partial)).toBe("Through Nov 10");

    // Search Console publishes about three days late, so that gap isn't flagged.
    const search = channelPeriod(history("search", [series("daily", days("2026-09-01", "2026-11-20", 1))]), range);
    expect(search.coverage).toBe("ok");
  });

  it("marks a source that isn't connected", () => {
    const period = channelPeriod({ key: "shop", connected: false, options: [] }, range);
    expect(period.coverage).toBe("off");
    expect(coverageNote(period)).toBe("Not connected");
  });
});

describe("views across channels", () => {
  const base = { series: [], previousSeries: null, since: null, through: null, note: null, daily: new Map() };
  it("compares only when every channel in it was collected through both periods", () => {
    expect(combineViews([
      { ...base, value: 10, previous: 8, coverage: "ok" },
      { ...base, value: 5, previous: 5, coverage: "ok" },
      { ...base, value: 0, previous: null, coverage: "off" },
    ])).toEqual({ value: 15, previous: 13 });
    expect(combineViews([
      { ...base, value: 10, previous: 8, coverage: "ok" },
      { ...base, value: 2, previous: null, coverage: "partial" },
    ])).toEqual({ value: 12, previous: null });
    expect(combineViews([
      { ...base, value: 10, previous: 8, coverage: "ok" },
      { ...base, value: 0, previous: null, coverage: "none" },
    ])).toEqual({ value: 10, previous: null });
  });
});

const { readings } = vi.hoisted(() => ({ readings: new Map<string, Map<string, number>>() }));
vi.mock("@/data/queries", async (original) => ({
  ...(await original<typeof import("@/data/queries")>()),
  dailySeries: async (_ids: string[], metrics: string[]) => new Map(metrics.filter((metric) => readings.has(metric)).map((metric) => [metric, readings.get(metric)!])),
  firstDays: async () => ({}),
}));

describe("loading a channel's history", () => {
  const catalog = { all: [], demo: false, ids: (source: string) => (source === "reader_app" ? ["a1"] : []), of: () => [] };

  it("counts the app from its book counters less press.example.org's share, from when that share was counted", async () => {
    readings.clear();
    readings.set("lifetime_views", new Map([["2026-11-01", 100], ["2026-11-02", 200], ["2026-11-03", 300], ["2026-11-04", 400], ["2026-11-05", 500], ["2026-11-06", 600]]));
    // press.example.org's own counter began on Nov 4; before that its views were inside the total.
    readings.set("lifetime_web_views", new Map([["2026-11-04", 0], ["2026-11-05", 10], ["2026-11-06", 20]]));
    const loaded = await loadChannelHistory(catalog, "app", "2026-11-01", "2026-11-23");
    expect(loaded.options.map((option) => option.basis)).toEqual(["counter", "daily"]);
    expect([...loaded.options[0].daily]).toEqual([["2026-11-04", 90], ["2026-11-05", 90]]);
  });

  it("knows a source that isn't connected", async () => {
    expect(await loadChannelHistory(catalog, "youtube", "2026-11-01", "2026-11-23")).toEqual({ key: "youtube", connected: false, options: [] });
  });
});

describe("what changed", () => {
  it("lists the biggest moves in words, skipping small ones and small bases", () => {
    expect(notableChanges([
      { label: "Website visitors", value: 120, previous: 100 },
      { label: "Audiobook plays", value: 50, previous: 100 },
      { label: "Search clicks", value: 101, previous: 100 },
      { label: "Books sold", value: 30, previous: 10 },
      { label: "Shop sales", value: 90, previous: null },
      { label: "Facebook followers", value: 1300, previous: 1200, total: true },
    ])).toEqual([
      { text: "Audiobook plays down 50%", direction: "down" },
      { text: "Website visitors up 20%", direction: "up" },
      { text: "Facebook followers up 100", direction: "up" },
    ]);
  });
});
