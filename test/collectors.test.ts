import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { cloudflareCollector } from "@/collectors/cloudflare";
import { facebookCollector, followerSplit } from "@/collectors/facebook";
import { ga4Collector } from "@/collectors/ga4";
import { redact } from "@/collectors/http";
import { readerAppCollector } from "@/collectors/reader-app";
import { searchConsoleCollector } from "@/collectors/search-console";
import type { CollectContext } from "@/collectors/types";
import { youtubeCollector } from "@/collectors/youtube";

type Handler = (url: URL, body: unknown) => unknown;

/** A fetch that answers from the first matching route and records what was asked. */
function fakeFetch(routes: Array<[string | RegExp, Handler]>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(url.href);
    const route = routes.find(([pattern]) => (typeof pattern === "string" ? url.href.includes(pattern) : pattern.test(url.href)));
    if (!route) return new Response(JSON.stringify({ error: `no route for ${url.href}` }), { status: 404 });
    let body: unknown = init?.body;
    if (typeof body === "string" && body.startsWith("{")) body = JSON.parse(body);
    const answer = route[1](url, body);
    if (answer instanceof Response) return answer;
    return new Response(JSON.stringify(answer), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function context(fetchImpl: typeof fetch, env: Record<string, string>, range = { from: "2026-11-01", to: "2026-11-02" }): CollectContext {
  return { ...range, env, fetch: fetchImpl, now: new Date("2026-11-03T04:00:00Z") };
}

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const serviceAccount = JSON.stringify({
  client_email: "insights@example.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
});
const googleToken: [string, Handler] = ["oauth2.googleapis.com/token", () => ({ access_token: "token-123" })];

function metric(result: { metrics: Array<{ metric: string; day: string; value: number }> }, name: string, day: string) {
  return result.metrics.find((row) => row.metric === name && row.day === day)?.value;
}

describe("GA4 collector", () => {
  it("discovers properties and maps daily metrics and breakdowns", async () => {
    const { fetchImpl } = fakeFetch([
      googleToken,
      ["/accountSummaries", () => ({ accountSummaries: [{ propertySummaries: [{ property: "properties/111", displayName: "Gathered Type" }] }] })],
      ["/dataStreams", () => ({ dataStreams: [{ webStreamData: { defaultUri: "https://press.example.org" } }] })],
      [
        ":runReport",
        (_url, body) => {
          const request = body as { dimensions: Array<{ name: string }> };
          if (request.dimensions.length === 1) {
            return {
              rows: [
                { dimensionValues: [{ value: "20261101" }], metricValues: ["120", "340", "90", "40", "70", "5400", "500", "1800"].map((value) => ({ value })) },
              ],
            };
          }
          if (request.dimensions[1].name === "pagePath") {
            return {
              rows: [
                { dimensionValues: [{ value: "20261101" }, { value: "/" }], metricValues: [{ value: "200" }] },
                { dimensionValues: [{ value: "20261101" }, { value: "/books" }], metricValues: [{ value: "140" }] },
              ],
            };
          }
          if (request.dimensions[1].name === "sessionSource") {
            return { rows: [{ dimensionValues: [{ value: "20261101" }, { value: "m.facebook.com" }], metricValues: [{ value: "31" }] }] };
          }
          return { rows: [] };
        },
      ],
    ]);

    const result = await ga4Collector.collect(context(fetchImpl, { GOOGLE_SERVICE_ACCOUNT_JSON: serviceAccount }));

    expect(result.warnings).toEqual([]);
    expect(result.properties).toEqual([{ source: "ga4", externalId: "111", name: "Gathered Type", url: "https://press.example.org" }]);
    expect(metric(result, "sessions", "2026-11-01")).toBe(120);
    expect(metric(result, "pageviews", "2026-11-01")).toBe(340);
    expect(metric(result, "users_28d", "2026-11-01")).toBe(1800);
    expect(result.breakdowns.filter((row) => row.dimension === "page").map((row) => [row.key, row.value])).toEqual([
      ["/", 200],
      ["/books", 140],
    ]);
    // Visits by the site they came from, so visits from Facebook and YouTube can be counted.
    expect(result.breakdowns.find((row) => row.dimension === "source")).toMatchObject({ key: "m.facebook.com", metric: "sessions", value: 31 });
  });

  it("counts file downloads by type and keeps the other figures when that report fails", async () => {
    const fileRow = (day: string, extension: string, file: string, count: string) =>
      ({ dimensionValues: [{ value: day }, { value: extension }, { value: file }], metricValues: [{ value: count }] });
    const { fetchImpl } = fakeFetch([
      googleToken,
      ["/accountSummaries", () => ({ accountSummaries: [{ propertySummaries: [
        { property: "properties/1", displayName: "Manna" }, { property: "properties/2", displayName: "Atlas" },
      ] }] })],
      ["/dataStreams", () => ({})],
      [
        ":runReport",
        (url, body) => {
          const request = body as { dimensions: Array<{ name: string }>; dimensionFilter?: unknown };
          if (!request.dimensionFilter) {
            return request.dimensions.length === 1
              ? { rows: [{ dimensionValues: [{ value: "20261101" }], metricValues: ["10", "20", "5", "2", "6", "60", "30", "90"].map((value) => ({ value })) }] }
              : { rows: [] };
          }
          expect(request.dimensionFilter).toEqual({ filter: { fieldName: "eventName", stringFilter: { matchType: "EXACT", value: "file_download" } } });
          if (url.href.includes("properties/2")) return new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429 });
          return {
            rows: [
              fileRow("20261101", "mp3", "/audio/john-1.mp3", "7"),
              fileRow("20261101", "MP3", "/audio/john-2.mp3", "3"),
              fileRow("20261101", "pdf", "/books/john.pdf", "4"),
              fileRow("20261101", "zip", "/books/all.zip", "1"),
              fileRow("20261102", "pdf", "/books/john.pdf", "2"),
            ],
          };
        },
      ],
    ]);
    const result = await ga4Collector.collect(context(fetchImpl, { GOOGLE_SERVICE_ACCOUNT_JSON: serviceAccount }));

    const of = (externalId: string, name: string, day: string) =>
      result.metrics.find((row) => row.externalId === externalId && row.metric === name && row.day === day)?.value;
    expect(of("1", "file_downloads", "2026-11-01")).toBe(15);
    expect(of("1", "audio_downloads", "2026-11-01")).toBe(10);
    expect(of("1", "document_downloads", "2026-11-01")).toBe(4);
    expect(of("1", "document_downloads", "2026-11-02")).toBe(2);
    expect(of("1", "audio_downloads", "2026-11-02")).toBe(0);
    expect(result.breakdowns.filter((row) => row.dimension === "file" && row.day === "2026-11-01").map((row) => [row.key, row.value])).toEqual([
      ["/audio/john-1.mp3", 7], ["/books/john.pdf", 4], ["/audio/john-2.mp3", 3], ["/books/all.zip", 1],
    ]);
    // The failed file report costs Atlas only its downloads.
    expect(of("2", "sessions", "2026-11-01")).toBe(10);
    expect(of("2", "file_downloads", "2026-11-01")).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringContaining("Atlas file downloads")]);
  });

  it("accepts a base64 key and keeps going when one property fails", async () => {
    const { fetchImpl } = fakeFetch([
      googleToken,
      [
        "/accountSummaries",
        () => ({
          accountSummaries: [
            { propertySummaries: [{ property: "properties/1", displayName: "Broken" }, { property: "properties/2", displayName: "Working" }] },
          ],
        }),
      ],
      ["/dataStreams", () => ({})],
      ["properties/1:runReport", () => new Response(JSON.stringify({ error: { message: "denied" } }), { status: 403 })],
      ["properties/2:runReport", () => ({ rows: [] })],
    ]);

    const result = await ga4Collector.collect(
      context(fetchImpl, { GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(serviceAccount).toString("base64") }),
    );

    expect(result.properties.map((property) => property.name)).toEqual(["Broken", "Working"]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("Broken");
    expect(result.warnings[0]).toContain("403");
  });
});

describe("Search Console collector", () => {
  it("stores position weighted by impressions and skips unverified sites", async () => {
    const { fetchImpl, calls } = fakeFetch([
      googleToken,
      [/\/sites$/, () => ({ siteEntry: [{ siteUrl: "sc-domain:press.example.org", permissionLevel: "siteFullUser" }, { siteUrl: "https://other.example/", permissionLevel: "siteUnverifiedUser" }] })],
      [
        "/searchAnalytics/query",
        (_url, body) => {
          const { dimensions } = body as { dimensions: string[] };
          if (dimensions.length === 1) return { rows: [{ keys: ["2026-11-01"], clicks: 30, impressions: 400, position: 5 }] };
          if (dimensions[1] === "query") return { rows: [{ keys: ["2026-11-01", "ព្រះគម្ពីរ"], clicks: 12, impressions: 90 }] };
          return { rows: [] };
        },
      ],
    ]);

    const result = await searchConsoleCollector.collect(context(fetchImpl, { GOOGLE_SERVICE_ACCOUNT_JSON: serviceAccount }));

    expect(result.properties).toHaveLength(1);
    expect(result.properties[0]).toMatchObject({ externalId: "sc-domain:press.example.org", name: "press.example.org" });
    expect(metric(result, "search_clicks", "2026-11-01")).toBe(30);
    expect(metric(result, "search_position_weighted", "2026-11-01")).toBe(2000);
    expect(result.breakdowns.find((row) => row.dimension === "query" && row.metric === "search_clicks")).toMatchObject({ key: "ព្រះគម្ពីរ", value: 12 });
    expect(calls.some((call) => call.includes("other.example"))).toBe(false);
  });
});

describe("YouTube collector", () => {
  const env = { YOUTUBE_CLIENT_ID: "id", YOUTUBE_CLIENT_SECRET: "secret", YOUTUBE_REFRESH_TOKEN: "refresh" };

  it("collects totals, daily metrics, traffic sources and titled top videos", async () => {
    const { fetchImpl } = fakeFetch([
      googleToken,
      ["/channels", () => ({ items: [{ id: "UC1", snippet: { title: "Gathered Type", customUrl: "@example-press" }, statistics: { viewCount: "9000", subscriberCount: "800", videoCount: "75" } }] })],
      ["/videos", () => ({ items: [{ id: "vid1", snippet: { title: "Sermon one" } }] })],
      [
        "youtubeanalytics.googleapis.com",
        (url) => {
          const dimensions = url.searchParams.get("dimensions");
          if (dimensions === "day" && url.searchParams.get("metrics") === "engagedViews") {
            return { columnHeaders: [{ name: "day" }, { name: "engagedViews" }], rows: [["2026-11-01", 180]] };
          }
          if (dimensions === "day,subscribedStatus") return { rows: [["2026-11-01", "SUBSCRIBED", 80, 300], ["2026-11-01", "UNSUBSCRIBED", 130, 600]] };
          if (dimensions === "day,creatorContentType") return { rows: [["2026-11-01", "SHORTS", 90, 100], ["2026-11-01", "VIDEO_ON_DEMAND", 120, 800]] };
          if (dimensions === "country") return url.searchParams.get("startDate") === "2026-11-01" ? { rows: [["KH", 150, 700], ["US", 60, 200]] } : { rows: [] };
          if (dimensions === "day") {
            return {
              columnHeaders: ["day", "views", "estimatedMinutesWatched", "subscribersGained", "subscribersLost", "likes", "comments", "shares"].map((name) => ({ name })),
              rows: [["2026-10-31", 0, 0, 0, 0, 0, 0, 0], ["2026-11-01", 210, 900, 6, 1, 14, 3, 2]],
            };
          }
          if (dimensions === "day,insightTrafficSourceType") return { rows: [["2026-11-01", "YT_SEARCH", 80]] };
          return url.searchParams.get("startDate") === "2026-11-01" ? { rows: [["vid1", 150]] } : { rows: [] };
        },
      ],
    ]);

    const result = await youtubeCollector.collect(context(fetchImpl, env));

    expect(result.warnings).toEqual([]);
    expect(result.properties[0]).toMatchObject({ externalId: "UC1", url: "https://www.youtube.com/@example-press" });
    expect(metric(result, "subscribers_total", "2026-11-03")).toBe(800);
    expect(metric(result, "views", "2026-11-01")).toBe(210);
    expect(metric(result, "watch_minutes", "2026-11-01")).toBe(900);
    // A day with nothing in it is not stored.
    expect(result.metrics.some((row) => row.day === "2026-10-31")).toBe(false);
    expect(result.breakdowns.find((row) => row.dimension === "traffic_source")).toMatchObject({ key: "YT_SEARCH", value: 80 });
    expect(result.breakdowns.find((row) => row.dimension === "video")).toMatchObject({ key: "vid1", label: "Sermon one", value: 150 });
    expect(metric(result, "engaged_views", "2026-11-01")).toBe(180);
    const split = (dimension: string, key: string, name: string) =>
      result.breakdowns.find((row) => row.dimension === dimension && row.key === key && row.metric === name)?.value;
    expect(split("subscribed_status", "UNSUBSCRIBED", "views")).toBe(130);
    expect(split("subscribed_status", "SUBSCRIBED", "watch_minutes")).toBe(300);
    expect(split("content_type", "SHORTS", "views")).toBe(90);
    expect(split("country", "KH", "views")).toBe(150);
    expect(split("country", "US", "watch_minutes")).toBe(200);
  });

  it("keeps the daily figures when a newer report is refused", async () => {
    const { fetchImpl } = fakeFetch([
      googleToken,
      ["/channels", () => ({ items: [{ id: "UC1", snippet: { title: "Gathered Type" }, statistics: {} }] })],
      ["/videos", () => ({ items: [] })],
      [
        "youtubeanalytics.googleapis.com",
        (url) => {
          const dimensions = url.searchParams.get("dimensions");
          if (dimensions === "day" && url.searchParams.get("metrics") !== "engagedViews") {
            return { columnHeaders: ["day", "views", "estimatedMinutesWatched", "subscribersGained", "subscribersLost", "likes", "comments", "shares"].map((name) => ({ name })), rows: [["2026-11-01", 210, 900, 6, 1, 14, 3, 2]] };
          }
          if (dimensions === "day,insightTrafficSourceType" || dimensions === "video") return { rows: [] };
          return new Response(JSON.stringify({ error: { message: "The query is not supported." } }), { status: 400 });
        },
      ],
    ]);

    const result = await youtubeCollector.collect(context(fetchImpl, env));

    expect(metric(result, "views", "2026-11-01")).toBe(210);
    expect(result.warnings.map((warning) => warning.split(" failed")[0])).toEqual([
      "Gathered Type: engaged views",
      "Gathered Type: views by subscribedStatus",
      "Gathered Type: views by creatorContentType",
      "Gathered Type: views by country",
    ]);
  });

  it("reports an expired login as a warning instead of failing", async () => {
    const { fetchImpl } = fakeFetch([
      ["oauth2.googleapis.com/token", () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })],
    ]);

    const result = await youtubeCollector.collect(context(fetchImpl, env));

    expect(result.properties).toEqual([]);
    expect(result.warnings[0]).toContain("invalid_grant");
  });
});

describe("Facebook collector", () => {
  const page = { id: "55", name: "Gathered Type Page", access_token: "page-token", followers_count: 4200 };
  const stamps = ["2026-11-02T07:00:00+0000", "2026-11-03T08:00:00+0000", "2026-11-04T08:00:00+0000"];
  const post = {
    id: "55_1",
    created_time: "2026-11-01T02:00:00+0000",
    message: "A new\nbook is out",
    permalink_url: "https://facebook.com/55/posts/1",
    insights: {
      data: [
        { name: "post_reactions_by_type_total", values: [{ value: { like: 22, love: 8 } }] },
        { name: "post_activity_by_action_type", values: [{ value: { like: 22, comment: 6, share: 4 } }] },
        { name: "post_media_view", values: [{ value: 1800 }] },
        { name: "post_total_media_view_unique", values: [{ value: 1100 }] },
      ],
    },
  };
  /**
   * Page insights: each metric answers 500, 650 and 999 for three days, or the follower split when
   * asked, as Meta sends it: a value per side of each day, tagged "1" for followers and "0" for others.
   */
  const insights: Handler = (url) => {
    if (url.searchParams.get("breakdown") === "is_from_followers") {
      return { data: [{ name: "page_media_view", period: "day", values: stamps.flatMap((end_time, index) => [
        { value: 100 + index, end_time, is_from_followers: "1" },
        { value: 400 + index, end_time, is_from_followers: "0" },
      ]) }] };
    }
    if (url.searchParams.get("metric") === "page_follows_country") {
      return { data: [{ name: "page_follows_country", values: stamps.map((end_time, index) => ({ end_time, value: { KH: 3000 + index, US: 400, FR: 0 } })) }] };
    }
    return { data: [{ name: url.searchParams.get("metric"), values: stamps.map((end_time, index) => ({ end_time, value: [500, 650, 999][index] })) }] };
  };
  /** One reel posted in the range and one before it, newest first. */
  const reels: Array<[string, Handler]> = [
    ["/55/video_reels", () => ({ data: [
      { id: "r1", description: "Psalm 23\nin one minute", created_time: "2026-11-02T03:00:00+0000" },
      { id: "r0", description: "Older", created_time: "2026-10-20T03:00:00+0000" },
    ] })],
    ["/r1/video_insights", () => ({ data: [{ name: "blue_reels_play_count", period: "lifetime", values: [{ value: 320 }] }] })],
  ];
  const posts = (url: URL) => {
    const fields = url.searchParams.get("fields") ?? "";
    if (fields.includes("post_media_view")) return { data: [post] };
    return { data: [{ ...post, insights: { data: post.insights.data.slice(0, 2) } }] };
  };

  it("shifts each value to the day it covers and survives a retired metric", async () => {
    const { fetchImpl, calls } = fakeFetch([
      ["/me/accounts", () => ({ data: [page] })],
      [
        "/55/insights",
        (url) => {
          if (url.searchParams.get("metric") === "page_video_views") {
            return new Response(JSON.stringify({ error: { message: "(#100) The value must be a valid insights metric", code: 100 } }), { status: 400 });
          }
          return insights(url, undefined);
        },
      ],
      ["/55/posts", posts],
      ...reels,
    ]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    expect(metric(result, "followers_total", "2026-11-03")).toBe(4200);
    expect(metric(result, "views", "2026-11-01")).toBe(500);
    expect(metric(result, "views", "2026-11-02")).toBe(650);
    expect(result.metrics.some((row) => row.day === "2026-11-03" && row.metric === "views")).toBe(false);
    expect(result.metrics.some((row) => row.metric === "video_views")).toBe(false);
    // Watch time is read on its own, so the retired view count doesn't take it down.
    expect(metric(result, "video_view_ms", "2026-11-01")).toBe(500);
    expect(calls.some((url) => url.includes("metric=page_video_view_time") && url.includes("period=day"))).toBe(true);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("page_video_views");
    expect(result.warnings[0]).not.toContain("page-token");
    expect(result.breakdowns.find((row) => row.dimension === "post")).toMatchObject({ dimension: "post", metric: "engagements", label: "A new book is out", value: 40, day: "2026-11-01" });
    // Reaction and comment counts are read from post insights; asking the post itself needs a broader permission.
    const postsRequest = decodeURIComponent(calls.find((url) => url.includes("/55/posts"))!);
    expect(postsRequest).toContain("insights.metric(post_reactions_by_type_total,post_activity_by_action_type,");
    expect(postsRequest).not.toMatch(/reactions\.summary|comments\.summary/);
    // A busy Page is refused at 100 posts per request once insights are attached.
    expect(postsRequest).toContain("limit=25");
  });

  it("reads unfollows and the rolling 7 and 28 day reach for the day each covers", async () => {
    const { fetchImpl, calls } = fakeFetch([["/me/accounts", () => ({ data: [page] })], ["/55/insights", insights], ["/55/posts", posts], ...reels]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    const asked = calls.filter((url) => url.includes("/55/insights")).map((url) => new URL(url).searchParams);
    const periodOf = (name: string) => asked.filter((params) => params.get("metric") === name && !params.has("breakdown")).map((params) => params.get("period"));
    expect(periodOf("page_total_media_view_unique").sort()).toEqual(["day", "days_28", "week"]);
    expect(periodOf("page_daily_unfollows_unique")).toEqual(["day"]);
    expect(metric(result, "reach_7d", "2026-11-01")).toBe(500);
    expect(metric(result, "reach_28d", "2026-11-02")).toBe(650);
    expect(metric(result, "unfollows", "2026-11-02")).toBe(650);
    expect(result.warnings).toEqual([]);
  });

  it("splits content views into followers and everyone else", async () => {
    const { fetchImpl } = fakeFetch([["/me/accounts", () => ({ data: [page] })], ["/55/insights", insights], ["/55/posts", posts], ...reels]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    expect(metric(result, "views_followers", "2026-11-01")).toBe(100);
    expect(metric(result, "views_non_followers", "2026-11-01")).toBe(400);
    expect(metric(result, "views_non_followers", "2026-11-02")).toBe(401);
    expect(result.metrics.some((row) => row.metric === "views_followers" && row.day === "2026-11-03")).toBe(false);
    expect(result.warnings).toEqual([]);
  });

  it("counts a side Meta leaves out as no views that day", async () => {
    // Meta returns only non-zero breakdown values, so a day without non-followers has one value.
    const followersOnly = { data: [{ name: "page_media_view", values: [{ value: 90, end_time: stamps[0], is_from_followers: "1" }] }] };
    const { fetchImpl } = fakeFetch([
      ["/me/accounts", () => ({ data: [page] })],
      ["/55/insights", (url) => (url.searchParams.get("breakdown") ? followersOnly : insights(url, undefined))],
      ["/55/posts", posts],
      ...reels,
    ]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    expect(metric(result, "views_followers", "2026-11-01")).toBe(90);
    expect(metric(result, "views_non_followers", "2026-11-01")).toBe(0);
    expect(result.warnings).toEqual([]);
  });

  it("warns when the follower split comes back as a plain number", async () => {
    const { fetchImpl } = fakeFetch([
      ["/me/accounts", () => ({ data: [page] })],
      ["/55/insights", (url) => insights(new URL(url.href.replace("breakdown=is_from_followers", "")), undefined)],
      ["/55/posts", posts],
      ...reels,
    ]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    expect(result.metrics.some((row) => row.metric.startsWith("views_"))).toBe(false);
    expect(result.warnings).toEqual(["Gathered Type Page: page_media_view came back without the is_from_followers split"]);
    expect(metric(result, "views", "2026-11-01")).toBe(500);
  });

  it("stores each post's views, reach, reactions, comments and shares", async () => {
    const { fetchImpl } = fakeFetch([["/me/accounts", () => ({ data: [page] })], ["/55/insights", insights], ["/55/posts", posts], ...reels]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    const values = Object.fromEntries(result.breakdowns.filter((row) => row.dimension === "post").map((row) => [row.metric, row.value]));
    expect(values).toEqual({ engagements: 40, reactions: 30, comments: 6, shares: 4, views: 1800, reach: 1100 });
    expect(new Set(result.breakdowns.filter((row) => row.dimension === "post").map((row) => row.key))).toEqual(new Set(["https://facebook.com/55/posts/1"]));
  });

  it("reads 30-second video views, followers by country and each reel's plays", async () => {
    const { fetchImpl, calls } = fakeFetch([["/me/accounts", () => ({ data: [page] })], ["/55/insights", insights], ["/55/posts", posts], ...reels]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    expect(calls.some((url) => url.includes("metric=page_video_complete_views_30s") && url.includes("period=day"))).toBe(true);
    expect(metric(result, "video_views_30s", "2026-11-01")).toBe(500);
    const countries = result.breakdowns.filter((row) => row.dimension === "follower_country" && row.day === "2026-11-02");
    // A country with no followers isn't stored.
    expect(countries.map((row) => [row.key, row.value])).toEqual([["KH", 3001], ["US", 400]]);
    // The reel from before the range isn't read; the one in it keeps its lifetime plays on the day it was posted.
    expect(result.breakdowns.filter((row) => row.dimension === "reel")).toEqual([
      expect.objectContaining({ metric: "plays", key: "r1", label: "Psalm 23 in one minute", day: "2026-11-02", value: 320 }),
    ]);
    expect(calls.some((url) => url.includes("/r0/video_insights"))).toBe(false);
    expect(result.warnings).toEqual([]);
  });

  it("asks for fewer reels at a time when Meta says the list is too much", async () => {
    const tooMuch = () => new Response(JSON.stringify({ error: { code: 1, message: "Please reduce the amount of data you're asking for, then retry your request" } }), { status: 500 });
    const { fetchImpl, calls } = fakeFetch([
      ["/me/accounts", () => ({ data: [page] })],
      ["/55/insights", insights],
      ["/55/posts", posts],
      ["/55/video_reels", (url) => (Number(url.searchParams.get("limit")) > 5 ? tooMuch() : reels[0][1](url, undefined))],
      reels[1],
    ]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    expect(calls.filter((url) => url.includes("/55/video_reels")).map((url) => new URL(url).searchParams.get("limit"))).toEqual(["25", "12", "6", "3"]);
    expect(result.breakdowns.filter((row) => row.dimension === "reel").map((row) => row.value)).toEqual([320]);
    expect(result.warnings).toEqual([]);
  });

  it("gives up on reels when even a few at a time is too much, and keeps one reel's failure to itself", async () => {
    const tooMuch = () => new Response(JSON.stringify({ error: { code: 1, message: "Please reduce the amount of data you're asking for, then retry your request" } }), { status: 500 });
    const refusedAlways = fakeFetch([
      ["/me/accounts", () => ({ data: [page] })],
      ["/55/insights", insights],
      ["/55/posts", posts],
      ["/55/video_reels", tooMuch],
    ]);
    const refused = await facebookCollector.collect(context(refusedAlways.fetchImpl, { META_ACCESS_TOKEN: "user-token" }));
    expect(refusedAlways.calls.filter((url) => url.includes("/55/video_reels"))).toHaveLength(4);
    expect(refused.warnings).toHaveLength(1);
    expect(refused.warnings[0]).toMatch(/^Gathered Type Page: reels failed: .*reduce the amount of data/);

    const twoReels = fakeFetch([
      ["/me/accounts", () => ({ data: [page] })],
      ["/55/insights", insights],
      ["/55/posts", posts],
      ["/55/video_reels", () => ({ data: [
        { id: "r2", created_time: "2026-11-02T05:00:00+0000" },
        { id: "r1", description: "Psalm 23", created_time: "2026-11-02T03:00:00+0000" },
      ] })],
      ["/r2/video_insights", () => new Response(JSON.stringify({ error: { code: 100, message: "Unsupported get request" } }), { status: 400 })],
      reels[1],
    ]);
    const partial = await facebookCollector.collect(context(twoReels.fetchImpl, { META_ACCESS_TOKEN: "user-token" }));
    expect(partial.breakdowns.filter((row) => row.dimension === "reel").map((row) => row.key)).toEqual(["r1"]);
    expect(partial.warnings).toHaveLength(1);
    expect(partial.warnings[0]).toMatch(/^Gathered Type Page: plays failed for 1 of 2 reels: /);
  });

  it("keeps everything else when reels and followers by country are refused", async () => {
    const refused = () => new Response(JSON.stringify({ error: { message: "(#100) Unsupported request", code: 100 } }), { status: 400 });
    const { fetchImpl } = fakeFetch([
      ["/me/accounts", () => ({ data: [page] })],
      ["page_follows_country", refused],
      ["/55/insights", insights],
      ["/55/posts", posts],
      ["/55/video_reels", refused],
    ]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    expect(metric(result, "views", "2026-11-01")).toBe(500);
    expect(result.warnings.map((warning) => warning.split(" failed")[0])).toEqual(["Gathered Type Page: followers by country", "Gathered Type Page: reels"]);
  });

  it("reads posts without their views when Meta refuses the view metrics", async () => {
    const { fetchImpl, calls } = fakeFetch([
      ["/me/accounts", () => ({ data: [page] })],
      ["/55/insights", insights],
      [
        "/55/posts",
        (url) => (url.searchParams.get("fields")?.includes("post_media_view")
          ? new Response(JSON.stringify({ error: { message: "(#100) post_media_view is not a valid insights metric", code: 100 } }), { status: 400 })
          : posts(url)),
      ],
      ...reels,
    ]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user-token" }));

    expect(calls.filter((url) => url.includes("/55/posts"))).toHaveLength(2);
    expect(result.breakdowns.filter((row) => row.dimension === "post").map((row) => row.metric).sort()).toEqual(["comments", "engagements", "reactions", "shares"]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("post views failed, so posts were read without them");
    expect(result.warnings[0]).not.toContain("page-token");
  });

  it("takes a period after a colon in META_PAGE_METRICS and ignores a period it doesn't know", async () => {
    const { fetchImpl, calls } = fakeFetch([["/me/accounts", () => ({ data: [page] })], ["/55/insights", insights], ["/55/posts", posts], ...reels]);

    const result = await facebookCollector.collect(context(fetchImpl, {
      META_ACCESS_TOKEN: "user-token",
      META_PAGE_METRICS: "views=page_media_view, reach_28d=page_total_media_view_unique:days_28, bad=page_media_view:month",
    }));

    // Followers by country is read on its own, whatever META_PAGE_METRICS names.
    const asked = calls.filter((url) => url.includes("/55/insights") && !url.includes("breakdown") && !url.includes("page_follows_country")).map((url) => new URL(url).searchParams);
    expect(asked.map((params) => `${params.get("metric")}:${params.get("period")}`)).toEqual(["page_media_view:day", "page_total_media_view_unique:days_28"]);
    expect(metric(result, "reach_28d", "2026-11-01")).toBe(500);
  });
});

describe("Facebook follower split", () => {
  it("reads the side each value is tagged with", () => {
    expect(followerSplit({ value: 12, is_from_followers: "1" })).toEqual({ followers: 12, others: 0 });
    expect(followerSplit({ value: 30, is_from_followers: "0" })).toEqual({ followers: 0, others: 30 });
    expect(followerSplit({ value: 5, is_from_followers: true })).toEqual({ followers: 5, others: 0 });
    expect(followerSplit({ value: 5, is_from_followers: "maybe" })).toBeUndefined();
    expect(followerSplit({ value: { true: 1 }, is_from_followers: "1" })).toBeUndefined();
  });

  it("reads true and false keys of a map, however Meta spells them", () => {
    expect(followerSplit({ value: { true: 10, false: 30 } })).toEqual({ followers: 10, others: 30 });
    expect(followerSplit({ value: { "is_from_followers:true": 4 } })).toEqual({ followers: 4, others: 0 });
    expect(followerSplit({ value: { FALSE: "7" } })).toEqual({ followers: 0, others: 7 });
    expect(followerSplit({ value: { unknown: 5 } })).toBeUndefined();
    expect(followerSplit({ value: 42 })).toBeUndefined();
    expect(followerSplit({ value: null })).toBeUndefined();
  });
});

describe("Cloudflare collector", () => {
  it("maps daily zone traffic and countries", async () => {
    const { fetchImpl } = fakeFetch([
      ["/zones", () => ({ result: [{ id: "zone1", name: "press.example.org" }] })],
      [
        "/graphql",
        () => ({
          data: {
            viewer: {
              zones: [
                {
                  httpRequests1dGroups: [
                    {
                      dimensions: { date: "2026-11-01" },
                      sum: { requests: 5000, pageViews: 900, bytes: 1e9, cachedRequests: 3500, threats: 12, countryMap: [{ clientCountryName: "KH", requests: 4100 }] },
                      uniq: { uniques: 640 },
                    },
                  ],
                },
              ],
            },
          },
        }),
      ],
    ]);

    const result = await cloudflareCollector.collect(context(fetchImpl, { CLOUDFLARE_API_TOKEN: "cf-token" }));

    expect(result.properties[0]).toMatchObject({ externalId: "zone1", name: "press.example.org", url: "https://press.example.org" });
    expect(metric(result, "cf_uniques", "2026-11-01")).toBe(640);
    expect(metric(result, "cf_pageviews", "2026-11-01")).toBe(900);
    expect(result.breakdowns[0]).toMatchObject({ dimension: "country", key: "KH", value: 4100 });
  });

  it("turns a GraphQL error into a warning for that zone", async () => {
    const { fetchImpl } = fakeFetch([
      ["/zones", () => ({ result: [{ id: "zone1", name: "press.example.org" }] })],
      ["/graphql", () => ({ data: null, errors: [{ message: "not authorized for that account" }] })],
    ]);

    const result = await cloudflareCollector.collect(context(fetchImpl, { CLOUDFLARE_API_TOKEN: "cf-token" }));

    expect(result.metrics).toEqual([]);
    expect(result.warnings).toEqual(["press.example.org: not authorized for that account"]);
  });
});

describe("Gathered Type app collector", () => {
  it.each([
    [undefined, "If it supports exceptions, configure a scoped rule and set READER_APP_EDGE_TOKEN."],
    ["edge-secret", "then verify the edge token matches the rule."],
  ])("gives setup-specific advice for a Cloudflare challenge (edge token: %s)", async (edgeToken, advice) => {
    const { fetchImpl, calls } = fakeFetch([
      [
        "/api/analytics/insights",
        () => new Response("<!DOCTYPE html><title>Just a moment...</title>", {
          status: 403,
          headers: { "content-type": "text/html", "cf-mitigated": "challenge", "cf-ray": "a5e10c946dff5d03-SEA" },
        }),
      ],
    ]);
    const env = {
      READER_APP_API_URL: "https://api.example.com",
      READER_APP_INSIGHTS_TOKEN: "bearer-secret",
      ...(edgeToken && { READER_APP_EDGE_TOKEN: edgeToken }),
    };

    const collection = readerAppCollector.collect(context(fetchImpl, env));
    await expect(collection).rejects.toThrow(
      "Cloudflare challenged the request to https://api.example.com/api/analytics/insights (HTTP 403) (Ray ID a5e10c946dff5d03-SEA). Check Cloudflare Security Events",
    );
    await expect(collection).rejects.toThrow(advice);
    expect(calls).toHaveLength(1);
  });

  it("preserves an authorization error returned by Strapi", async () => {
    const { fetchImpl } = fakeFetch([
      ["/api/analytics/insights", () => Response.json({ error: "Unauthorized" }, { status: 403 })],
    ]);
    const env = { READER_APP_API_URL: "https://api.example.com", READER_APP_INSIGHTS_TOKEN: "bearer-secret" };
    await expect(readerAppCollector.collect(context(fetchImpl, env))).rejects.toThrow(
      'https://api.example.com/api/analytics/insights returned HTTP 403: {"error":"Unauthorized"}',
    );
  });

  it("maps events, platforms, books and lifetime counters", async () => {
    const { fetchImpl, calls } = fakeFetch([
      [
        "/api/analytics/insights",
        () => ({
          days: [
            {
              date: "2026-11-01",
              activeInstallations: 310,
              activeInstallations28d: 2100,
              listeningSeconds: 86400,
              events: { book_detail_viewed: 700, audio_play_started: 260 },
              platforms: { android: 280, ios: 30 },
              topBooks: [{ documentId: "b1", title: "Pilgrim's Progress", views: 90, audioStarts: 40 }],
            },
          ],
          catalog: {
            publishedBooks: 140,
            lifetime: { views: 52000, downloads: 3100, web: { views: 400, audioPlays: 0, bookOpens: 12, downloads: 2 } },
            books: [
              { documentId: "b1", title: "Pilgrim's Progress", views: 900, audioPlays: 120, bookOpens: 0, downloads: 30, web: { views: 300, audioPlays: 0, bookOpens: 0, downloads: 31 } },
              { documentId: "x".repeat(101), title: "Too long", views: 5 },
            ],
          },
        }),
      ],
    ]);

    const result = await readerAppCollector.collect(
      context(fetchImpl, { READER_APP_API_URL: "https://api.example.com/", READER_APP_INSIGHTS_TOKEN: "secret" }),
    );

    expect(calls[0]).toBe("https://api.example.com/api/analytics/insights?from=2026-11-01&to=2026-11-02");
    expect(metric(result, "active_installs", "2026-11-01")).toBe(310);
    expect(metric(result, "book_views", "2026-11-01")).toBe(700);
    expect(metric(result, "searches", "2026-11-01")).toBe(0);
    expect(metric(result, "published_books", "2026-11-03")).toBe(140);
    expect(result.breakdowns.filter((row) => row.dimension === "platform").map((row) => [row.key, row.value])).toEqual([
      ["android", 280],
      ["ios", 30],
    ]);
    expect(result.breakdowns.find((row) => row.dimension === "book" && row.metric === "audio_starts")).toMatchObject({ label: "Pilgrim's Progress", value: 40 });
    // Each book's running totals are stored as today's reading; zeros and oversized keys are skipped.
    // The website's share comes with each total, even at zero, unless it exceeds the total.
    expect(result.breakdowns.filter((row) => row.metric.startsWith("lifetime_")).map((row) => [row.day, row.key, row.metric, row.value])).toEqual([
      ["2026-11-03", "b1", "lifetime_views", 900],
      ["2026-11-03", "b1", "lifetime_web_views", 300],
      ["2026-11-03", "b1", "lifetime_audio_plays", 120],
      ["2026-11-03", "b1", "lifetime_web_audio_plays", 0],
      ["2026-11-03", "b1", "lifetime_downloads", 30],
    ]);
    expect(metric(result, "lifetime_web_views", "2026-11-03")).toBe(400);
    expect(metric(result, "lifetime_web_book_opens", "2026-11-03")).toBe(12);
  });
});

describe("Gathered Type app collector: full export", () => {
  const env = { READER_APP_API_URL: "https://api.example.com", READER_APP_INSIGHTS_TOKEN: "secret" };
  const collectDays = async (days: unknown[], extra: Record<string, unknown> = {}) => {
    const { fetchImpl } = fakeFetch([["/api/analytics/insights", () => ({ days, ...extra })]]);
    return readerAppCollector.collect(context(fetchImpl, env));
  };
  const rows = (result: Awaited<ReturnType<typeof collectDays>>, dimension: string, metric: string) =>
    result.breakdowns
      .filter((row) => row.dimension === dimension && row.metric === metric)
      .map((row) => [row.key, row.value, row.label ?? null]);

  it("stores every event the backend counts, with zeros for the quiet ones", async () => {
    const events = {
      book_detail_viewed: 1,
      audio_play_started: 2,
      audio_play_ended: 3,
      audio_progress_reached: 4,
      audio_completed: 5,
      ebook_opened: 6,
      ebook_progress_reached: 7,
      ebook_completed: 8,
      book_download_started: 9,
      book_download_completed: 10,
      book_download_failed: 11,
      devotional_viewed: 12,
      devotional_engaged: 13,
      notification_opened: 14,
      search_performed: 15,
      search_result_opened: 16,
      bookmark_created: 17,
      purchase_link_opened: 18,
      some_future_event: 19,
      "Not A Metric": 20,
    };
    const result = await collectDays([
      { date: "2026-11-01", events, newInstallations: 4, audioResumes: 2, searchesWithoutResults: 3, activeInstallations7d: 50 },
      { date: "2026-11-02" },
    ]);

    const expected: Record<string, number> = {
      book_views: 1, audio_starts: 2, audio_sessions: 3, audio_progress_milestones: 4, audio_completions: 5,
      ebook_opens: 6, ebook_progress_milestones: 7, ebook_completions: 8, download_starts: 9, downloads: 10,
      download_failures: 11, devotional_views: 12, devotional_engagements: 13, notification_opens: 14, searches: 15,
      search_result_opens: 16, bookmarks: 17, purchase_clicks: 18, event_some_future_event: 19,
      new_installs: 4, audio_resumes: 2, searches_without_results: 3, active_installs_7d: 50,
    };
    for (const [name, value] of Object.entries(expected)) expect(metric(result, name, "2026-11-01"), name).toBe(value);
    expect(result.metrics.some((row) => row.metric.includes("Not A Metric") || row.metric.includes("not_a_metric"))).toBe(false);
    expect(metric(result, "download_failures", "2026-11-02")).toBe(0);
    // One value per metric and day, even though zeros are filled in first.
    const keys = result.metrics.map((row) => `${row.metric}|${row.day}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("keeps breakdowns by version, surface, media source, outcome, progress and devotional", async () => {
    const result = await collectDays([
      {
        date: "2026-11-01",
        appVersions: { "1.4.2": 20, "1.5.0": 5 },
        surfaces: { home: { book_detail_viewed: 30, audio_play_started: 4 }, search: { book_detail_viewed: 6 } },
        mediaSources: { streamed: { audio_play_started: 7 }, downloaded: { audio_play_started: 2 } },
        contentTypes: { book: { audio_play_started: 8 } },
        outcomes: { failed: { book_download_failed: 3 } },
        reasons: { network: { book_download_failed: 2 }, storage: { book_download_failed: 1 } },
        progress: { audio_progress_reached: { "25": 9, "50": 5 }, ebook_progress_reached: { "75": 1 } },
        devotionals: [{ id: "2026-11-01", views: 12, engagements: 3 }],
      },
    ]);

    expect(rows(result, "app_version", "active_installs")).toEqual([["1.4.2", 20, null], ["1.5.0", 5, null]]);
    expect(rows(result, "surface", "book_views")).toEqual([["home", 30, null], ["search", 6, null]]);
    expect(rows(result, "surface", "audio_starts")).toEqual([["home", 4, null]]);
    expect(rows(result, "media_source", "audio_starts")).toEqual([["streamed", 7, null], ["downloaded", 2, null]]);
    expect(rows(result, "content_type", "audio_starts")).toEqual([["book", 8, null]]);
    expect(rows(result, "outcome", "download_failures")).toEqual([["failed", 3, null]]);
    expect(rows(result, "reason", "download_failures")).toEqual([["network", 2, null], ["storage", 1, null]]);
    expect(rows(result, "progress", "audio_progress_milestones")).toEqual([["25", 9, "25%"], ["50", 5, "50%"]]);
    expect(rows(result, "progress", "ebook_progress_milestones")).toEqual([["75", 1, "75%"]]);
    expect(rows(result, "devotional", "devotional_views")).toEqual([["2026-11-01", 12, null]]);
    expect(rows(result, "devotional", "devotional_engagements")).toEqual([["2026-11-01", 3, null]]);
  });

  it("stores every counter of every book, falling back to the older top-books list", async () => {
    const result = await collectDays([
      {
        date: "2026-11-01",
        books: [
          {
            documentId: "b1", title: "Book One", views: 5, audioStarts: 4, audioCompletions: 3, ebookOpens: 2, ebookCompletions: 1,
            downloads: 6, purchaseClicks: 7, bookmarks: 8, listeningSeconds: 900,
          },
          { documentId: "b2", title: "Book Two", views: 1 },
        ],
        // Ignored once `books` is present.
        topBooks: [{ documentId: "old", title: "Old", views: 99 }],
      },
      { date: "2026-11-02", topBooks: [{ documentId: "b3", title: "Older shape", views: 2, audioStarts: 1 }] },
    ]);

    const bookRows = (name: string) => rows(result, "book", name);
    expect(bookRows("book_views")).toEqual([["b1", 5, "Book One"], ["b2", 1, "Book Two"], ["b3", 2, "Older shape"]]);
    expect(bookRows("audio_completions")).toEqual([["b1", 3, "Book One"]]);
    expect(bookRows("ebook_completions")).toEqual([["b1", 1, "Book One"]]);
    expect(bookRows("downloads")).toEqual([["b1", 6, "Book One"]]);
    expect(bookRows("purchase_clicks")).toEqual([["b1", 7, "Book One"]]);
    expect(bookRows("bookmarks")).toEqual([["b1", 8, "Book One"]]);
    expect(bookRows("listening_seconds")).toEqual([["b1", 900, "Book One"]]);
    expect(bookRows("audio_starts")).toEqual([["b1", 4, "Book One"], ["b3", 1, "Older shape"]]);
  });

  it("drops oversized labels and non-numeric values instead of storing them", async () => {
    const result = await collectDays([
      {
        date: "2026-11-01",
        appVersions: { ["v".repeat(101)]: 3, "1.0.0": "many", "1.1.0": 4 },
        surfaces: { home: { book_detail_viewed: "lots" } },
        devotionals: [{ id: "", views: 2 }],
      },
    ]);
    expect(rows(result, "app_version", "active_installs")).toEqual([["1.1.0", 4, null]]);
    expect(rows(result, "surface", "book_views")).toEqual([]);
    expect(rows(result, "devotional", "devotional_views")).toEqual([]);
  });

  it("still warns when an older backend reports it stopped at its event budget", async () => {
    const result = await collectDays([{ date: "2026-11-01", events: { book_detail_viewed: 1 } }], { truncated: true });
    expect(result.warnings).toEqual(["The app backend stopped at its event budget, so the most recent days are undercounted."]);
  });
});

describe("redact", () => {
  it("removes tokens from URLs before they reach a stored error", () => {
    expect(redact("https://graph.facebook.com/v25.0/1/insights?metric=x&access_token=EAAB123&since=1")).toBe(
      "https://graph.facebook.com/v25.0/1/insights?metric=x&access_token=[redacted]&since=1",
    );
  });
});
