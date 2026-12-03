import { siteAllowed, siteAllowlist } from "./allowlist";
import { bearer, serviceAccountToken } from "./google-auth";
import { errorMessage, requestJson } from "./http";
import { emptyCollected, type Collector } from "./types";

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const API = "https://www.googleapis.com/webmasters/v3";

interface Sites {
  siteEntry?: Array<{ siteUrl: string; permissionLevel?: string }>;
}

interface SearchRows {
  rows?: Array<{ keys?: string[]; clicks?: number; impressions?: number; position?: number }>;
}

function siteName(siteUrl: string) {
  return siteUrl.replace(/^sc-domain:/, "").replace(/^https?:\/\//, "").replace(/\/$/, "");
}

export const searchConsoleCollector: Collector = {
  source: "search_console",
  label: "Google Search Console",
  requires: ["GOOGLE_SERVICE_ACCOUNT_JSON"],
  configured: (env) => Boolean(env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()) && env.SEARCH_CONSOLE_ENABLED !== "false",
  maxHistoryDays: 480,
  maxRangeDays: 60,

  async collect(context) {
    const result = emptyCollected();
    const headers = bearer(await serviceAccountToken(context.fetch, context.env.GOOGLE_SERVICE_ACCOUNT_JSON, [SCOPE], context.now));
    const sites = await requestJson<Sites>(context.fetch, `${API}/sites`, { headers });
    const allowed = siteAllowlist(context.env);
    const verified = (sites.siteEntry ?? [])
      .filter((site) => site.permissionLevel !== "siteUnverifiedUser")
      // Unrelated sites in the same account are left out when INSIGHTS_SITES is set.
      .filter((site) => siteAllowed(allowed, site.siteUrl));
    if (!verified.length) {
      result.warnings.push("The service account cannot see any Search Console site. Add it as a user on each property.");
    }

    for (const site of verified) {
      const source = "search_console" as const;
      const externalId = site.siteUrl;
      const name = siteName(site.siteUrl);
      result.properties.push({ source, externalId, name, url: `https://${name}` });
      const query = (dimensions: string[]) =>
        requestJson<SearchRows>(context.fetch, `${API}/sites/${encodeURIComponent(site.siteUrl)}/searchAnalytics/query`, {
          headers,
          body: { startDate: context.from, endDate: context.to, dimensions, rowLimit: 25000 },
        });

      try {
        const daily = await query(["date"]);
        for (const row of daily.rows ?? []) {
          const day = row.keys?.[0];
          if (!day) continue;
          const impressions = row.impressions ?? 0;
          result.metrics.push({ source, externalId, metric: "search_clicks", day, value: row.clicks ?? 0 });
          result.metrics.push({ source, externalId, metric: "search_impressions", day, value: impressions });
          // Average position cannot be summed, so store it weighted by impressions and divide when reading.
          result.metrics.push({ source, externalId, metric: "search_position_weighted", day, value: (row.position ?? 0) * impressions });
        }

        for (const [apiDimension, dimension] of [["query", "query"], ["page", "search_page"]] as const) {
          const rows = await query(["date", apiDimension]);
          const keptPerDay = new Map<string, number>();
          const ranked = [...(rows.rows ?? [])].sort((a, b) => (b.clicks ?? 0) - (a.clicks ?? 0) || (b.impressions ?? 0) - (a.impressions ?? 0));
          for (const row of ranked) {
            const [day, rawKey] = row.keys ?? [];
            if (!day || !rawKey) continue;
            const kept = keptPerDay.get(day) ?? 0;
            if (kept >= 50) continue;
            keptPerDay.set(day, kept + 1);
            const key = rawKey.slice(0, 500);
            result.breakdowns.push({ source, externalId, dimension, metric: "search_clicks", day, key, value: row.clicks ?? 0 });
            result.breakdowns.push({ source, externalId, dimension, metric: "search_impressions", day, key, value: row.impressions ?? 0 });
          }
        }
      } catch (error) {
        result.warnings.push(`${name}: ${errorMessage(error)}`);
      }
    }
    return result;
  },
};
