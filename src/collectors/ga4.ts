import { idAllowlist, siteAllowed, siteAllowlist } from "./allowlist";
import { bearer, serviceAccountToken } from "./google-auth";
import { errorMessage, requestJson } from "./http";
import { emptyCollected, type CollectContext, type Collector } from "./types";

const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";
const DATA = "https://analyticsdata.googleapis.com/v1beta";

/** Our metric name for each GA4 API metric. */
const METRICS: Record<string, string> = {
  sessions: "sessions",
  screenPageViews: "pageviews",
  activeUsers: "users",
  newUsers: "new_users",
  engagedSessions: "engaged_sessions",
  userEngagementDuration: "engagement_seconds",
  active7DayUsers: "users_7d",
  active28DayUsers: "users_28d",
};

const BREAKDOWNS = [
  { dimension: "page", apiDimension: "pagePath", apiMetric: "screenPageViews", metric: "pageviews", keep: 50 },
  { dimension: "channel", apiDimension: "sessionDefaultChannelGroup", apiMetric: "sessions", metric: "sessions", keep: 20 },
  { dimension: "country", apiDimension: "country", apiMetric: "sessions", metric: "sessions", keep: 40 },
  // Where visits came from by site, so visits from Facebook and YouTube can be counted.
  { dimension: "source", apiDimension: "sessionSource", apiMetric: "sessions", metric: "sessions", keep: 30 },
  { dimension: "device", apiDimension: "deviceCategory", apiMetric: "sessions", metric: "sessions", keep: 10 },
] as const;

/** File types GA4's enhanced measurement can report in a `file_download` event, sorted into what we chart. */
const AUDIO_FILES = new Set(["mp3", "m4a", "m4b", "wav", "aac", "ogg", "oga", "opus", "flac", "wma", "mid", "midi"]);
const DOCUMENT_FILES = new Set(["pdf", "epub", "mobi", "azw3", "doc", "docx", "odt", "rtf", "txt", "ppt", "pptx", "pps", "key", "xls", "xlsx", "csv"]);
const FILES_KEPT_PER_DAY = 50;

/**
 * Downloads GA4 records when someone follows a link to a file (enhanced measurement). Each day gets
 * the total, the audio and document shares, and the most downloaded files.
 */
export function mapFileDownloads(report: Report, source: "ga4", externalId: string) {
  const metrics = new Map<string, Record<"file_downloads" | "audio_downloads" | "document_downloads", number>>();
  const files = new Map<string, number>();
  for (const row of report.rows ?? []) {
    const day = isoDay(row.dimensionValues?.[0]?.value ?? "");
    const extension = (row.dimensionValues?.[1]?.value ?? "").toLowerCase().replace(/^\./, "");
    const file = (row.dimensionValues?.[2]?.value || "(not set)").slice(0, 500);
    const value = Number(row.metricValues?.[0]?.value ?? 0);
    if (!Number.isFinite(value) || value <= 0) continue;
    const totals = metrics.get(day) ?? { file_downloads: 0, audio_downloads: 0, document_downloads: 0 };
    totals.file_downloads += value;
    if (AUDIO_FILES.has(extension)) totals.audio_downloads += value;
    if (DOCUMENT_FILES.has(extension)) totals.document_downloads += value;
    metrics.set(day, totals);
    const fileDay = JSON.stringify([day, file]);
    files.set(fileDay, (files.get(fileDay) ?? 0) + value);
  }
  const keptPerDay = new Map<string, number>();
  const breakdowns = [...files]
    .map(([fileDay, value]) => {
      const [day, key] = JSON.parse(fileDay) as [string, string];
      return { source, externalId, dimension: "file", metric: "file_downloads", day, key, value };
    })
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : b.value - a.value))
    .filter((row) => {
      const kept = keptPerDay.get(row.day) ?? 0;
      keptPerDay.set(row.day, kept + 1);
      return kept < FILES_KEPT_PER_DAY;
    });
  return {
    metrics: [...metrics].flatMap(([day, totals]) =>
      Object.entries(totals).map(([metric, value]) => ({ source, externalId, metric, day, value }))),
    breakdowns,
  };
}

interface AccountSummaries {
  accountSummaries?: Array<{ propertySummaries?: Array<{ property: string; displayName?: string }> }>;
  nextPageToken?: string;
}

interface DataStreams {
  dataStreams?: Array<{ type?: string; webStreamData?: { defaultUri?: string } }>;
}

interface Report {
  rows?: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }>;
}

function isoDay(compact: string) {
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

async function listProperties(context: CollectContext, headers: Record<string, string>) {
  const found: Array<{ id: string; name: string }> = [];
  let pageToken = "";
  do {
    const page = await requestJson<AccountSummaries>(
      context.fetch,
      `${ADMIN}/accountSummaries?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
      { headers },
    );
    for (const account of page.accountSummaries ?? []) {
      for (const summary of account.propertySummaries ?? []) {
        const id = summary.property.replace("properties/", "");
        found.push({ id, name: summary.displayName || `Property ${id}` });
      }
    }
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  return found;
}

/** Every website address registered on the property. A property can have several web streams. */
async function websiteUrls(context: CollectContext, headers: Record<string, string>, id: string) {
  try {
    const streams = await requestJson<DataStreams>(context.fetch, `${ADMIN}/properties/${id}/dataStreams`, { headers });
    return (streams.dataStreams ?? []).map((stream) => stream.webStreamData?.defaultUri).filter((uri): uri is string => Boolean(uri));
  } catch {
    return [];
  }
}

export const ga4Collector: Collector = {
  source: "ga4",
  label: "Google Analytics 4",
  requires: ["GOOGLE_SERVICE_ACCOUNT_JSON"],
  configured: (env) => Boolean(env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()) && env.GA4_ENABLED !== "false",
  // GA4's standard reports keep every day since the property was created; the Data API accepts
  // dates from 2015-08-14. Days without data return no rows, so nothing is stored for them.
  maxHistoryDays: 3650,
  maxRangeDays: 120,

  async collect(context) {
    const result = emptyCollected();
    const headers = bearer(await serviceAccountToken(context.fetch, context.env.GOOGLE_SERVICE_ACCOUNT_JSON, [SCOPE], context.now));
    const properties = await listProperties(context, headers);
    if (!properties.length) {
      result.warnings.push("The service account cannot see any GA4 property. Add it as a Viewer in GA4 Admin.");
    }

    // The account may hold unrelated websites. With INSIGHTS_SITES set, a property is collected only
    // if one of its web addresses is on the list, or its ID is named in GA4_PROPERTY_IDS.
    const sites = siteAllowlist(context.env);
    const namedIds = idAllowlist(context.env.GA4_PROPERTY_IDS);
    const restricted = Boolean(sites || namedIds);

    for (const property of properties) {
      const source = "ga4" as const;
      const externalId = property.id;
      const urls = await websiteUrls(context, headers, property.id);
      const url = urls.find((candidate) => siteAllowed(sites, candidate)) ?? urls[0] ?? null;
      if (restricted) {
        const bySite = Boolean(sites) && urls.some((candidate) => siteAllowed(sites, candidate));
        if (!bySite && !namedIds?.has(property.id)) continue;
      }
      result.properties.push({ source, externalId, name: property.name, url });
      const dateRanges = [{ startDate: context.from, endDate: context.to }];
      const run = (body: Record<string, unknown>) =>
        requestJson<Report>(context.fetch, `${DATA}/properties/${property.id}:runReport`, { headers, body });

      try {
        const apiMetrics = Object.keys(METRICS);
        const totals = await run({
          dateRanges,
          dimensions: [{ name: "date" }],
          metrics: apiMetrics.map((name) => ({ name })),
          limit: 100000,
        });
        for (const row of totals.rows ?? []) {
          const day = isoDay(row.dimensionValues?.[0]?.value ?? "");
          apiMetrics.forEach((apiMetric, index) => {
            const value = Number(row.metricValues?.[index]?.value ?? 0);
            if (Number.isFinite(value)) result.metrics.push({ source, externalId, metric: METRICS[apiMetric], day, value });
          });
        }

        for (const breakdown of BREAKDOWNS) {
          const report = await run({
            dateRanges,
            dimensions: [{ name: "date" }, { name: breakdown.apiDimension }],
            metrics: [{ name: breakdown.apiMetric }],
            orderBys: [{ dimension: { dimensionName: "date" } }, { metric: { metricName: breakdown.apiMetric }, desc: true }],
            limit: 100000,
          });
          const keptPerDay = new Map<string, number>();
          for (const row of report.rows ?? []) {
            const day = isoDay(row.dimensionValues?.[0]?.value ?? "");
            const kept = keptPerDay.get(day) ?? 0;
            if (kept >= breakdown.keep) continue;
            keptPerDay.set(day, kept + 1);
            const key = (row.dimensionValues?.[1]?.value || "(not set)").slice(0, 500);
            const value = Number(row.metricValues?.[0]?.value ?? 0);
            result.breakdowns.push({ source, externalId, dimension: breakdown.dimension, metric: breakdown.metric, day, key, value });
          }
        }
      } catch (error) {
        result.warnings.push(`${property.name}: ${errorMessage(error)}`);
        continue;
      }

      // Separate, so a property without file downloads, or a failed report, keeps its other figures.
      try {
        const files = await run({
          dateRanges,
          dimensions: [{ name: "date" }, { name: "fileExtension" }, { name: "fileName" }],
          metrics: [{ name: "eventCount" }],
          dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { matchType: "EXACT", value: "file_download" } } },
          limit: 100000,
        });
        const mapped = mapFileDownloads(files, source, externalId);
        result.metrics.push(...mapped.metrics);
        result.breakdowns.push(...mapped.breakdowns);
      } catch (error) {
        result.warnings.push(`${property.name} file downloads: ${errorMessage(error)}`);
      }
    }
    return result;
  },
};
