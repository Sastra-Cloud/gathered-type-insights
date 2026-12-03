import { bearer } from "./google-auth";
import { collectEbookDownloads } from "./ebook-downloads";
import { HttpError, requestJson } from "./http";
import { emptyCollected, type Collector } from "./types";

/** Our metric name for each app event the Strapi backend records. */
export const EVENT_METRICS: Record<string, string> = {
  book_detail_viewed: "book_views",
  audio_play_started: "audio_starts",
  audio_play_ended: "audio_sessions",
  audio_progress_reached: "audio_progress_milestones",
  audio_completed: "audio_completions",
  ebook_opened: "ebook_opens",
  ebook_progress_reached: "ebook_progress_milestones",
  ebook_completed: "ebook_completions",
  book_download_started: "download_starts",
  book_download_completed: "downloads",
  book_download_failed: "download_failures",
  devotional_viewed: "devotional_views",
  devotional_engaged: "devotional_engagements",
  notification_opened: "notification_opens",
  search_performed: "searches",
  search_result_opened: "search_result_opens",
  bookmark_created: "bookmarks",
  purchase_link_opened: "purchase_clicks",
};

/** The metric for an event, including events a newer backend adds that this list does not know yet. */
function eventMetric(event: string) {
  return EVENT_METRICS[event] ?? (/^[a-z][a-z0-9_]{0,47}$/.test(event) ? `event_${event}` : undefined);
}

/** Each per-day breakdown the backend sends as `{ value: { event: count } }`, and our dimension for it. */
const EVENT_BREAKDOWNS = [
  ["surfaces", "surface"],
  ["mediaSources", "media_source"],
  ["contentTypes", "content_type"],
  ["outcomes", "outcome"],
  ["reasons", "reason"],
] as const;

/** What the backend counts for one book on one day, and our metric for each. */
interface LifetimeCounters {
  views?: number;
  audioPlays?: number;
  bookOpens?: number;
  downloads?: number;
  /** The share of each counter the Gathered Type website sent (`?source=web`). Older backends leave it out. */
  web?: Omit<LifetimeCounters, "web">;
}

/** Strapi's running totals per book, which every app version and the Gathered Type website update. */
const LIFETIME_METRICS: Record<Exclude<keyof LifetimeCounters, "web">, string> = {
  views: "lifetime_views",
  audioPlays: "lifetime_audio_plays",
  bookOpens: "lifetime_book_opens",
  downloads: "lifetime_downloads",
};

/** The website's share of each running total, stored as `lifetime_web_views` and so on. */
const webMetric = (metric: string) => metric.replace(/^lifetime_/, "lifetime_web_");

const BOOK_METRICS = {
  views: "book_views",
  audioStarts: "audio_starts",
  audioCompletions: "audio_completions",
  ebookOpens: "ebook_opens",
  ebookCompletions: "ebook_completions",
  downloads: "downloads",
  purchaseClicks: "purchase_clicks",
  bookmarks: "bookmarks",
  listeningSeconds: "listening_seconds",
} as const;

/** A label from the backend is stored as a key and shown in tables, so it must stay short and plain. */
const MAX_KEY_LENGTH = 100;

export interface BookDay {
  documentId: string;
  title?: string;
  views?: number;
  audioStarts?: number;
  audioCompletions?: number;
  ebookOpens?: number;
  ebookCompletions?: number;
  downloads?: number;
  purchaseClicks?: number;
  bookmarks?: number;
  listeningSeconds?: number;
}

/** The contract of `GET /api/analytics/insights` on the Gathered Type app's Strapi backend. */
export interface AppInsights {
  ebookDownloadHistory?: unknown;
  retentionDays?: number;
  /** True when the backend stopped at its event budget: the newest days are then incomplete. */
  truncated?: boolean;
  days?: Array<{
    date: string;
    activeInstallations?: number;
    activeInstallations7d?: number;
    activeInstallations28d?: number;
    /** Installations first seen that day in the events the backend still holds. */
    newInstallations?: number;
    listeningSeconds?: number;
    audioResumes?: number;
    searchesWithoutResults?: number;
    events?: Record<string, number>;
    platforms?: Record<string, number>;
    appVersions?: Record<string, number>;
    /** Event counts by value: `{ home: { book_detail_viewed: 12 } }`. */
    surfaces?: Record<string, Record<string, number>>;
    mediaSources?: Record<string, Record<string, number>>;
    contentTypes?: Record<string, Record<string, number>>;
    outcomes?: Record<string, Record<string, number>>;
    reasons?: Record<string, Record<string, number>>;
    /** Progress milestones: `{ audio_progress_reached: { "50": 3 } }`. */
    progress?: Record<string, Record<string, number>>;
    devotionals?: Array<{ id: string; views?: number; engagements?: number }>;
    /** Every published book with activity that day. Older backends send only `topBooks`. */
    books?: BookDay[];
    topBooks?: BookDay[];
  }>;
  catalog?: {
    publishedBooks?: number;
    lifetime?: LifetimeCounters;
    /** Each published book's lifetime counters. Older backends send only the totals. */
    books?: Array<LifetimeCounters & { documentId: string; title?: string | null }>;
  };
}

/**
 * The backend sits behind Cloudflare, whose bot protection challenges server-to-server requests.
 * A firewall rule lets this one request through when it carries the shared edge token, so the
 * token is sent when configured. Strapi still requires the separate bearer token.
 */
function requestHeaders(env: Record<string, string | undefined>) {
  const headers: Record<string, string> = bearer(env.READER_APP_INSIGHTS_TOKEN!.trim());
  const edge = env.READER_APP_EDGE_TOKEN?.trim();
  if (edge) headers["x-gathered-type-insights"] = edge;
  return headers;
}

export const readerAppCollector: Collector = {
  source: "reader_app",
  label: "Gathered Type app",
  requires: ["READER_APP_API_URL", "READER_APP_INSIGHTS_TOKEN"],
  configured: (env) => Boolean(env.READER_APP_API_URL?.trim() && env.READER_APP_INSIGHTS_TOKEN?.trim()),
  // The backend deletes raw events after 90 days.
  maxHistoryDays: 89,
  // The backend answers up to 62 days at a time (124 on a current one).
  maxRangeDays: 60,

  async collect(context) {
    const result = emptyCollected();
    const source = "reader_app" as const;
    const base = context.env.READER_APP_API_URL!.trim().replace(/\/$/, "");
    const externalId = new URL(base).host;
    result.properties.push({ source, externalId, name: "Gathered Type app", url: base });

    const headers = requestHeaders(context.env);
    let insights: AppInsights;
    try {
      insights = await requestJson<AppInsights>(
        context.fetch,
        `${base}/api/analytics/insights?from=${context.from}&to=${context.to}`,
        { headers, timeoutMs: 60_000 },
      );
    } catch (error) {
      if (!(error instanceof HttpError && error.cloudflareChallenge)) throw error;
      const advice = headers["x-gathered-type-insights"]
        ? "Check Cloudflare Security Events to identify what challenged the request, then verify the edge token matches the rule."
        : "Check Cloudflare Security Events to identify what challenged the request. If it supports exceptions, configure a scoped rule and set READER_APP_EDGE_TOKEN.";
      throw new Error(`${error.message} ${advice}`, { cause: error });
    }

    if (insights.truncated) {
      result.warnings.push("The app backend stopped at its event budget, so the most recent days are undercounted.");
    } else if (insights.ebookDownloadHistory !== undefined) {
      collectEbookDownloads(result, insights.ebookDownloadHistory, source, externalId, context);
    }

    for (const day of insights.days ?? []) {
      const add = (metric: string, value: number | undefined) => {
        if (typeof value === "number" && Number.isFinite(value)) {
          result.metrics.push({ source, externalId, metric, day: day.date, value });
        }
      };
      const breakdown = (dimension: string, metric: string, key: string, value: unknown, label?: string | null) => {
        if (typeof value !== "number" || !Number.isFinite(value) || !key || key.length > MAX_KEY_LENGTH) return;
        result.breakdowns.push({ source, externalId, dimension, metric, day: day.date, key, label, value });
      };

      add("active_installs", day.activeInstallations);
      add("active_installs_7d", day.activeInstallations7d);
      add("active_installs_28d", day.activeInstallations28d);
      add("new_installs", day.newInstallations);
      add("listening_seconds", day.listeningSeconds);
      add("audio_resumes", day.audioResumes);
      add("searches_without_results", day.searchesWithoutResults);
      // Every event the backend counted, not only the ones this dashboard shows today.
      const counts = new Map(Object.values(EVENT_METRICS).map((metric) => [metric, 0]));
      for (const [event, count] of Object.entries(day.events ?? {})) {
        const metric = eventMetric(event);
        if (metric && typeof count === "number") counts.set(metric, (counts.get(metric) ?? 0) + count);
      }
      for (const [metric, count] of counts) add(metric, count);

      for (const [platform, value] of Object.entries(day.platforms ?? {})) breakdown("platform", "active_installs", platform, value);
      for (const [version, value] of Object.entries(day.appVersions ?? {})) breakdown("app_version", "active_installs", version, value);

      for (const [field, dimension] of EVENT_BREAKDOWNS) {
        for (const [value, events] of Object.entries(day[field] ?? {})) {
          for (const [event, count] of Object.entries(events ?? {})) {
            const metric = eventMetric(event);
            if (metric) breakdown(dimension, metric, value, count);
          }
        }
      }
      for (const [event, milestones] of Object.entries(day.progress ?? {})) {
        const metric = eventMetric(event);
        if (!metric) continue;
        for (const [percent, count] of Object.entries(milestones ?? {})) breakdown("progress", metric, percent, count, `${percent}%`);
      }
      for (const devotional of day.devotionals ?? []) {
        breakdown("devotional", "devotional_views", devotional.id, devotional.views);
        breakdown("devotional", "devotional_engagements", devotional.id, devotional.engagements);
      }

      for (const book of day.books ?? day.topBooks ?? []) {
        for (const [field, metric] of Object.entries(BOOK_METRICS)) {
          const value = book[field as keyof typeof BOOK_METRICS];
          if (value) breakdown("book", metric, book.documentId, value, book.title ?? null);
        }
      }
    }

    const snapshotDay = context.now.toISOString().slice(0, 10);
    const catalog = insights.catalog;
    const snapshots: Array<[string, number | undefined]> = [
      ["published_books", catalog?.publishedBooks],
      ["lifetime_views", catalog?.lifetime?.views],
      ["lifetime_audio_plays", catalog?.lifetime?.audioPlays],
      ["lifetime_book_opens", catalog?.lifetime?.bookOpens],
      ["lifetime_downloads", catalog?.lifetime?.downloads],
      ...Object.entries(LIFETIME_METRICS).map(([field, metric]): [string, number | undefined] =>
        [webMetric(metric), catalog?.lifetime?.web?.[field as keyof typeof LIFETIME_METRICS]]),
    ];
    for (const [metric, value] of snapshots) {
      if (typeof value === "number") result.metrics.push({ source, externalId, metric, day: snapshotDay, value });
    }
    // Today's reading of each book's running totals; the dashboard ranks books by how much they rose.
    for (const book of catalog?.books ?? []) {
      if (!book.documentId || book.documentId.length > MAX_KEY_LENGTH) continue;
      for (const [field, metric] of Object.entries(LIFETIME_METRICS)) {
        const value = book[field as keyof typeof LIFETIME_METRICS];
        if (typeof value === "number" && Number.isFinite(value) && value > 0) {
          result.breakdowns.push({ source, externalId, dimension: "book", metric, day: snapshotDay, key: book.documentId, label: book.title ?? null, value });
          // The website's share is kept even at zero, so its first rise has a reading to rise from.
          const web = book.web?.[field as keyof typeof LIFETIME_METRICS];
          if (typeof web === "number" && Number.isFinite(web) && web >= 0 && web <= value) {
            result.breakdowns.push({ source, externalId, dimension: "book", metric: webMetric(metric), day: snapshotDay, key: book.documentId, label: book.title ?? null, value: web });
          }
        }
      }
    }
    return result;
  },
};
