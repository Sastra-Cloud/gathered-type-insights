import { createHmac } from "node:crypto";
import { addDays } from "@/lib/dates";
import { idAllowlist } from "./allowlist";
import { bearer } from "./google-auth";
import { errorMessage, listEnv, requestJson } from "./http";
import { emptyCollected, type CollectContext, type Collected, type Collector } from "./types";

/** A Page Insights metric, and the period each of its daily values covers. */
interface MetricSpec {
  api: string;
  period: "day" | "week" | "days_28";
}

/**
 * Our metric name for each Page Insights metric. Meta retires these often (impressions and fans
 * went in November 2025), so each one is requested alone: a retired name costs one warning, not the run.
 * Override with META_PAGE_METRICS="views=page_media_view,reach_28d=page_total_media_view_unique:days_28".
 */
const DEFAULT_METRICS: Record<string, MetricSpec> = {
  views: { api: "page_media_view", period: "day" },
  reach: { api: "page_total_media_view_unique", period: "day" },
  // Unique people over the 7 or 28 days up to each day. A rolling count can't be rebuilt from daily ones.
  reach_7d: { api: "page_total_media_view_unique", period: "week" },
  reach_28d: { api: "page_total_media_view_unique", period: "days_28" },
  engagements: { api: "page_post_engagements", period: "day" },
  new_follows: { api: "page_daily_follows_unique", period: "day" },
  unfollows: { api: "page_daily_unfollows_unique", period: "day" },
  page_visits: { api: "page_views_total", period: "day" },
  // Plays of 3 seconds or more, and the total time videos were watched, in milliseconds.
  video_views: { api: "page_video_views", period: "day" },
  video_view_ms: { api: "page_video_view_time", period: "day" },
  // Plays of 30 seconds or more: watched, not scrolled past.
  video_views_30s: { api: "page_video_complete_views_30s", period: "day" },
};

/** Followers by country, each day's running total. It replaced the "fans" country metric in 2025. */
const FOLLOWER_COUNTRIES = "page_follows_country";

/** Reels read per Page and range, newest first, with each reel's lifetime plays. */
const MAX_REELS = 100;
const REELS_PER_REQUEST = 25;
/**
 * Meta answers a reels list it finds too big with HTTP 500 and "Please reduce the amount of data
 * you're asking for". The same request asks again for fewer at a time, down to this many.
 */
const MIN_REELS_PER_REQUEST = 3;
const MAX_REEL_REQUESTS = 40;

/** Meta's answer when a request would take it too long: a smaller one usually goes through. */
function tooMuchData(error: unknown) {
  return /reduce the amount of data/i.test(errorMessage(error));
}

interface Reels {
  data?: Array<{ id: string; description?: string; created_time?: string }>;
  paging?: { next?: string };
}

const PERIODS = new Set<MetricSpec["period"]>(["day", "week", "days_28"]);

/** Content views split by whether the viewer follows the Page. */
const FOLLOWER_SPLIT = { api: "page_media_view", breakdown: "is_from_followers" };

interface Page {
  id: string;
  name?: string;
  link?: string;
  access_token?: string;
  followers_count?: number;
  fan_count?: number;
}

interface InsightsValue {
  value?: number | Record<string, number>;
  end_time?: string;
  /** With `breakdown=is_from_followers`, which side the value counts: "1" for followers, "0" for everyone else. */
  is_from_followers?: unknown;
}

interface Insights {
  data?: Array<{ name: string; values?: InsightsValue[] }>;
}

interface Posts {
  data?: Array<{
    id: string;
    created_time?: string;
    message?: string;
    permalink_url?: string;
    insights?: { data?: Array<{ name?: string; values?: Array<{ value?: number | Record<string, number> }> }> };
  }>;
  paging?: { next?: string };
}

/**
 * With insights attached, Meta answers "reduce the amount of data" for 100 posts at once on a busy
 * Page. 25 is accepted; the request cap still covers about 1,500 posts per collected range.
 */
const POSTS_PER_REQUEST = 25;
const MAX_POST_REQUESTS = 60;

/** Lifetime insights read with each post. */
const POST_ACTIVITY = ["post_reactions_by_type_total", "post_activity_by_action_type"];
/** Newer than the activity metrics, so a request that refuses them is retried without them. */
const POST_VIEWS: Record<string, string> = { views: "post_media_view", reach: "post_total_media_view_unique" };

type Post = NonNullable<Posts["data"]>[number];

function postValue(post: Post, name: string) {
  return post.insights?.data?.find((entry) => entry.name === name)?.values?.[0]?.value;
}

function postInsight(post: Post, name: string): Record<string, number> {
  const value = postValue(post, name);
  return value && typeof value === "object" ? value : {};
}

/**
 * Reactions, comments and shares on one post. Reaction and comment counts read straight off the
 * post need a permission that also covers visitors' own content, so these come from the post's
 * insights instead, which the read-only insights permission covers.
 */
function postActivity(post: Post) {
  const total = (values: Record<string, number>) => Object.values(values).reduce((sum, value) => sum + (Number(value) || 0), 0);
  const activity = postInsight(post, "post_activity_by_action_type");
  const reactions = total(postInsight(post, "post_reactions_by_type_total")) || Number(activity.like) || 0;
  return { reactions, comments: Number(activity.comment) || 0, shares: Number(activity.share) || 0 };
}

/** Whether a breakdown tag means followers: Meta sends "1" or "0", and "true" or "false" in places. */
function followerTag(tag: unknown) {
  const text = String(tag).trim().toLowerCase();
  if (text === "1" || text === "true") return true;
  if (text === "0" || text === "false") return false;
  return undefined;
}

/**
 * Views from followers and from everyone else in one value of `page_media_view` split by
 * `is_from_followers`. Meta sends a separate value for each side of each day, tagged
 * `is_from_followers: "1"` or `"0"`, and leaves out a side with no views. A map of both sides in one
 * value is also read, with any key naming true or false. Undefined when the value isn't split.
 */
export function followerSplit(entry: { value?: unknown; is_from_followers?: unknown }) {
  if (entry.is_from_followers !== undefined) {
    const followers = followerTag(entry.is_from_followers);
    const count = Number(entry.value);
    if (followers === undefined || typeof entry.value === "object" || !Number.isFinite(count)) return undefined;
    return followers ? { followers: count, others: 0 } : { followers: 0, others: count };
  }
  const value = entry.value;
  if (!value || typeof value !== "object") return undefined;
  let followers = 0;
  let others = 0;
  let found = false;
  for (const [key, amount] of Object.entries(value as Record<string, unknown>)) {
    const name = key.toLowerCase();
    const count = Number(amount);
    if (!Number.isFinite(count)) continue;
    if (/false|non/.test(name)) others += count;
    else if (/true/.test(name)) followers += count;
    else continue;
    found = true;
  }
  return found ? { followers, others } : undefined;
}

function parseMetricMap(value: string | undefined): Record<string, MetricSpec> {
  const specs = listEnv(value).flatMap((pair) => {
    const [name, target, ...rest] = pair.split("=").map((part) => part.trim());
    if (!name || !target || rest.length) return [];
    const [api, period = "day"] = target.split(":").map((part) => part.trim());
    return api && PERIODS.has(period as MetricSpec["period"]) ? [[name, { api, period: period as MetricSpec["period"] }] as const] : [];
  });
  return specs.length ? Object.fromEntries(specs) : DEFAULT_METRICS;
}

function unixSeconds(day: string) {
  return String(Math.floor(new Date(`${day}T00:00:00Z`).getTime() / 1000));
}

/** A daily value is stamped with the end of its day, in Pacific time: the day it covers is the one before. */
function insightDay(endTime: string) {
  return addDays(new Date(endTime).toISOString().slice(0, 10), -1);
}

/**
 * The next page of results, only if it is on the Graph API itself. The link comes from the
 * response, so it is not trusted to name another host, and the token it embeds is dropped.
 */
export function nextPage(next: string | undefined, api: string) {
  if (!next) return undefined;
  try {
    const url = new URL(next);
    if (url.origin !== new URL(api).origin) return undefined;
    url.searchParams.delete("access_token");
    return url.href;
  } catch {
    return undefined;
  }
}

function graphRequest<T>(context: CollectContext, requestUrl: string, token: string) {
  const url = new URL(requestUrl);
  url.searchParams.delete("appsecret_proof");
  const secret = context.env.META_APP_SECRET?.trim();
  if (secret) url.searchParams.set("appsecret_proof", createHmac("sha256", secret).update(token).digest("hex"));
  return requestJson<T>(context.fetch, url.href, { headers: bearer(token) });
}

/** Every post published in the range, following Meta's paging only on the Graph API host. */
async function readPosts(context: CollectContext, api: string, first: string, token: string) {
  const posts: Post[] = [];
  let url: string | undefined = first;
  for (let pageCount = 0; url && pageCount < MAX_POST_REQUESTS; pageCount += 1) {
    const response: Posts = await graphRequest<Posts>(context, url, token);
    posts.push(...(response.data ?? []));
    url = nextPage(response.paging?.next, api);
  }
  return posts;
}

async function collectPage(context: CollectContext, result: Collected, api: string, page: Page, token: string) {
  const source = "facebook" as const;
  const externalId = page.id;
  const name = page.name ?? page.id;
  result.properties.push({ source, externalId, name: page.name || page.id, url: page.link ?? `https://www.facebook.com/${page.id}` });

  const snapshotDay = context.now.toISOString().slice(0, 10);
  const followers = page.followers_count ?? page.fan_count;
  if (typeof followers === "number") result.metrics.push({ source, externalId, metric: "followers_total", day: snapshotDay, value: followers });

  // The token goes in a header, so it never appears in a URL that a log could keep.
  // `until` is exclusive of the last day's closing stamp, so ask one day past the range.
  const window = `since=${unixSeconds(context.from)}&until=${unixSeconds(addDays(context.to, 2))}`;
  const inRange = (day: string) => day >= context.from && day <= context.to;
  for (const [metric, spec] of Object.entries(parseMetricMap(context.env.META_PAGE_METRICS))) {
    try {
      const insights = await graphRequest<Insights>(
        context,
        `${api}/${page.id}/insights?metric=${encodeURIComponent(spec.api)}&period=${spec.period}&${window}`,
        token,
      );
      for (const value of insights.data?.[0]?.values ?? []) {
        if (!value.end_time || typeof value.value !== "number") continue;
        const day = insightDay(value.end_time);
        if (!inRange(day)) continue;
        result.metrics.push({ source, externalId, metric, day, value: value.value });
      }
    } catch (error) {
      result.warnings.push(`${name}: metric ${spec.api}${spec.period === "day" ? "" : ` (${spec.period})`} failed: ${errorMessage(error)}`);
    }
  }

  try {
    const insights = await graphRequest<Insights>(
      context,
      `${api}/${page.id}/insights?metric=${FOLLOWER_SPLIT.api}&breakdown=${FOLLOWER_SPLIT.breakdown}&period=day&${window}`,
      token,
    );
    const values = insights.data?.[0]?.values ?? [];
    let split = false;
    // Each side of a day comes as its own value, so the two are added up per day.
    const days = new Map<string, { followers: number; others: number }>();
    for (const value of values) {
      const parts = followerSplit(value);
      if (!value.end_time || !parts) continue;
      split = true;
      const day = insightDay(value.end_time);
      if (!inRange(day)) continue;
      const sum = days.get(day) ?? { followers: 0, others: 0 };
      days.set(day, { followers: sum.followers + parts.followers, others: sum.others + parts.others });
    }
    for (const [day, parts] of days) {
      result.metrics.push({ source, externalId, metric: "views_followers", day, value: parts.followers });
      result.metrics.push({ source, externalId, metric: "views_non_followers", day, value: parts.others });
    }
    if (values.length && !split) result.warnings.push(`${name}: ${FOLLOWER_SPLIT.api} came back without the ${FOLLOWER_SPLIT.breakdown} split`);
  } catch (error) {
    result.warnings.push(`${name}: views by ${FOLLOWER_SPLIT.breakdown} failed: ${errorMessage(error)}`);
  }

  try {
    const insights = await graphRequest<Insights>(context, `${api}/${page.id}/insights?metric=${FOLLOWER_COUNTRIES}&${window}`, token);
    for (const value of insights.data?.[0]?.values ?? []) {
      if (!value.end_time || !value.value || typeof value.value !== "object") continue;
      const day = insightDay(value.end_time);
      if (!inRange(day)) continue;
      for (const [country, count] of Object.entries(value.value)) {
        if (Number(count) > 0) result.breakdowns.push({ source, externalId, dimension: "follower_country", metric: "followers", day, key: country, value: Number(count) });
      }
    }
  } catch (error) {
    result.warnings.push(`${name}: followers by country failed: ${errorMessage(error)}`);
  }

  // Reels, like posts, keep their lifetime plays on the day they were posted.
  try {
    const reels: NonNullable<Reels["data"]> = [];
    let limit = REELS_PER_REQUEST;
    let listed = 0;
    let url: string | undefined = `${api}/${page.id}/video_reels?fields=id,description,created_time&limit=${limit}`;
    for (let requests = 0; url && requests < MAX_REEL_REQUESTS && listed < MAX_REELS; requests += 1) {
      let response: Reels;
      try {
        response = await graphRequest<Reels>(context, url, token);
      } catch (error) {
        if (!tooMuchData(error) || limit <= MIN_REELS_PER_REQUEST) throw error;
        // Ask the same page again for fewer reels; the next-page links keep the smaller size.
        limit = Math.max(MIN_REELS_PER_REQUEST, Math.floor(limit / 2));
        const smaller: URL = new URL(url);
        smaller.searchParams.set("limit", String(limit));
        url = smaller.href;
        continue;
      }
      const batch = response.data ?? [];
      listed += batch.length;
      reels.push(...batch.filter((reel) => reel.created_time && inRange(new Date(reel.created_time).toISOString().slice(0, 10))));
      // Newest first: once a page reaches back before the range, the rest is older still.
      if (batch.some((reel) => reel.created_time && new Date(reel.created_time).toISOString().slice(0, 10) < context.from)) break;
      url = nextPage(response.paging?.next, api);
    }
    // One reel Meta won't answer for doesn't cost the others their plays.
    const failed: string[] = [];
    const wanted = reels.slice(0, MAX_REELS);
    for (const reel of wanted) {
      let insights: Insights;
      try {
        insights = await graphRequest<Insights>(context, `${api}/${reel.id}/video_insights?metric=blue_reels_play_count`, token);
      } catch (error) {
        failed.push(errorMessage(error));
        continue;
      }
      const plays = insights.data?.[0]?.values?.[0]?.value;
      if (typeof plays !== "number") continue;
      result.breakdowns.push({
        source,
        externalId,
        dimension: "reel",
        metric: "plays",
        day: new Date(reel.created_time!).toISOString().slice(0, 10),
        key: reel.id,
        label: reel.description?.replace(/\s+/g, " ").trim().slice(0, 140) || "(no text)",
        value: plays,
      });
    }
    if (failed.length) result.warnings.push(`${name}: plays failed for ${failed.length} of ${wanted.length} reels: ${failed[0]}`);
  } catch (error) {
    result.warnings.push(`${name}: reels failed: ${errorMessage(error)}`);
  }

  const postsUrl = (metrics: string[]) => {
    const fields = `id,created_time,message,permalink_url,insights.metric(${metrics.join(",")})`;
    return `${api}/${page.id}/posts?fields=${encodeURIComponent(fields)}&since=${unixSeconds(context.from)}&until=${unixSeconds(addDays(context.to, 1))}&limit=${POSTS_PER_REQUEST}`;
  };
  let posts: Post[] = [];
  try {
    posts = await readPosts(context, api, postsUrl([...POST_ACTIVITY, ...Object.values(POST_VIEWS)]), token);
  } catch (error) {
    result.warnings.push(`${name}: post views failed, so posts were read without them: ${errorMessage(error)}`);
    try {
      posts = await readPosts(context, api, postsUrl(POST_ACTIVITY), token);
    } catch (retryError) {
      result.warnings.push(`${name}: posts failed: ${errorMessage(retryError)}`);
    }
  }

  for (const post of posts) {
    if (!post.created_time) continue;
    const row = {
      source,
      externalId,
      dimension: "post",
      day: new Date(post.created_time).toISOString().slice(0, 10),
      key: post.permalink_url ?? post.id,
      label: post.message?.replace(/\s+/g, " ").trim().slice(0, 140) || "(no text)",
    };
    const { reactions, comments, shares } = postActivity(post);
    const values: Record<string, number | undefined> = { engagements: reactions + comments + shares, reactions, comments, shares };
    for (const [metric, apiMetric] of Object.entries(POST_VIEWS)) {
      const value = postValue(post, apiMetric);
      if (typeof value === "number") values[metric] = value;
    }
    for (const [metric, value] of Object.entries(values)) {
      if (value !== undefined) result.breakdowns.push({ ...row, metric, value });
    }
  }
}

export const facebookCollector: Collector = {
  source: "facebook",
  label: "Facebook Pages",
  requires: ["META_ACCESS_TOKEN"],
  configured: (env) => Boolean(env.META_ACCESS_TOKEN?.trim() || env.META_PAGE_TOKENS?.trim()),
  maxHistoryDays: 720,
  maxRangeDays: 85,

  async collect(context) {
    const result = emptyCollected();
    const { env } = context;
    const api = `https://graph.facebook.com/${env.META_GRAPH_VERSION || "v25.0"}`;
    const pageFields = "id,name,link,followers_count,fan_count";
    const pages: Array<{ page: Page; token: string }> = [];

    if (env.META_ACCESS_TOKEN?.trim()) {
      const token = env.META_ACCESS_TOKEN.trim();
      const accounts = await graphRequest<{ data?: Page[] }>(
        context,
        `${api}/me/accounts?fields=${pageFields},access_token&limit=100`,
        token,
      );
      for (const page of accounts.data ?? []) if (page.access_token) pages.push({ page, token: page.access_token });
      if (!accounts.data?.length) result.warnings.push("The Meta token manages no Facebook Page.");
    }
    for (const token of listEnv(env.META_PAGE_TOKENS)) {
      try {
        const page = await graphRequest<Page>(context, `${api}/me?fields=${pageFields}`, token);
        if (!pages.some((entry) => entry.page.id === page.id)) pages.push({ page, token });
      } catch (error) {
        result.warnings.push(`Page token: ${errorMessage(error)}`);
      }
    }

    // A token can manage Pages that have nothing to do with this dashboard: META_PAGE_IDS names the ones to keep.
    const wanted = idAllowlist(env.META_PAGE_IDS);
    for (const { page, token } of pages) {
      if (wanted && !wanted.has(page.id)) continue;
      await collectPage(context, result, api, page, token);
    }
    return result;
  },
};
