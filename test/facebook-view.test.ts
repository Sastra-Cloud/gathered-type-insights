import { describe, expect, it } from "vitest";
import { roundedBars } from "@/components/charts/trend-card";
import { engagementRate, pageRows, pageScope, reachMeasure, type PageRowInput } from "@/data/facebook-view";

const pages = [
  { id: "facebook:1", name: "Reading Notes", url: "https://www.facebook.com/1" },
  { id: "facebook:2", name: "Gathered Type", url: null },
];

function input(overrides: Partial<PageRowInput> = {}): PageRowInput {
  return {
    pages,
    totals: new Map<string, Record<string, number>>([
      ["facebook:1", { views: 800, engagements: 40, new_follows: 12 }],
      ["facebook:2", { views: 1200, engagements: 30 }],
    ]),
    previousTotals: new Map([["facebook:1", { views: 1000 }], ["facebook:2", { views: 600 }]]),
    firstDays: new Map([["facebook:1", { views: "2026-01-01" }], ["facebook:2", { views: "2026-11-10" }]]),
    followersNow: new Map([["facebook:1", { followers_total: 5000 }], ["facebook:2", { followers_total: 900 }]]),
    followersBefore: new Map([["facebook:1", { followers_total: 4900 }]]),
    posts: new Map([["facebook:1", 9]]),
    previousPosts: new Map([["facebook:1", 7], ["facebook:2", 3]]),
    trends: new Map([["facebook:1", [1, 2]]]),
    previousFrom: "2026-10-01",
    ...overrides,
  };
}

describe("Facebook Pages table", () => {
  it("puts the most viewed Page first", () => {
    expect(pageRows(input()).map((row) => row.name)).toEqual(["Gathered Type", "Reading Notes"]);
  });

  it("compares a Page only when its data covers the whole previous period", () => {
    const [press, reader] = pageRows(input());
    expect(reader).toMatchObject({ viewsPrevious: 1000, postsPrevious: 7 });
    // Gathered Type's views start after the previous period begins, so its earlier figures would understate it.
    expect(press.viewsPrevious).toBeUndefined();
    expect(press.postsPrevious).toBeUndefined();
    expect(pageRows(input({ previousFrom: null })).every((row) => row.viewsPrevious === undefined)).toBe(true);
  });

  it("counts a missing earlier total as zero once the Page was being collected", () => {
    const rows = pageRows(input({ previousTotals: new Map() }));
    expect(rows.find((row) => row.id === "facebook:1")?.viewsPrevious).toBe(0);
  });

  it("gives the follower change only between two readings", () => {
    const [press, reader] = pageRows(input());
    expect(reader).toMatchObject({ followers: 5000, followersChange: 100, newFollows: 12 });
    expect(press).toMatchObject({ followers: 900, followersChange: undefined, newFollows: 0 });
  });

  it("works out engagement rate from views, and leaves it out without views", () => {
    const [press, reader] = pageRows(input());
    expect(reader.rate).toBeCloseTo(0.05);
    expect(press.rate).toBeCloseTo(0.025);
    expect(engagementRate(10, 0)).toBeUndefined();
    expect(engagementRate(undefined, 100)).toBeUndefined();
  });

  it("fills a Page with no rows with zeros and an empty trend", () => {
    const rows = pageRows(input({ totals: new Map(), posts: new Map(), trends: new Map() }));
    expect(rows.map((row) => [row.views, row.engagements, row.posts, row.trend])).toEqual([[0, 0, 0, []], [0, 0, 0, []]]);
  });
});

describe("Facebook Page filter", () => {
  it("narrows to one Page, and ignores an id that isn't a Facebook Page", () => {
    expect(pageScope(pages, "facebook:2")).toMatchObject({ site: "facebook:2", ids: ["facebook:2"] });
    expect(pageScope(pages, "ga4:1")).toMatchObject({ site: "all", ids: ["facebook:1", "facebook:2"], selected: undefined });
    expect(pageScope(pages, undefined).options.map((option) => option.label)).toEqual(["All Pages", "Reading Notes", "Gathered Type"]);
  });
});

describe("Facebook reach", () => {
  it("uses Meta's rolling count that fits the range, and none past a month", () => {
    expect(reachMeasure(7)).toBe("reach_7d");
    expect(reachMeasure(28)).toBe("reach_28d");
    expect(reachMeasure(31)).toBe("reach_28d");
    expect(reachMeasure(91)).toBeNull();
  });
});

describe("Stacked bars", () => {
  const series = [
    { key: "follows", label: "New follows", color: "a" },
    { key: "unfollows", label: "Unfollows", color: "b" },
  ];

  it("rounds the top of the outermost series above zero and the end of the one below it", () => {
    const data = [{ label: "Nov 1", follows: 10, unfollows: -2 }, { label: "Nov 2", follows: 8, unfollows: 0 }];
    expect(roundedBars(series, data)).toEqual([[4, 4, 0, 0], [4, 4, 0, 0]]);
  });

  it("rounds only the last series when every value is above zero", () => {
    const data = [{ label: "Nov 1", follows: 10, unfollows: 2 }];
    expect(roundedBars(series, data)).toEqual([0, [4, 4, 0, 0]]);
  });
});
