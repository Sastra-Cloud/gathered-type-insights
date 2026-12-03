import { addDays, eachDay } from "@/lib/dates";
import { idAllowlist } from "./allowlist";
import { bearer, refreshAccessToken } from "./google-auth";
import { errorMessage, listEnv, requestJson } from "./http";
import { emptyCollected, type CollectContext, type Collected, type Collector } from "./types";

const DATA = "https://www.googleapis.com/youtube/v3";
const ANALYTICS = "https://youtubeanalytics.googleapis.com/v2/reports";

const DAILY_METRICS: Record<string, string> = {
  views: "views",
  estimatedMinutesWatched: "watch_minutes",
  subscribersGained: "subscribers_gained",
  subscribersLost: "subscribers_lost",
  likes: "likes",
  comments: "comments",
  shares: "shares",
};

/** The per-video report takes one request per day, so only recent days get it. */
const VIDEO_BREAKDOWN_DAYS = 35;
/** Countries can't be broken down by day either, so they take one request per day for about a year. */
const COUNTRY_BREAKDOWN_DAYS = 400;

/**
 * Views and minutes split by who watched and what they watched: subscribers or not, and Shorts,
 * regular videos or live streams. YouTube's time-based reports allow each with `day`.
 */
const SPLITS = [
  { dimension: "subscribed_status", apiDimension: "subscribedStatus" },
  { dimension: "content_type", apiDimension: "creatorContentType" },
];

interface Channels {
  items?: Array<{
    id: string;
    snippet?: { title?: string; customUrl?: string };
    statistics?: { viewCount?: string; subscriberCount?: string; videoCount?: string; hiddenSubscriberCount?: boolean };
  }>;
}

interface AnalyticsReport {
  columnHeaders?: Array<{ name: string }>;
  rows?: Array<Array<string | number>>;
}

interface Videos {
  items?: Array<{ id: string; snippet?: { title?: string } }>;
}

function recordChannel(result: Collected, channel: NonNullable<Channels["items"]>[number], day: string) {
  const source = "youtube" as const;
  const externalId = channel.id;
  const handle = channel.snippet?.customUrl;
  result.properties.push({
    source,
    externalId,
    name: channel.snippet?.title || channel.id,
    url: handle ? `https://www.youtube.com/${handle}` : `https://www.youtube.com/channel/${channel.id}`,
  });
  const stats = channel.statistics ?? {};
  const totals: Array<[string, string | undefined]> = [
    ["views_total", stats.viewCount],
    ["videos_total", stats.videoCount],
    ["subscribers_total", stats.hiddenSubscriberCount ? undefined : stats.subscriberCount],
  ];
  for (const [metric, raw] of totals) {
    const value = Number(raw);
    if (raw !== undefined && Number.isFinite(value)) result.metrics.push({ source, externalId, metric, day, value });
  }
}

async function collectOwnedChannel(context: CollectContext, result: Collected, headers: Record<string, string>, channelId: string, name: string) {
  const source = "youtube" as const;
  const report = (params: Record<string, string>) =>
    requestJson<AnalyticsReport>(context.fetch, `${ANALYTICS}?${new URLSearchParams({ ids: `channel==${channelId}`, ...params })}`, {
      headers,
    });

  const apiMetrics = Object.keys(DAILY_METRICS);
  const daily = await report({
    startDate: context.from,
    endDate: context.to,
    metrics: apiMetrics.join(","),
    dimensions: "day",
    sort: "day",
  });
  const columns = (daily.columnHeaders ?? []).map((header) => header.name);
  for (const row of daily.rows ?? []) {
    const day = String(row[columns.indexOf("day")]);
    // A day with nothing at all, such as before the channel existed, is left out so a long backfill
    // doesn't push "All time" back to years of zeros. Sums are unchanged.
    if (apiMetrics.every((apiMetric) => !Number(row[columns.indexOf(apiMetric)]))) continue;
    for (const apiMetric of apiMetrics) {
      const value = Number(row[columns.indexOf(apiMetric)]);
      if (Number.isFinite(value)) result.metrics.push({ source, externalId: channelId, metric: DAILY_METRICS[apiMetric], day, value });
    }
  }

  const sources = await report({
    startDate: context.from,
    endDate: context.to,
    metrics: "views",
    dimensions: "day,insightTrafficSourceType",
    sort: "day",
  });
  for (const row of sources.rows ?? []) {
    const [day, key, views] = row;
    result.breakdowns.push({
      source,
      externalId: channelId,
      dimension: "traffic_source",
      metric: "views",
      day: String(day),
      key: String(key),
      value: Number(views) || 0,
    });
  }

  // Newer reports are asked one by one, so a refusal costs a warning, not the daily figures.
  const optional = async (what: string, read: () => Promise<void>) => {
    try {
      await read();
    } catch (error) {
      result.warnings.push(`${name}: ${what} failed: ${errorMessage(error)}`);
    }
  };
  const breakdown = (dimension: string, metric: string, day: string, key: string, value: unknown) => {
    const number = Number(value);
    if (number) result.breakdowns.push({ source, externalId: channelId, dimension, metric, day, key, value: number });
  };

  // Views past the first frame or started by a tap, which leaves out scrolling past a Short.
  await optional("engaged views", async () => {
    const engaged = await report({ startDate: context.from, endDate: context.to, metrics: "engagedViews", dimensions: "day", sort: "day" });
    const names = (engaged.columnHeaders ?? []).map((header) => header.name);
    for (const row of engaged.rows ?? []) {
      const value = Number(row[names.indexOf("engagedViews")]);
      if (value) result.metrics.push({ source, externalId: channelId, metric: "engaged_views", day: String(row[names.indexOf("day")]), value });
    }
  });

  for (const split of SPLITS) {
    await optional(`views by ${split.apiDimension}`, async () => {
      const rows = await report({ startDate: context.from, endDate: context.to, metrics: "views,estimatedMinutesWatched", dimensions: `day,${split.apiDimension}`, sort: "day" });
      for (const [day, key, views, minutes] of rows.rows ?? []) {
        breakdown(split.dimension, "views", String(day), String(key), views);
        breakdown(split.dimension, "watch_minutes", String(day), String(key), minutes);
      }
    });
  }

  const countryFrom = addDays(context.to, -(COUNTRY_BREAKDOWN_DAYS - 1));
  const countryDays = countryFrom > context.to ? [] : eachDay(countryFrom > context.from ? countryFrom : context.from, context.to);
  await optional("views by country", async () => {
    for (const day of countryDays) {
      const rows = await report({ startDate: day, endDate: day, metrics: "views,estimatedMinutesWatched", dimensions: "country" });
      for (const [country, views, minutes] of rows.rows ?? []) {
        breakdown("country", "views", day, String(country), views);
        breakdown("country", "watch_minutes", day, String(country), minutes);
      }
    }
  });

  const videoFrom = addDays(context.to, -(VIDEO_BREAKDOWN_DAYS - 1));
  const videoDays = eachDay(videoFrom > context.from ? videoFrom : context.from, context.to);
  const perVideo: Array<{ day: string; videoId: string; views: number }> = [];
  for (const day of videoDays) {
    const top = await report({ startDate: day, endDate: day, metrics: "views", dimensions: "video", sort: "-views", maxResults: "25" });
    for (const row of top.rows ?? []) perVideo.push({ day, videoId: String(row[0]), views: Number(row[1]) || 0 });
  }

  const titles = new Map<string, string>();
  const ids = [...new Set(perVideo.map((row) => row.videoId))];
  for (let index = 0; index < ids.length; index += 50) {
    const batch = ids.slice(index, index + 50);
    const videos = await requestJson<Videos>(context.fetch, `${DATA}/videos?part=snippet&id=${batch.join(",")}&maxResults=50`, { headers });
    for (const video of videos.items ?? []) if (video.snippet?.title) titles.set(video.id, video.snippet.title);
  }
  for (const row of perVideo) {
    result.breakdowns.push({
      source,
      externalId: channelId,
      dimension: "video",
      metric: "views",
      day: row.day,
      key: row.videoId,
      label: titles.get(row.videoId) ?? null,
      value: row.views,
    });
  }
}

export const youtubeCollector: Collector = {
  source: "youtube",
  label: "YouTube",
  requires: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REFRESH_TOKEN"],
  configured: (env) =>
    Boolean(env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET && env.YOUTUBE_REFRESH_TOKEN) ||
    Boolean(env.YOUTUBE_API_KEY && env.YOUTUBE_CHANNEL_IDS),
  // YouTube Analytics reports every day since the channel was created.
  maxHistoryDays: 3650,
  maxRangeDays: 120,

  async collect(context) {
    const result = emptyCollected();
    const { env } = context;
    const snapshotDay = context.now.toISOString().slice(0, 10);
    const seen = new Set<string>();
    const wanted = idAllowlist(env.YOUTUBE_CHANNEL_IDS);

    // One refresh token per Google login; a brand account needs its own.
    for (const refreshToken of listEnv(env.YOUTUBE_REFRESH_TOKEN)) {
      if (!env.YOUTUBE_CLIENT_ID || !env.YOUTUBE_CLIENT_SECRET) break;
      try {
        const token = await refreshAccessToken(context.fetch, {
          clientId: env.YOUTUBE_CLIENT_ID,
          clientSecret: env.YOUTUBE_CLIENT_SECRET,
          refreshToken,
        });
        const headers = bearer(token);
        const channels = await requestJson<Channels>(context.fetch, `${DATA}/channels?part=snippet,statistics&mine=true&maxResults=50`, { headers });
        for (const channel of channels.items ?? []) {
          // A login can own channels this dashboard should not show: YOUTUBE_CHANNEL_IDS names the ones to keep.
          if (wanted && !wanted.has(channel.id)) continue;
          if (seen.has(channel.id)) continue;
          seen.add(channel.id);
          recordChannel(result, channel, snapshotDay);
          try {
            await collectOwnedChannel(context, result, headers, channel.id, channel.snippet?.title ?? channel.id);
          } catch (error) {
            result.warnings.push(`${channel.snippet?.title ?? channel.id}: ${errorMessage(error)}`);
          }
        }
      } catch (error) {
        result.warnings.push(`YouTube login: ${errorMessage(error)}`);
      }
    }

    // Public counts only: no watch time or traffic sources without the owner's consent.
    const publicIds = listEnv(env.YOUTUBE_CHANNEL_IDS).filter((id) => !seen.has(id));
    if (env.YOUTUBE_API_KEY && publicIds.length) {
      const channels = await requestJson<Channels>(
        context.fetch,
        `${DATA}/channels?part=snippet,statistics&id=${publicIds.map(encodeURIComponent).join(",")}&maxResults=50`,
        // In a header, so the key never appears in a URL.
        { headers: { "x-goog-api-key": env.YOUTUBE_API_KEY } },
      );
      for (const channel of channels.items ?? []) recordChannel(result, channel, snapshotDay);
    }
    return result;
  },
};
