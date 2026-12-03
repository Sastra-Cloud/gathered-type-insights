import { describe, expect, it } from "vitest";
import { allTimeTotal, counterGrowth, rankCounters, undatedNote, withoutBookShare, withoutShare } from "@/data/counters";

const range = { from: "2026-11-10", to: "2026-11-12", granularity: "day" as const, previous: { from: "2026-11-07", to: "2026-11-09" } };

describe("counterGrowth", () => {
  it("credits each rise to the day before the reading", () => {
    const readings = new Map([
      ["2026-11-07", 100],
      ["2026-11-10", 130],
      ["2026-11-11", 140],
      ["2026-11-12", 145],
      ["2026-11-13", 160],
    ]);
    expect(counterGrowth(readings, range)).toEqual({ gained: 30, since: undefined, latest: 160, previousGained: 30, series: [10, 5, 15], undated: undefined, undatedBefore: undefined });
  });

  it("measures from the first reading when the readings start inside the range", () => {
    const readings = new Map([
      ["2026-11-11", 50],
      ["2026-11-13", 70],
    ]);
    expect(counterGrowth(readings, range)).toMatchObject({ gained: 20, since: "2026-11-11", latest: 70, previousGained: undefined, series: [0, 0, 20] });
    // Nov 12 has no later reading yet, so the line ends on Nov 11.
    expect(counterGrowth(new Map([["2026-11-09", 10], ["2026-11-12", 25]]), range).series).toEqual([0, 15]);
  });

  it("treats a drop as no activity and needs two readings to measure anything", () => {
    expect(counterGrowth(new Map([["2026-11-09", 90], ["2026-11-11", 80], ["2026-11-12", 85]]), range)).toMatchObject({ gained: 5, series: [0, 5] });
    expect(counterGrowth(new Map([["2026-11-12", 85]]), range)).toMatchObject({ gained: undefined, latest: 85 });
    expect(counterGrowth(undefined, range)).toEqual({ gained: undefined, since: undefined, latest: undefined, previousGained: undefined, series: [0, 0, 0], undated: undefined, undatedBefore: undefined });
  });

  it("keeps what the counter held before its first reading apart, for All time", () => {
    const all = { from: "2021-02-16", to: "2026-11-23", granularity: "month" as const, previous: null };
    const readings = new Map([["2026-11-21", 5000], ["2026-11-22", 5010], ["2026-11-24", 5030]]);
    const growth = counterGrowth(readings, all);
    expect(growth).toMatchObject({ gained: 30, undated: 5000, undatedBefore: "2026-11-21", latest: 5030 });
    expect(allTimeTotal(growth)).toBe(5030);
    expect(undatedNote(growth)).toBe("incl. 5,000 from before Nov 21, with no date");
    // A range that starts after the first reading has nothing undated.
    expect(counterGrowth(readings, { ...all, from: "2026-11-22" })).toMatchObject({ undated: undefined, gained: 20 });
    // One reading is all undated; none means no figure at all.
    const single = counterGrowth(new Map([["2026-11-21", 5000]]), all);
    expect(allTimeTotal(single)).toBe(5000);
    expect(allTimeTotal(counterGrowth(undefined, all))).toBeUndefined();
    expect(undatedNote(counterGrowth(undefined, all))).toBe("no reading yet");
  });
});

describe("rankCounters", () => {
  const book = (label: string, readings: Array<[string, number]>) => ({ label, readings: new Map(readings) });

  it("ranks books by how much their total rose in the range", () => {
    const byKey = new Map([
      ["a", book("A", [["2026-11-09", 1000], ["2026-11-13", 1010]])],
      ["b", book("B", [["2026-11-09", 50], ["2026-11-13", 80]])],
      ["c", book("C", [["2026-11-09", 70], ["2026-11-13", 70]])],
    ]);
    expect(rankCounters(byKey, range)).toEqual({
      basis: "period",
      items: [{ key: "b", label: "B", value: 30 }, { key: "a", label: "A", value: 10 }],
    });
  });

  it("falls back to the latest totals until there are two readings", () => {
    const byKey = new Map([["a", book("A", [["2026-11-13", 1000]])], ["b", book("B", [["2026-11-13", 2000]])]]);
    expect(rankCounters(byKey, range)).toEqual({ basis: "all-time", items: [{ key: "b", label: "B", value: 2000 }, { key: "a", label: "A", value: 1000 }] });
    expect(rankCounters(undefined, range)).toEqual({ basis: "all-time", items: [] });
  });

  it("ranks All time by each book's whole total, not its rise since readings began", () => {
    const byKey = new Map([
      ["old", book("Old favourite", [["2026-11-21", 900], ["2026-11-24", 905]])],
      ["new", book("New book", [["2026-11-21", 10], ["2026-11-24", 60]])],
    ]);
    const all = { id: "all", from: "2021-02-16", to: "2026-11-23", granularity: "month" as const, previous: null };
    expect(rankCounters(byKey, all)).toEqual({ basis: "all-time", items: [{ key: "old", label: "Old favourite", value: 905 }, { key: "new", label: "New book", value: 60 }] });
    expect(rankCounters(byKey, { ...all, id: "12m" }).items[0]).toEqual({ key: "new", label: "New book", value: 50 });
  });
});

describe("the app's share of a shared counter", () => {
  it("subtracts the website's readings, counting a missing reading as zero", () => {
    const total = new Map([["2026-11-20", 100], ["2026-11-21", 110], ["2026-11-22", 125]]);
    const web = new Map([["2026-11-21", 0], ["2026-11-22", 9]]);
    expect([...withoutShare(total, web)]).toEqual([["2026-11-20", 100], ["2026-11-21", 110], ["2026-11-22", 116]]);
    expect([...withoutShare(total, undefined)]).toEqual([...total]);
  });

  it("works book by book and keeps each label", () => {
    const books = withoutBookShare(
      new Map([["b1", { label: "Book", readings: new Map([["2026-11-22", 30]]) }]]),
      new Map([["b1", { label: "Book", readings: new Map([["2026-11-22", 40]]) }]]),
    );
    expect(books.get("b1")).toEqual({ label: "Book", readings: new Map([["2026-11-22", 0]]) });
  });
});
