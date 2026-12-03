import { describe, expect, it } from "vitest";
import { firstUncoveredDay, planRange } from "@/collect/run";
import { msUntilHour } from "@/collect/schedule";
import { brandFor } from "@/config/brands";
import { chunkRange, eachDay, monthStart, weekStart } from "@/lib/dates";

const now = new Date("2026-11-20T10:00:00Z");
const state = { lookbackDays: 10, backfillDays: 400, now };
const none = { ...state, covered: [] };
/** A history with no gaps: one backfill run covering the whole window up to yesterday. */
const full = { ...state, covered: [{ from: "2025-01-01", to: "2026-11-19" }] };

describe("planRange", () => {
  it("backfills on a first run and re-reads recent days afterwards", () => {
    expect(planRange({ maxHistoryDays: 800 }, {}, none)).toEqual({ from: "2025-10-16", to: "2026-11-19" });
    expect(planRange({ maxHistoryDays: 800 }, {}, full)).toEqual({ from: "2026-11-10", to: "2026-11-19" });
  });

  it("never asks a source for more history than it keeps", () => {
    expect(planRange({ maxHistoryDays: 30 }, {}, none)).toEqual({ from: "2026-10-21", to: "2026-11-19" });
  });

  it("honours an explicit range or day count", () => {
    expect(planRange({ maxHistoryDays: 800 }, { from: "2026-01-01", to: "2026-01-31" }, full)).toEqual({
      from: "2026-01-01",
      to: "2026-01-31",
    });
    expect(planRange({ maxHistoryDays: 800 }, { days: 3 }, full)).toEqual({ from: "2026-11-17", to: "2026-11-19" });
  });
});

describe("planRange with missing days", () => {
  it("reaches back to the oldest day no successful run covered", () => {
    // Runs failed from Nov 1 to Nov 5, before the 10-day lookback window.
    const covered = [
      { from: "2025-10-16", to: "2026-10-31" },
      { from: "2026-11-06", to: "2026-11-19" },
    ];
    expect(planRange({ maxHistoryDays: 800 }, {}, { ...state, covered })).toEqual({ from: "2026-11-01", to: "2026-11-19" });
  });

  it("fills a source whose first backfill was shorter than the window", () => {
    // The app backend keeps 89 days, but its first run only read the last 10.
    const covered = [{ from: "2026-11-10", to: "2026-11-19" }];
    expect(planRange({ maxHistoryDays: 89 }, {}, { ...state, covered })).toEqual({ from: "2026-08-23", to: "2026-11-19" });
  });

  it("ignores gaps older than the source keeps or the backfill window", () => {
    const covered = [{ from: "2026-09-01", to: "2026-11-19" }];
    expect(planRange({ maxHistoryDays: 60 }, {}, { ...state, covered })).toEqual({ from: "2026-11-10", to: "2026-11-19" });
    expect(planRange({ maxHistoryDays: 800 }, {}, { ...state, backfillDays: 30, covered })).toEqual({ from: "2026-11-10", to: "2026-11-19" });
  });

  it("does not let gap filling override an explicit range or day count", () => {
    expect(planRange({ maxHistoryDays: 800 }, { days: 3 }, { ...state, covered: [{ from: "2026-11-18", to: "2026-11-19" }] })).toEqual({
      from: "2026-11-17",
      to: "2026-11-19",
    });
  });

  it("finds the first uncovered day across overlapping and unsorted runs", () => {
    const covered = [
      { from: "2026-11-05", to: "2026-11-09" },
      { from: "2026-11-01", to: "2026-11-03" },
      { from: "2026-11-03", to: "2026-11-04" },
    ];
    expect(firstUncoveredDay("2026-11-01", "2026-11-12", covered)).toBe("2026-11-10");
    expect(firstUncoveredDay("2026-11-01", "2026-11-09", covered)).toBeNull();
    expect(firstUncoveredDay("2026-10-30", "2026-11-09", covered)).toBe("2026-10-30");
    expect(firstUncoveredDay("2026-11-01", "2026-11-09", [])).toBe("2026-11-01");
  });
});

describe("dates", () => {
  it("chunks an inclusive range without gaps or overlap", () => {
    const chunks = chunkRange("2026-01-01", "2026-03-10", 30);
    expect(chunks).toEqual([
      { from: "2026-01-01", to: "2026-01-30" },
      { from: "2026-01-31", to: "2026-03-01" },
      { from: "2026-03-02", to: "2026-03-10" },
    ]);
    expect(chunks.flatMap((chunk) => eachDay(chunk.from, chunk.to))).toEqual(eachDay("2026-01-01", "2026-03-10"));
  });

  it("finds week and month starts", () => {
    expect(weekStart("2026-11-20")).toBe("2026-11-16");
    expect(weekStart("2026-11-16")).toBe("2026-11-16");
    expect(weekStart("2026-11-22")).toBe("2026-11-16");
    expect(monthStart("2026-11-20")).toBe("2026-11-01");
  });
});

describe("msUntilHour", () => {
  it("waits for the next occurrence of the hour", () => {
    expect(msUntilHour(12, now)).toBe(2 * 3_600_000);
    expect(msUntilHour(3, now)).toBe(17 * 3_600_000);
    expect(msUntilHour(10, now)).toBe(24 * 3_600_000);
  });
});

describe("brandFor", () => {
  it("groups properties from different sources under one brand", () => {
    const env = { INSIGHTS_BRANDS: JSON.stringify([{ id: "press", name: "Press", match: ["press.example.org", "press media"] }]) };
    expect(brandFor("Web", "https://press.example.org", env)).toBe("press");
    expect(brandFor("Press Media channel", null, env)).toBe("press");
    expect(brandFor("Other", "https://other.example.org", env)).toBeNull();
    expect(brandFor("Press Media", null, {})).toBeNull();
  });
});
