import "server-only";
import { connection } from "next/server";
import type { BarListItem } from "@/components/charts/bar-list";
import type { Source } from "@/collectors/types";
import { hostOf } from "@/lib/format";
import { requireUser } from "@/lib/guard";
import { dailySeries, earliestDay, firstDays, listProperties, top, topDailyAverage, totals, type PropertyRow, type TopRow } from "./queries";
import { bucketize, buckets, resolveRange, type Range } from "./range";

export interface Catalog {
  all: PropertyRow[];
  demo: boolean;
  ids(source: Source): string[];
  of(source: Source): PropertyRow[];
}

export async function loadCatalog(): Promise<Catalog> {
  const all = await listProperties();
  return {
    all,
    demo: all.some((property) => property.demo),
    ids: (source) => all.filter((property) => property.source === source).map((property) => property.id),
    of: (source) => all.filter((property) => property.source === source),
  };
}

export interface Loaded {
  /** Sum of each metric over the range. */
  current: Record<string, number>;
  /** Sum over the period before; a metric is absent unless that whole period has data. */
  previous: Record<string, number>;
  /** Each metric bucketed for charts and sparklines. */
  series: Record<string, number[]>;
  labels: string[];
  /** Days in each bucket, for turning a bucket's sum into a daily average. */
  days: number[];
}

export async function loadMetrics(ids: string[], metrics: string[], range: Range): Promise<Loaded> {
  const [daily, earlier, first] = await Promise.all([
    dailySeries(ids, metrics, range.from, range.to),
    range.previous ? totals(ids, metrics, range.previous.from, range.previous.to) : Promise.resolve({} as Record<string, number>),
    firstDays(ids, metrics),
  ]);
  const current: Record<string, number> = {};
  const previous: Record<string, number> = {};
  const series: Record<string, number[]> = {};
  for (const metric of metrics) {
    series[metric] = bucketize(range, daily.get(metric));
    current[metric] = series[metric].reduce((sum, value) => sum + value, 0);
    // A previous period that starts before the data does would understate it and inflate the change.
    if (range.previous && earlier[metric] !== undefined && first[metric] <= range.previous.from) previous[metric] = earlier[metric];
  }
  const list = buckets(range);
  return { current, previous, series, labels: list.map((bucket) => bucket.label), days: list.map((bucket) => bucket.days) };
}

/** Chart rows: one per bucket, with a number for each named series. */
export function chartRows(loaded: Loaded, keys: Record<string, string | number[]>) {
  return loaded.labels.map((label, index) => {
    const row: { label: string } & Record<string, number | string> = { label };
    for (const [key, source] of Object.entries(keys)) {
      row[key] = (typeof source === "string" ? loaded.series[source] : source)?.[index] ?? 0;
    }
    return row;
  });
}

export function toItems(rows: TopRow[], options: { label?: (row: TopRow) => string; href?: (row: TopRow) => string | undefined } = {}): BarListItem[] {
  return rows.map((row) => ({
    key: row.key,
    label: options.label?.(row) ?? row.label ?? row.key,
    value: row.value,
    href: options.href?.(row),
  }));
}

export { top, topDailyAverage };

/** The properties a site filter narrows to: one brand's across every web source, or all of them. */
export function siteScope(catalog: Catalog, site: string | undefined) {
  const web = catalog.of("ga4");
  const selected = web.find((property) => property.id === site);
  const sameSite = (property: PropertyRow) => {
    if (!selected) return true;
    if (selected.brand && property.brand === selected.brand) return true;
    return Boolean(hostOf(selected.url)) && hostOf(property.url) === hostOf(selected.url);
  };
  return {
    selected,
    site: selected?.id ?? "all",
    options: [{ value: "all", label: "All sites" }, ...web.map((property) => ({ value: property.id, label: property.name }))],
    ga4: selected ? [selected.id] : web.map((property) => property.id),
    searchConsole: catalog.of("search_console").filter(sameSite).map((property) => property.id),
    cloudflare: catalog.of("cloudflare").filter(sameSite).map((property) => property.id),
  };
}

/**
 * Verifies the session, then reads the filters from the URL. Every data page starts here.
 * Dashboards render per request: "yesterday" moves every day. "All time" starts at the first day
 * the page's `sources` have data, or any source's when none are named.
 */
export async function pageFilters(searchParams: Promise<Record<string, string | string[] | undefined>>, sources?: Source[]) {
  await connection();
  const user = await requireUser();
  const params = await searchParams;
  const site = Array.isArray(params.site) ? params.site[0] : params.site;
  const wantsAll = (Array.isArray(params.range) ? params.range[0] : params.range) === "all";
  const range = resolveRange(params, { earliest: wantsAll ? await earliestDay(sources) : null });
  return { user, range, site };
}
