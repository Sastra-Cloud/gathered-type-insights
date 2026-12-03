import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { idAllowlist, siteAllowed, siteAllowlist } from "@/collectors/allowlist";
import { cloudflareCollector } from "@/collectors/cloudflare";
import { facebookCollector } from "@/collectors/facebook";
import { ga4Collector } from "@/collectors/ga4";
import { readerAppCollector } from "@/collectors/reader-app";
import { searchConsoleCollector } from "@/collectors/search-console";
import type { CollectContext } from "@/collectors/types";
import { youtubeCollector } from "@/collectors/youtube";

type Handler = (url: URL, init?: RequestInit) => unknown;

function fakeFetch(routes: Array<[string | RegExp, Handler]>) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.href, headers: (init?.headers ?? {}) as Record<string, string> });
    const route = routes.find(([pattern]) => (typeof pattern === "string" ? url.href.includes(pattern) : pattern.test(url.href)));
    if (!route) return new Response(JSON.stringify({ error: `no route for ${url.href}` }), { status: 404 });
    return new Response(JSON.stringify(route[1](url, init)), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function context(fetchImpl: typeof fetch, env: Record<string, string>): CollectContext {
  return { from: "2026-11-01", to: "2026-11-02", env, fetch: fetchImpl, now: new Date("2026-11-03T04:00:00Z") };
}

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const serviceAccount = JSON.stringify({
  client_email: "insights@example.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
});
const googleToken: [string, Handler] = ["oauth2.googleapis.com/token", () => ({ access_token: "token-123" })];
const SITES = "press.example.org, reader.example.org, https://www.library.example.org/";

describe("site allowlist", () => {
  it("matches hosts exactly, ignoring www and the form the address arrives in", () => {
    const allowed = siteAllowlist({ INSIGHTS_SITES: SITES });
    expect(siteAllowed(allowed, "https://press.example.org")).toBe(true);
    expect(siteAllowed(allowed, "https://www.press.example.org/books")).toBe(true);
    expect(siteAllowed(allowed, "sc-domain:reader.example.org")).toBe(true);
    expect(siteAllowed(allowed, "library.example.org")).toBe(true);
    // A subdomain is a different site unless it is listed, and look-alikes never match.
    expect(siteAllowed(allowed, "https://planner.press.example.org")).toBe(false);
    expect(siteAllowed(allowed, "https://notpress.example.org")).toBe(false);
    expect(siteAllowed(allowed, "https://press.example.org.evil.example")).toBe(false);
    expect(siteAllowed(allowed, null)).toBe(false);
  });

  it("allows everything when the setting is empty", () => {
    expect(siteAllowlist({})).toBeNull();
    expect(siteAllowlist({ INSIGHTS_SITES: " , " })).toBeNull();
    expect(siteAllowed(null, "https://anything.example")).toBe(true);
    expect(idAllowlist("")).toBeNull();
    expect([...(idAllowlist("1, 2\n3") ?? [])]).toEqual(["1", "2", "3"]);
  });
});

describe("collectors leave out what is not on the list", () => {
  it("GA4 collects only properties whose website is listed, or whose ID is named, and never queries the others", async () => {
    const streams: Record<string, string | null> = { "1": "https://press.example.org", "2": "https://unrelated-business.example", "3": null, "4": "https://www.reader.example.org" };
    const { fetchImpl, calls } = fakeFetch([
      googleToken,
      ["/accountSummaries", () => ({ accountSummaries: [{ propertySummaries: Object.keys(streams).map((id) => ({ property: `properties/${id}`, displayName: `Property ${id}` })) }] })],
      [/properties\/(\d+)\/dataStreams/, (url) => {
        const uri = streams[/properties\/(\d+)\//.exec(url.href)![1]];
        return { dataStreams: uri ? [{ webStreamData: { defaultUri: uri } }] : [{}] };
      }],
      [":runReport", () => ({ rows: [] })],
    ]);

    const result = await ga4Collector.collect(context(fetchImpl, { GOOGLE_SERVICE_ACCOUNT_JSON: serviceAccount, INSIGHTS_SITES: SITES, GA4_PROPERTY_IDS: "3" }));

    expect(result.properties.map((property) => property.externalId)).toEqual(["1", "3", "4"]);
    expect(calls.some((call) => call.url.includes("properties/2:runReport"))).toBe(false);
    expect(result.warnings).toEqual([]);
  });

  it("GA4 collects everything visible when no list is set", async () => {
    const { fetchImpl } = fakeFetch([
      googleToken,
      ["/accountSummaries", () => ({ accountSummaries: [{ propertySummaries: [{ property: "properties/1", displayName: "A" }, { property: "properties/2", displayName: "B" }] }] })],
      ["/dataStreams", () => ({})],
      [":runReport", () => ({ rows: [] })],
    ]);
    const result = await ga4Collector.collect(context(fetchImpl, { GOOGLE_SERVICE_ACCOUNT_JSON: serviceAccount }));
    expect(result.properties).toHaveLength(2);
  });

  it("Search Console skips sites that are not listed", async () => {
    const { fetchImpl, calls } = fakeFetch([
      googleToken,
      [/\/sites$/, () => ({ siteEntry: [{ siteUrl: "sc-domain:press.example.org", permissionLevel: "siteOwner" }, { siteUrl: "https://unrelated-business.example/", permissionLevel: "siteOwner" }, { siteUrl: "https://www.reader.example.org/", permissionLevel: "siteFullUser" }] })],
      ["/searchAnalytics/query", () => ({ rows: [] })],
    ]);

    const result = await searchConsoleCollector.collect(context(fetchImpl, { GOOGLE_SERVICE_ACCOUNT_JSON: serviceAccount, INSIGHTS_SITES: SITES }));

    expect(result.properties.map((property) => property.name)).toEqual(["press.example.org", "www.reader.example.org"]);
    expect(calls.some((call) => call.url.includes("unrelated-business"))).toBe(false);
  });

  it("Cloudflare keeps listed zones and any zone pinned by ID", async () => {
    const { fetchImpl, calls } = fakeFetch([
      ["/zones", () => ({ result: [{ id: "z1", name: "press.example.org" }, { id: "z2", name: "unrelated-business.example" }, { id: "z3", name: "other-ministry.example" }] })],
      ["/graphql", () => ({ data: { viewer: { zones: [{ httpRequests1dGroups: [] }] } } })],
    ]);

    const result = await cloudflareCollector.collect(context(fetchImpl, { CLOUDFLARE_API_TOKEN: "cf", INSIGHTS_SITES: SITES }));

    expect(result.properties.map((property) => property.name)).toEqual(["press.example.org"]);
    expect(calls.filter((call) => call.url.includes("/graphql"))).toHaveLength(1);
  });

  it("Facebook collects only the Pages named in META_PAGE_IDS", async () => {
    const { fetchImpl, calls } = fakeFetch([
      ["/me/accounts", () => ({ data: [{ id: "11", name: "Gathered Type", access_token: "t11" }, { id: "22", name: "Unrelated Page", access_token: "t22" }] })],
      ["/insights", () => ({ data: [] })],
      ["/posts", () => ({ data: [] })],
    ]);

    const result = await facebookCollector.collect(context(fetchImpl, { META_ACCESS_TOKEN: "user", META_PAGE_IDS: "11" }));

    expect(result.properties.map((property) => property.name)).toEqual(["Gathered Type"]);
    expect(calls.some((call) => call.url.includes("/22/"))).toBe(false);
  });

  it("YouTube collects only the owned channels named in YOUTUBE_CHANNEL_IDS", async () => {
    const { fetchImpl, calls } = fakeFetch([
      googleToken,
      ["/channels", () => ({ items: [{ id: "UCkeep", snippet: { title: "Gathered Type" }, statistics: { viewCount: "1" } }, { id: "UCother", snippet: { title: "Personal" }, statistics: { viewCount: "1" } }] })],
      ["youtubeanalytics.googleapis.com", () => ({ rows: [] })],
      ["/videos", () => ({ items: [] })],
    ]);

    const result = await youtubeCollector.collect(
      context(fetchImpl, { YOUTUBE_CLIENT_ID: "id", YOUTUBE_CLIENT_SECRET: "secret", YOUTUBE_REFRESH_TOKEN: "refresh", YOUTUBE_CHANNEL_IDS: "UCkeep" }),
    );

    expect(result.properties.map((property) => property.externalId)).toEqual(["UCkeep"]);
    expect(calls.some((call) => call.url.includes("UCother"))).toBe(false);
  });
});

describe("the app collector's edge token", () => {
  const env = { READER_APP_API_URL: "https://appdata.example.com", READER_APP_INSIGHTS_TOKEN: "bearer-secret" };

  it("is sent as its own header when configured, alongside the bearer token", async () => {
    const { fetchImpl, calls } = fakeFetch([["/api/analytics/insights", () => ({ days: [] })]]);
    await readerAppCollector.collect(context(fetchImpl, { ...env, READER_APP_EDGE_TOKEN: "edge-secret" }));
    expect(calls[0].headers).toMatchObject({ authorization: "Bearer bearer-secret", "x-gathered-type-insights": "edge-secret" });
    expect(calls[0].url).not.toContain("secret");
  });

  it("is left out when not configured", async () => {
    const { fetchImpl, calls } = fakeFetch([["/api/analytics/insights", () => ({ days: [] })]]);
    await readerAppCollector.collect(context(fetchImpl, env));
    expect(calls[0].headers).not.toHaveProperty("x-gathered-type-insights");
  });
});
