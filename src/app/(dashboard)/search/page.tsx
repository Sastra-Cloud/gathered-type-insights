import { msg } from "@/i18n";
import type { Metadata } from "next";
import { Suspense } from "react";
import type { Stat } from "@/components/charts/stat-tile";
import { PageContent } from "@/components/filter-transition";
import { comparisonLabel, DashboardPageHeader } from "@/components/page";
import { chartRows, loadCatalog, loadMetrics, pageFilters, siteScope, toItems, top } from "@/data/load";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export const metadata: Metadata = { title: msg("Search") };

export default function SearchPage({ searchParams }: PageProps<"/search">) {
  return (
    <Suspense fallback={<DashboardSkeleton variant="search" />}>
      <SearchContent searchParams={searchParams} />
    </Suspense>
  );
}

const ratio = (part: number | undefined, whole: number | undefined) => (part !== undefined && whole ? part / whole : undefined);

function pathOf(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.host.replace(/^www\./, "")}${parsed.pathname}`;
  } catch {
    return url;
  }
}

async function SearchContent({ searchParams }: Pick<PageProps<"/search">, "searchParams">) {
  const { user, range, site } = await pageFilters(searchParams, ["search_console"]);
  const { PageHeader, Stats, Trend, Ranking, NotConnected } = resolveKit(user.theme);
  const catalog = await loadCatalog();
  const scope = siteScope(catalog, site);
  const ids = scope.searchConsole;
  if (!catalog.ids("search_console").length) {
    return (
      <>
        <DashboardPageHeader Header={PageHeader} title={msg("Search")} range={range} demo={catalog.demo} />
        <NotConnected source="Search Console">{msg("Set GOOGLE_SERVICE_ACCOUNT_JSON and add that service account as a user on each Search Console property.")}</NotConnected>
      </>
    );
  }

  const [search, queries, pages] = await Promise.all([
    loadMetrics(ids, ["search_clicks", "search_impressions", "search_position_weighted"], range),
    top(ids, "query", "search_clicks", range.from, range.to, 12),
    top(ids, "search_page", "search_clicks", range.from, range.to, 12),
  ]);

  const stats: Stat[] = [
    { label: msg("Clicks"), value: search.current.search_clicks, previous: search.previous.search_clicks, trend: search.series.search_clicks },
    { label: msg("Impressions"), value: search.current.search_impressions, previous: search.previous.search_impressions, trend: search.series.search_impressions },
    {
      label: msg("Click-through rate"),
      value: ratio(search.current.search_clicks, search.current.search_impressions) ?? 0,
      previous: ratio(search.previous.search_clicks, search.previous.search_impressions),
      format: "percent",
    },
    {
      label: msg("Average position"),
      value: ratio(search.current.search_position_weighted, search.current.search_impressions) ?? 0,
      previous: ratio(search.previous.search_position_weighted, search.previous.search_impressions),
      format: "position",
      upIsGood: false,
      note: msg("lower is better"),
    },
  ];

  return (
    <>
      <DashboardPageHeader Header={PageHeader} title={msg("Search")} range={range} sites={scope.options} site={scope.site} demo={catalog.demo} />
      <PageContent>
        <div className="flex flex-col gap-4">
          <Stats stats={stats} comparison={comparisonLabel(range)} />
          <Trend
            title={msg("Clicks from Google Search")}
            description={msg("Search Console reports about three days behind, so the last days fill in later.")}
            kind="area"
            series={[{ key: "clicks", label: msg("Clicks"), color: "var(--chart-1)" }]}
            data={chartRows(search, { clicks: "search_clicks" })}
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Ranking title={msg("Top searches")} measure={msg("Clicks")} items={toItems(queries)} />
            <Ranking title={msg("Top landing pages")} measure={msg("Clicks")} items={toItems(pages, { label: (row) => pathOf(row.key), href: (row) => (row.key.startsWith("http") ? row.key : undefined) })} />
          </div>
        </div>
      </PageContent>
    </>
  );
}
