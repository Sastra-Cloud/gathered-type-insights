import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyStory, backgroundOf, capacity, DEFAULT_CUSTOM, DEFAULT_PREFS, figure, finePrint, fit, modeOf, prefsToSave, restorePrefs, storyAvailable, type Design } from "@/components/infographic/model";
import type { Fact, FactId, InfographicData } from "@/data/infographic-types";
import { resolveRange } from "@/data/range";

vi.mock("server-only", () => ({}));
vi.mock("next/font/google", () => {
  const font = () => ({ variable: "test-font", className: "test-font" });
  return { Fraunces: font, Bricolage_Grotesque: font, Instrument_Serif: font, Caveat: font, Unbounded: font };
});

function fact(id: FactId, value: number, previous: number | null = null, extra: Partial<Fact> = {}): Fact {
  return { id, group: "reach", label: id, value, format: "number", previous, channel: null, footnote: "", ...extra };
}

function data(facts: Fact[], extra: Partial<InfographicData> = {}): InfographicData {
  return {
    range: { id: "28d", label: "28 days", periodText: "Oct 27 – Nov 23, 2026", previousText: "the previous 28 days", granularity: "day", title: "The last 28 days", asOf: "Nov 23, 2026" },
    facts,
    views: { labels: ["Nov 22", "Nov 23"], days: [1, 1], channels: [{ id: "web", label: "Websites", value: 10, series: [4, 6] }] },
    countries: [],
    demo: false,
    ...extra,
  };
}

describe("room on each size", () => {
  const shape = (format: Design["format"], extra: Partial<Pick<Design, "look" | "hero" | "custom">> = {}) => ({ format, look: "paper" as const, hero: "views" as const, custom: DEFAULT_CUSTOM, ...extra });

  it("leaves fewer panels as figures take rows", () => {
    expect(capacity(shape("portrait")).room(0)).toBe(3);
    expect(capacity(shape("portrait")).room(4)).toBe(1);
    expect(capacity(shape("portrait")).room(6)).toBe(0);
    expect(capacity(shape("square")).room(4)).toBe(0);
    expect(capacity(shape("story")).room(6)).toBe(1);
    expect(capacity(shape("wide")).room(3)).toBe(2);
    expect(capacity(shape("portrait")).maxFacts).toBe(6);
    expect(capacity(shape("story")).maxFacts).toBe(8);
  });

  it("gives the main figure's room to the figures when there is none, and fits three across", () => {
    expect(capacity(shape("portrait", { hero: null })).maxFacts).toBe(10);
    expect(capacity(shape("portrait", { hero: null })).room(4)).toBe(3);
    expect(capacity(shape("portrait", { look: "custom", custom: { ...DEFAULT_CUSTOM, columns: "3" } })).maxFacts).toBe(9);
    expect(capacity(shape("story", { look: "custom", hero: null, custom: { ...DEFAULT_CUSTOM, columns: "3" } })).maxFacts).toBe(12);
    // Only the Custom look has a three-across layout.
    expect(capacity(shape("portrait", { custom: { ...DEFAULT_CUSTOM, columns: "3" } })).maxFacts).toBe(6);
    const wide = capacity(shape("wide", { hero: null }));
    expect([wide.maxFacts, wide.room(8)]).toEqual([8, 2]);
  });

  it("keeps the first figures and panels chosen, and draws panels in their fixed order", () => {
    const fitted = fit({ ...shape("portrait"), facts: ["web_pageviews", "youtube_views"], blocks: ["countries", "trend", "split"] });
    expect(fitted.facts).toEqual(["web_pageviews", "youtube_views"]);
    // Two panels fit beside one row of figures: the two chosen first, drawn in the fixed order.
    expect(fitted.blocks).toEqual(["trend", "countries"]);
    expect(fit({ ...shape("square"), facts: ["web_sessions", "web_pageviews", "youtube_views", "facebook_views", "app_book_views"], blocks: ["trend"] })).toEqual({
      facts: ["web_sessions", "web_pageviews", "youtube_views", "facebook_views"],
      blocks: [],
    });
  });
});

describe("modes", () => {
  it("draws each look in its own mode unless one is chosen", () => {
    expect(modeOf({ look: "paper", mode: "auto" })).toBe("light");
    expect(modeOf({ look: "night", mode: "auto" })).toBe("dark");
    expect(modeOf({ look: "night", mode: "light" })).toBe("light");
    expect(backgroundOf({ look: "custom", mode: "dark", custom: { ...DEFAULT_CUSTOM, tone: "warm" } })).toBe("#1b1713");
    expect(backgroundOf({ look: "night", mode: "auto", custom: DEFAULT_CUSTOM })).toBe("#07080d");
  });
});

describe("stories", () => {
  it("only uses figures the period has, and fills a thin story from the same kind", () => {
    const period = data([fact("views", 100), fact("youtube_views", 40), fact("countries", 7), fact("downloads", 5, null, { group: "books" })]);
    const story = applyStory("reach", period);
    expect(story.hero).toBe("views");
    expect(story.facts).toEqual(["youtube_views", "countries", "downloads"]);
    expect(story.blocks).toEqual(["trend", "split"]);
  });

  it("builds Growth from figures that rose, largest rise first, and never from ones without a comparison", () => {
    const period = data([fact("views", 120, 100), fact("youtube_views", 300, 100), fact("facebook_views", 50, 100), fact("countries", 9)]);
    expect(storyAvailable("growth", period)).toBe(true);
    const story = applyStory("growth", period);
    expect(story.hero).toBe("youtube_views");
    expect(story.facts).toEqual(["views"]);
    expect(story.changes).toBe(true);
    expect(storyAvailable("growth", data([fact("views", 120), fact("countries", 9)]))).toBe(false);
  });

  it("starts empty when asked", () => {
    expect(applyStory("blank", data([fact("views", 100)]))).toEqual({ hero: null, facts: [], blocks: [], changes: false });
  });

  it("leaves out panels the period can't draw", () => {
    const single = data([fact("views", 10)], { views: { labels: ["Nov 23"], days: [1], channels: [{ id: "web", label: "Websites", value: 10, series: [10] }] } });
    expect(applyStory("reach", single).blocks).toEqual(["split"]);
    expect(applyStory("community", data([fact("facebook_followers", 10)])).blocks).toEqual([]);
  });
});

describe("numbers and fine print", () => {
  it("rounds from ten thousand up unless every digit is asked for", () => {
    expect(figure(fact("views", 9_999), false)).toBe("9,999");
    expect(figure(fact("views", 12_874), false)).toBe("12.9K");
    expect(figure(fact("views", 12_874), true)).toBe("12,874");
    expect(figure(fact("top_country", 0.714, null, { format: "percent" }), false)).toBe("71%");
  });

  it("says how figures are counted, when running totals were read and what changes compare with", () => {
    const views = fact("views", 100, 90, { footnote: "Views add up website page views." });
    const followers = fact("facebook_followers", 5, null, { totalOf: "Facebook followers" });
    const subscribers = fact("youtube_subscribers", 5, null, { totalOf: "YouTube subscribers" });
    const period = data([views, followers, subscribers]);

    expect(finePrint([followers], period, { changes: false, blocks: [] })).toEqual(["Facebook followers is the total on Nov 23, 2026."]);
    expect(finePrint([followers, subscribers], period, { changes: true, blocks: ["trend"] })).toEqual([
      "Views add up website page views.",
      "Facebook followers and YouTube subscribers are totals on Nov 23, 2026.",
    ]);
    expect(finePrint([views], period, { changes: true, blocks: [] })).toEqual(["Views add up website page views.", "Changes compare with the previous 28 days."]);
    const allTime = data([views], { range: { ...period.range, previousText: "" } });
    expect(finePrint([views], allTime, { changes: true, blocks: [] })).toEqual(["Views add up website page views."]);
    // A figure never loses its period: hiding the dates moves them into the fine print.
    expect(finePrint([views], period, { changes: false, blocks: [], period: false })).toEqual(["Figures cover Oct 27 – Nov 23, 2026.", "Views add up website page views."]);
  });
});

describe("saved choices", () => {
  it("keeps only looks, sizes and words this page offers", () => {
    expect(restorePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(restorePrefs("paper")).toEqual(DEFAULT_PREFS);
    expect(restorePrefs({ look: "night", format: "story", exact: true, org: "Gathered Type Ministries" })).toEqual({ ...DEFAULT_PREFS, look: "night", format: "story", exact: true, org: "Gathered Type Ministries" });
    const odd = restorePrefs({ look: "neon", format: "banner", exact: "yes", message: "x".repeat(500), website: 42 });
    expect(odd).toMatchObject({ look: DEFAULT_PREFS.look, format: DEFAULT_PREFS.format, exact: false, website: DEFAULT_PREFS.website });
    expect(odd.message).toHaveLength(90);
    const built = restorePrefs({ look: "custom", mode: "dark", show: { period: false, org: "no" }, custom: { type: "serif", columns: "3", tone: "lilac" } });
    expect(built).toMatchObject({ look: "custom", mode: "dark", show: { ...DEFAULT_PREFS.show, period: false }, custom: { ...DEFAULT_CUSTOM, type: "serif", columns: "3" } });
    expect(restorePrefs({ mode: "dusk" }).mode).toBe("auto");
  });

  it("thanks supporters for partnering, and moves a browser that kept the old default to the new one", () => {
    expect(DEFAULT_PREFS.message).toBe("Thank you for praying and partnering with us!");
    expect(restorePrefs({ look: "riso", message: "Thank you for praying and giving." })).toMatchObject({ look: "riso", message: DEFAULT_PREFS.message });
    expect(restorePrefs({ message: "Merry Christmas from Gathered Type" }).message).toBe("Merry Christmas from Gathered Type");
  });

  it("keeps only what differs from the defaults, so a new default reaches everyone who didn't change it", () => {
    expect(prefsToSave(DEFAULT_PREFS)).toEqual({});
    expect(prefsToSave({ ...DEFAULT_PREFS, look: "night", show: { ...DEFAULT_PREFS.show, period: false } })).toEqual({
      look: "night",
      show: { ...DEFAULT_PREFS.show, period: false },
    });
    expect(restorePrefs(prefsToSave({ ...DEFAULT_PREFS, website: "reader.example.org" }))).toEqual({ ...DEFAULT_PREFS, website: "reader.example.org" });
  });
});

describe("views by channel", () => {
  it("rounds shares to whole percents that add up to 100", async () => {
    const { shares } = await import("@/components/infographic/parts");
    const parts = shares({
      labels: [],
      days: [],
      channels: [
        { id: "web", label: "Websites", value: 1, series: [] },
        { id: "youtube", label: "YouTube", value: 1, series: [] },
        { id: "facebook", label: "Facebook", value: 1, series: [] },
        { id: "app", label: "Gathered Type app", value: 0, series: [] },
      ],
    });
    expect(parts.map((part) => part.id)).toEqual(["web", "youtube", "facebook"]);
    expect(parts.reduce((sum, part) => sum + part.percent, 0)).toBe(100);
  });
});

/* ---------- The loader ---------- */

const { state } = vi.hoisted(() => ({ state: { youtubePrevious: true, facebookPages: ["f1"], facebookWatch: true, breakdownsFrom: "2025-01-01" } }));
const ids: Record<string, string[]> = { ga4: ["g1"], search_console: [], youtube: ["y1"], facebook: ["f1"], reader_app: ["a1"], book_shop: [] };

vi.mock("@/data/load", async (original) => ({
  ...(await original<typeof import("@/data/load")>()),
  loadCatalog: async () => ({ all: [], demo: false, ids: (source: string) => (source === "facebook" ? state.facebookPages : ids[source] ?? []), of: () => [] }),
  loadMetrics: async (scope: string[], metrics: string[]) => {
    const values: Record<string, Record<string, [number, number | undefined]>> = {
      g1: { pageviews: [1000, 800], sessions: [400, 300], users: [3640, undefined] },
      y1: { views: [500, state.youtubePrevious ? 400 : undefined], watch_minutes: [600, 300], likes: [10, 5], comments: [2, undefined], shares: [1, 1], engaged_views: [180, 150] },
      f1: { views: [2000, 1500], engagements: [90, 60], reach: [36_500, 30_000], video_views: [400, 300], video_view_ms: state.facebookWatch ? [3_600_000, 2_400_000] : [0, undefined], video_views_30s: [120, 100] },
      a1: { book_views: [300, 200], listening_seconds: [7200, 3600], active_installs: [728, 364] },
    };
    const own = values[scope[0]] ?? {};
    const current: Record<string, number> = {};
    const previous: Record<string, number> = {};
    for (const metric of metrics) {
      const [now, before] = own[metric] ?? [0, undefined];
      current[metric] = now;
      if (before !== undefined) previous[metric] = before;
    }
    return { current, previous, series: Object.fromEntries(metrics.map((metric) => [metric, [current[metric]]])), labels: ["x"], days: [28] };
  },
  // Each breakdown answers differently for the period (from Oct 27) and the one before it.
  top: async (scope: string[], dimension: string, _metric: string, from: string) => {
    const now = from === "2026-10-27";
    const rows = (pairs: Array<[string, number]>) => pairs.map(([key, value]) => ({ key, label: null, value }));
    const answers: Record<string, Array<[string, number]>> = {
      "g1 country": [["Cambodia", 70], ["(not set)", 50], ["United States", 30]],
      "y1 country": [["KH", 100], ["FR", 5]],
      "y1 subscribed_status": now ? [["SUBSCRIBED", 300], ["UNSUBSCRIBED", 700]] : [["SUBSCRIBED", 400], ["UNSUBSCRIBED", 600]],
      "y1 content_type": now ? [["SHORTS", 200], ["VIDEO_ON_DEMAND", 800]] : [["SHORTS", 100], ["VIDEO_ON_DEMAND", 700]],
      "g1 source": now ? [["m.facebook.com", 40], ["l.facebook.com", 10], ["youtube.com", 5], ["google", 300]] : [["facebook.com", 30], ["youtube.com", 5]],
      "f1 reel": [["r1", 320], ["r2", 80]],
    };
    return rows(answers[`${scope[0]} ${dimension}`] ?? []);
  },
}));

vi.mock("@/data/queries", async (original) => ({
  ...(await original<typeof import("@/data/queries")>()),
  // Views per channel come from each channel's daily history: the period's last day and the period before's.
  dailySeries: async (scope: string[], metrics: string[]) => {
    const own: Record<string, [string, number, number | undefined]> = {
      g1: ["pageviews", 1000, 800],
      y1: ["views", 500, state.youtubePrevious ? 400 : undefined],
      f1: ["views", 2000, 1500],
      a1: ["book_views", 300, 200],
    };
    const entry = own[scope[0]];
    if (!entry || !metrics.includes(entry[0])) return new Map();
    const [metric, now, before] = entry;
    return new Map([[metric, new Map([["2026-11-23", now], ...(before === undefined ? [] : [["2026-10-26", before] as [string, number]])])]]);
  },
  // Without an earlier YouTube figure its history begins inside the period, so it can't compare.
  firstDays: async (scope: string[], metrics: string[]) =>
    Object.fromEntries(metrics.map((metric) => [metric, scope[0] === "y1" && !state.youtubePrevious ? "2026-11-23" : "2025-01-01"])),
  latestBreakdown: async (scope: string[], dimension: string) =>
    new Map(scope[0] === "f1" && dimension === "follower_country" ? [["KH", 900], ["US", 50], ["FR", 0]] : []),
  firstBreakdownDay: async () => state.breakdownsFrom,
  snapshots: async (scope: string[], metrics: string[], asOf: string | null) => {
    if (!asOf) return {};
    // Rolling counts of people: the period's end, and the end of the period before.
    const end = asOf >= "2026-10-31";
    if (metrics.includes("reach_28d") || metrics.includes("reach_7d")) return { [metrics[0]]: end ? 5000 : 4000 };
    if (metrics.includes("users_28d") || metrics.includes("users_7d")) return { [metrics[0]]: end ? 900 : 800 };
    if (metrics.includes("active_installs_28d") || metrics.includes("active_installs_7d")) return end ? { [metrics[0]]: 300 } : {};
    const latest = asOf >= "2026-11-01";
    if (metrics.includes("followers_total")) return { followers_total: latest ? 1200 : 1000 };
    if (metrics.includes("subscribers_total")) return latest ? { subscribers_total: 80 } : {};
    return {};
  },
}));

vi.mock("@/data/books", () => {
  const none = { value: 0, previous: undefined, trend: [] };
  return {
    loadDownloads: async () => ({ all: { value: 55, previous: 40, trend: [55] }, ebooks: none, audioPlays: { value: 12, previous: undefined, trend: [12] }, ebookOpens: none, undatedDownloads: 0 }),
  };
});

describe("infographic data", () => {
  beforeEach(() => {
    state.youtubePrevious = true;
    state.facebookPages = ["f1"];
    state.facebookWatch = true;
    state.breakdownsFrom = "2025-01-01";
  });

  const range = resolveRange({ range: "28d" }, { now: new Date("2026-11-24T12:00:00Z") });
  const byId = (facts: Fact[]) => Object.fromEntries(facts.map((item) => [item.id, item]));

  it("adds the four view channels, and compares only when each has an earlier figure", async () => {
    const { loadInfographicData } = await import("@/data/infographic");
    const loaded = await loadInfographicData(range);
    const facts = byId(loaded.facts);
    expect(facts.views).toMatchObject({ value: 3800, previous: 2900 });

    state.youtubePrevious = false;
    expect(byId((await loadInfographicData(range)).facts).views).toMatchObject({ value: 3800, previous: null });
  });

  it("turns minutes and seconds into hours, comparing only complete sums", async () => {
    const { loadInfographicData } = await import("@/data/infographic");
    const facts = byId((await loadInfographicData(range)).facts);
    expect(facts.youtube_hours).toMatchObject({ value: 10, previous: 5 });
    expect(facts.listening_hours).toMatchObject({ value: 2, previous: 1 });
    // Comments have no earlier figure, so likes, comments and shares together don't compare.
    expect(facts.youtube_interactions).toMatchObject({ value: 13, previous: null });
  });

  it("drops figures with nothing to show and leaves unplaced visits out of the countries", async () => {
    const { loadInfographicData } = await import("@/data/infographic");
    const loaded = await loadInfographicData(range);
    const facts = byId(loaded.facts);
    expect(facts.search_clicks).toBeUndefined();
    expect(facts.shop_units).toBeUndefined();
    expect(facts.countries).toMatchObject({ value: 2, previous: null });
    expect(facts.top_country).toMatchObject({ label: "Website visits from Cambodia", value: 0.7, format: "percent" });
    expect(loaded.countries.map((country) => country.name)).toEqual(["Cambodia", "United States"]);
  });

  it("reads running totals on the last day and says so", async () => {
    const { loadInfographicData } = await import("@/data/infographic");
    const facts = byId((await loadInfographicData(range)).facts);
    expect(facts.facebook_followers).toMatchObject({ value: 1200, previous: 1000, totalOf: "Facebook followers" });
    expect(facts.youtube_subscribers).toMatchObject({ value: 80, previous: null, totalOf: "YouTube subscribers" });
    expect(facts.downloads).toMatchObject({ value: 55, previous: 40 });
    expect(facts.audio_plays).toMatchObject({ value: 12, previous: null });
  });

  it("counts people with the source's own rolling count when the period fits one", async () => {
    const { loadInfographicData, peopleWindow } = await import("@/data/infographic");
    expect([peopleWindow(7), peopleWindow(28), peopleWindow(31), peopleWindow(91)]).toEqual([7, 28, 28, null]);

    const facts = byId((await loadInfographicData(range)).facts);
    expect(facts.facebook_reach).toMatchObject({ label: "People reached on Facebook", value: 5000, previous: 4000, footnote: "" });
    expect(facts.web_visitors).toMatchObject({ label: "Website visitors", value: 900, previous: 800 });
    expect(facts.app_devices).toMatchObject({ label: "Devices using the app", value: 300, previous: null });

    // October has 31 days and the window 28, so the fine print says which days it covers.
    const october = resolveRange({ range: "lm" }, { now: new Date("2026-11-24T12:00:00Z") });
    const monthly = byId((await loadInfographicData(october)).facts);
    expect(monthly.facebook_reach.footnote).toBe("People reached on Facebook cover the 28 days to Oct 31, 2026.");

    state.facebookPages = ["f1", "f2"];
    const pages = byId((await loadInfographicData(range)).facts);
    expect(pages.facebook_reach.footnote).toBe("People reached on Facebook are added up across Pages.");
    const monthlyPages = byId((await loadInfographicData(october)).facts);
    expect(monthlyPages.facebook_reach.footnote).toBe("People reached on Facebook cover the 28 days to Oct 31, 2026, added up across Pages.");
  });

  it("averages people per day over periods longer than any rolling count", async () => {
    const { loadInfographicData } = await import("@/data/infographic");
    const year = resolveRange({ range: "12m" }, { now: new Date("2026-11-24T12:00:00Z") });
    const facts = byId((await loadInfographicData(year)).facts);
    expect(facts.facebook_reach).toMatchObject({ label: "People reached on Facebook each day, on average", value: 100, previous: 82 });
    expect(facts.web_visitors).toMatchObject({ label: "Website visitors each day, on average", value: 10, previous: null });
    expect(facts.app_devices).toMatchObject({ value: 2, previous: 1 });
  });

  it("counts video plays and minutes on each platform, and adds up minutes only when both have them", async () => {
    const { loadInfographicData } = await import("@/data/infographic");
    const facts = byId((await loadInfographicData(range)).facts);
    expect(facts.facebook_video_views).toMatchObject({ value: 400, previous: 300, note: "played 3 seconds or more" });
    expect(facts.facebook_video_minutes).toMatchObject({ value: 60, previous: 40 });
    expect(facts.youtube_minutes).toMatchObject({ value: 600, previous: 300 });
    expect(facts.video_minutes).toMatchObject({ value: 660, previous: 340, footnote: "Minutes of video watched add up YouTube and Facebook." });

    state.facebookWatch = false;
    const youtubeOnly = byId((await loadInfographicData(range)).facts);
    expect(youtubeOnly.video_minutes).toBeUndefined();
    expect(youtubeOnly.facebook_video_minutes).toBeUndefined();
    expect(youtubeOnly.youtube_minutes).toMatchObject({ value: 600 });
  });

  it("counts countries, new viewers, formats, reels and visits from Facebook and YouTube", async () => {
    const { loadInfographicData } = await import("@/data/infographic");
    const facts = byId((await loadInfographicData(range)).facts);
    // Websites reached Cambodia and the United States; YouTube Cambodia and France.
    expect(facts.countries_reached).toMatchObject({ value: 3, previous: null });
    expect(facts.youtube_countries).toMatchObject({ value: 2 });
    expect(facts.facebook_follower_countries).toMatchObject({ value: 2, footnote: "Follower countries are counted on Nov 23, 2026." });
    expect(facts.youtube_new_viewers).toMatchObject({ value: 0.7, previous: 0.6, format: "percent" });
    expect(facts.youtube_shorts_views).toMatchObject({ value: 200, previous: 100 });
    expect(facts.youtube_long_views).toMatchObject({ value: 800, previous: 700 });
    expect(facts.youtube_engaged_views).toMatchObject({ value: 180, previous: 150 });
    expect(facts.facebook_video_views_30s).toMatchObject({ value: 120, previous: 100 });
    // Reels keep their plays on the day they were posted, so reels from different periods don't compare.
    expect(facts.facebook_reel_plays).toMatchObject({ value: 400, previous: null });
    expect(facts.facebook_visits).toMatchObject({ value: 50, previous: 30 });
    expect(facts.youtube_visits).toMatchObject({ value: 5, previous: 5 });
    expect(facts.social_visits).toMatchObject({ value: 55, previous: 35 });

    // A breakdown first collected inside the period before can't be compared with it.
    state.breakdownsFrom = "2026-10-01";
    const late = byId((await loadInfographicData(range)).facts);
    expect(late.youtube_new_viewers.previous).toBeNull();
    expect(late.social_visits.previous).toBeNull();
  });

  it("titles each period for a supporter", async () => {
    const { infographicTitle } = await import("@/data/infographic");
    const now = new Date("2026-11-24T12:00:00Z");
    const title = (id: string, earliest?: string) => infographicTitle(resolveRange({ range: id }, { now, earliest }));
    expect(title("28d")).toBe("The last 28 days");
    expect(title("12m")).toBe("The last 12 months");
    expect(title("mtd")).toBe("November so far");
    expect(title("lm")).toBe("October 2026");
    expect(title("ytd")).toBe("2026 so far");
    expect(title("ly")).toBe("2025 in review");
    expect(title("all", "2021-02-16")).toBe("Since 2021");
  });
});
