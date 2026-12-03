import { createHmac } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { facebookCollector, nextPage } from "@/collectors/facebook";
import { assertHttps, redact, requestJson } from "@/collectors/http";
import { youtubeCollector } from "@/collectors/youtube";
import { safeDestination } from "@/app/login/destination";
import { safeEqual, strongSecret } from "@/lib/secure";

afterEach(() => vi.restoreAllMocks());

it("requires HTTPS off loopback and forbids redirects", async () => {
  expect(() => assertHttps("garbage")).toThrow();
  expect(() => assertHttps("http://localhost:3000")).not.toThrow();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}));
  await expect(requestJson(fetcher, "http://example.com")).rejects.toThrow("use https");
  expect(fetcher).not.toHaveBeenCalled();
  await requestJson(fetcher, "https://example.com");
  expect(fetcher).toHaveBeenCalledWith("https://example.com", expect.objectContaining({ redirect: "error" }));
});

it("redacts query parameters, JSON fields and authorization values", () => {
  expect(redact(String.raw`{"x-goog-api-key":"key","private_key":"quoted\"secret"} Bearer abc`))
    .toBe('{"x-goog-api-key":"[redacted]","private_key":"[redacted]"} Bearer [redacted]');
  expect(redact('access_token=secret&ok=1 {"client_secret":"secret"} Bearer abcdefgh appsecret_proof=proof'))
    .toBe('access_token=[redacted]&ok=1 {"client_secret":"[redacted]"} Bearer [redacted] appsecret_proof=[redacted]');
  expect(redact('x-gathered-type-insights=edge-secret {"X-Gathered-Type-Insights":"edge-secret"}'))
    .toBe('x-gathered-type-insights=[redacted] {"X-Gathered-Type-Insights":"[redacted]"}');
});

it("omits HTML error bodies even when the source does not mark them as HTML", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(" <!doctype html><p>Untrusted error page</p>", { status: 502 }));
  await expect(requestJson(fetcher, "https://example.com/export?token=secret")).rejects.toMatchObject({
    message: "https://example.com/export returned HTTP 502: an HTML error page",
    status: 502,
  });
});

it("redacts the edge token even when an error echoes it without a header name", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: "Invalid edge-secret" }, { status: 403 }));
  await expect(requestJson(fetcher, "https://example.com/export", {
    headers: { "X-Gathered-Type-Insights": "edge-secret" },
  })).rejects.toThrow('https://example.com/export returned HTTP 403: {"error":"Invalid [redacted]"}');
});

it("takes only same-origin Graph pagination and removes the token", () => {
  const api = "https://graph.facebook.com/v25.0";
  expect(nextPage(api + "/posts?after=1&access_token=secret", api)).toBe(api + "/posts?after=1");
  for (const url of ["http://graph.facebook.com/posts", "https://evil.example/posts", "garbage"]) {
    expect(nextPage(url, api)).toBeUndefined();
  }
});

const range = { from: "2026-01-01", to: "2026-01-02", now: new Date("2026-01-03") };

it("uses the request token for Meta proof and never sends a token in a URL", async () => {
  const userToken = "user-test-token";
  const pageToken = "page-test-token";
  const secret = "meta-test-secret";
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://graph.facebook.com");
    expect(url.href).not.toContain(userToken);
    expect(url.href).not.toContain(pageToken);
    const accounts = url.pathname.endsWith("/me/accounts");
    const token = accounts ? userToken : pageToken;
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${token}`);
    expect(url.searchParams.get("appsecret_proof")).toBe(createHmac("sha256", secret).update(token).digest("hex"));
    if (accounts) return Response.json({ data: [{ id: "123", access_token: pageToken }] });
    if (url.pathname.endsWith("/posts")) {
      const next = url.searchParams.has("after") ? "https://evil.example/posts" :
        `https://graph.facebook.com/v25.0/123/posts?after=1&access_token=${pageToken}&appsecret_proof=stale`;
      return Response.json({ data: [], paging: { next } });
    }
    return Response.json({ data: [] });
  });
  const result = await facebookCollector.collect({
    ...range, fetch: fetcher, env: { META_ACCESS_TOKEN: userToken, META_APP_SECRET: secret, META_PAGE_METRICS: "views=views" },
  });
  expect(result.warnings).toEqual([]);
  // Accounts, the one metric, views split by follower status, followers by country, reels, and two
  // pages of posts. Every one is checked above for the host, the header token and the proof.
  expect(fetcher).toHaveBeenCalledTimes(7);
});

it("puts the YouTube key in the header", async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    expect(String(input)).not.toContain("test-api-key");
    expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("test-api-key");
    return Response.json({ items: [] });
  });
  await youtubeCollector.collect({ ...range, fetch: fetcher, env: { YOUTUBE_API_KEY: "test-api-key", YOUTUBE_CHANNEL_IDS: "channel" } });
  expect(fetcher).toHaveBeenCalled();
});

it("compares secrets and rejects missing or short configuration", () => {
  expect(safeEqual("é", "é")).toBe(true);
  expect(safeEqual("ab", "ac")).toBe(false);
  expect(safeEqual("ab", "a")).toBe(false);
  expect(strongSecret(undefined)).toBeNull();
  expect(strongSecret("a".repeat(31))).toBeNull();
  expect(strongSecret("a".repeat(32))).toBe("a".repeat(32));
});

it("keeps sign-in navigation on the dashboard origin", () => {
  const origin = "https://insights.example";
  expect(safeDestination("/shop?q=1#top", origin)).toBe("/shop?q=1#top");
  for (const destination of ["//evil.example", "/\\evil.example", "/\t/evil.example", "/\n/evil.example", "https://evil.example", origin + "//evil.example", "/foo/..//evil.example"]) {
    expect(safeDestination(destination, origin)).toBe("/");
  }
});
