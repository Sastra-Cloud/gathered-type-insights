import { siteAllowed, siteAllowlist } from "./allowlist";
import { bearer } from "./google-auth";
import { errorMessage, listEnv, requestJson } from "./http";
import { emptyCollected, type Collector } from "./types";

const API = "https://api.cloudflare.com/client/v4";

const QUERY = `
  query DailyTraffic($zoneTag: string!, $from: Date!, $to: Date!) {
    viewer {
      zones(filter: { zoneTag: $zoneTag }) {
        httpRequests1dGroups(limit: 1000, orderBy: [date_ASC], filter: { date_geq: $from, date_leq: $to }) {
          dimensions { date }
          sum { requests pageViews bytes cachedRequests threats countryMap { clientCountryName requests } }
          uniq { uniques }
        }
      }
    }
  }
`;

interface Zones {
  result?: Array<{ id: string; name: string }>;
}

interface Traffic {
  data?: {
    viewer?: {
      zones?: Array<{
        httpRequests1dGroups?: Array<{
          dimensions?: { date?: string };
          sum?: {
            requests?: number;
            pageViews?: number;
            bytes?: number;
            cachedRequests?: number;
            threats?: number;
            countryMap?: Array<{ clientCountryName?: string; requests?: number }>;
          };
          uniq?: { uniques?: number };
        }>;
      }>;
    };
  };
  errors?: Array<{ message?: string }>;
}

export const cloudflareCollector: Collector = {
  source: "cloudflare",
  label: "Cloudflare",
  requires: ["CLOUDFLARE_API_TOKEN"],
  configured: (env) => Boolean(env.CLOUDFLARE_API_TOKEN?.trim()),
  // Cloudflare keeps 30 days of daily data on every plan; collecting daily builds the longer history here.
  maxHistoryDays: 30,
  maxRangeDays: 30,

  async collect(context) {
    const result = emptyCollected();
    const headers = bearer(context.env.CLOUDFLARE_API_TOKEN!.trim());

    let zones: Array<{ id: string; name: string }> = [];
    const pinned = listEnv(context.env.CLOUDFLARE_ZONE_IDS);
    try {
      const listed = await requestJson<Zones>(context.fetch, `${API}/zones?per_page=50`, { headers });
      zones = listed.result ?? [];
    } catch (error) {
      if (!pinned.length) throw error;
      result.warnings.push(`Could not list zones, so zone names are missing: ${errorMessage(error)}`);
    }
    if (pinned.length) {
      zones = pinned.map((id) => zones.find((zone) => zone.id === id) ?? { id, name: id });
    }
    // Zones for unrelated sites are left out when INSIGHTS_SITES is set; a pinned zone ID always stays.
    const allowed = siteAllowlist(context.env);
    if (allowed) zones = zones.filter((zone) => pinned.includes(zone.id) || siteAllowed(allowed, zone.name));
    if (!zones.length) result.warnings.push("The Cloudflare token can read no zone that is on the list.");

    for (const zone of zones) {
      const source = "cloudflare" as const;
      const externalId = zone.id;
      result.properties.push({ source, externalId, name: zone.name, url: zone.name.includes(".") ? `https://${zone.name}` : null });
      try {
        const traffic = await requestJson<Traffic>(context.fetch, `${API}/graphql`, {
          headers,
          body: { query: QUERY, variables: { zoneTag: zone.id, from: context.from, to: context.to } },
        });
        if (traffic.errors?.length) throw new Error(traffic.errors.map((error) => error.message ?? "GraphQL error").join("; "));
        for (const group of traffic.data?.viewer?.zones?.[0]?.httpRequests1dGroups ?? []) {
          const day = group.dimensions?.date;
          if (!day) continue;
          const values: Array<[string, number | undefined]> = [
            ["cf_requests", group.sum?.requests],
            ["cf_pageviews", group.sum?.pageViews],
            ["cf_uniques", group.uniq?.uniques],
            ["cf_bytes", group.sum?.bytes],
            ["cf_cached_requests", group.sum?.cachedRequests],
            ["cf_threats", group.sum?.threats],
          ];
          for (const [metric, value] of values) {
            if (typeof value === "number") result.metrics.push({ source, externalId, metric, day, value });
          }
          const countries = [...(group.sum?.countryMap ?? [])].sort((a, b) => (b.requests ?? 0) - (a.requests ?? 0)).slice(0, 30);
          for (const country of countries) {
            if (!country.clientCountryName) continue;
            result.breakdowns.push({
              source,
              externalId,
              dimension: "country",
              metric: "cf_requests",
              day,
              key: country.clientCountryName,
              value: country.requests ?? 0,
            });
          }
        }
      } catch (error) {
        result.warnings.push(`${zone.name}: ${errorMessage(error)}`);
      }
    }
    return result;
  },
};
