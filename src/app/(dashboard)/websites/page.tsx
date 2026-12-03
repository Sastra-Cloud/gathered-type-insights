import { msg } from "@/i18n";
import type { Metadata } from "next";
import { Suspense } from "react";
import type { Stat } from "@/components/charts/stat-tile";
import { PageContent } from "@/components/filter-transition";
import { comparisonLabel, DashboardPageHeader } from "@/components/page";
import { chartRows, loadCatalog, loadMetrics, pageFilters, siteScope, toItems, top } from "@/data/load";
import { snapshots } from "@/data/queries";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export const metadata: Metadata = { title: msg("Websites") };

export default function WebsitesPage({ searchParams }: PageProps<"/websites">) {
  return (
    <Suspense fallback={<DashboardSkeleton variant="websites" />}>
      <Websites searchParams={searchParams} />
    </Suspense>
  );
}

const ratio = (part: number | undefined, whole: number | undefined) => (part !== undefined && whole ? part / whole : undefined);

async function Websites({ searchParams }: Pick<PageProps<"/websites">, "searchParams">) {
  const { user, range, site } = await pageFilters(searchParams, ["ga4", "cloudflare"]);
  const { PageHeader, Stats, Trend, Ranking, NotConnected } = resolveKit(user.theme);
  const catalog = await loadCatalog();
  const scope = siteScope(catalog, site);
  if (!scope.ga4.length) {
    return (
      <>
        <DashboardPageHeader Header={PageHeader} title={msg("Websites")} range={range} demo={catalog.demo} />
        <NotConnected source="Google Analytics">{msg("Set GOOGLE_SERVICE_ACCOUNT_JSON and add that service account as a Viewer on each GA4 property. Every property it can see is picked up automatically.")}</NotConnected>
      </>
    );
  }

  // Unique visitors cannot be added up across days, so they come from GA4's own rolling counts.
  const visitorsMetric = range.days <= 7 ? "users_7d" : "users_28d";
  const [web, edge, visitorsNow, visitorsBefore, pages, channels, countries, devices, referrers] = await Promise.all([
    loadMetrics(scope.ga4, ["sessions", "pageviews", "engaged_sessions", "engagement_seconds"], range),
    loadMetrics(scope.cloudflare, ["cf_requests", "cf_pageviews", "cf_uniques", "cf_cached_requests", "cf_threats"], range),
    snapshots(scope.ga4, [visitorsMetric], range.to),
    snapshots(scope.ga4, [visitorsMetric], range.previous?.to ?? null),
    top(scope.ga4, "page", "pageviews", range.from, range.to, 10),
    top(scope.ga4, "channel", "sessions", range.from, range.to, 8),
    top(scope.ga4, "country", "sessions", range.from, range.to, 8),
    top(scope.ga4, "device", "sessions", range.from, range.to, 4),
    top(scope.ga4, "source", "sessions", range.from, range.to, 8),
  ]);

  const stats: Stat[] = [
    { label: msg("Sessions"), value: web.current.sessions, previous: web.previous.sessions, trend: web.series.sessions },
    { label: msg("Page views"), value: web.current.pageviews, previous: web.previous.pageviews, trend: web.series.pageviews },
    {
      label: msg("Visitors"),
      value: visitorsNow[visitorsMetric] ?? 0,
      previous: visitorsBefore[visitorsMetric],
      note: scope.selected ? msg("last {days} days", { days: range.days <= 7 ? 7 : 28 }) : msg("last {days} days, summed across sites", { days: range.days <= 7 ? 7 : 28 }),
    },
    {
      label: msg("Engaged sessions"),
      value: ratio(web.current.engaged_sessions, web.current.sessions) ?? 0,
      previous: ratio(web.previous.engaged_sessions, web.previous.sessions),
      format: "percent",
      note: msg("{seconds}s average", { seconds: Math.round(ratio(web.current.engagement_seconds, web.current.sessions) ?? 0) }),
    },
  ];

  const cached = ratio(edge.current.cf_cached_requests, edge.current.cf_requests);
  const edgeStats: Stat[] = [
    { label: msg("Requests"), value: edge.current.cf_requests, previous: edge.previous.cf_requests, trend: edge.series.cf_requests },
    { label: msg("Page views at the edge"), value: edge.current.cf_pageviews, previous: edge.previous.cf_pageviews, trend: edge.series.cf_pageviews },
    { label: msg("Served from cache"), value: cached ?? 0, previous: ratio(edge.previous.cf_cached_requests, edge.previous.cf_requests), format: "percent" },
    { label: msg("Threats blocked"), value: edge.current.cf_threats, previous: edge.previous.cf_threats, upIsGood: false },
  ];

  return (
    <>
      <DashboardPageHeader Header={PageHeader} title={msg("Websites")} range={range} sites={scope.options} site={scope.site} demo={catalog.demo} />
      <PageContent>
        <div className="flex flex-col gap-4">
          <Stats stats={stats} comparison={comparisonLabel(range)} />
          <Trend
            title={msg("Sessions and page views")}
            description={scope.selected ? scope.selected.name : msg("All sites together")}
            kind="line"
            series={[
              { key: "pageviews", label: msg("Page views"), color: "var(--chart-1)" },
              { key: "sessions", label: msg("Sessions"), color: "var(--chart-2)" },
            ]}
            data={chartRows(web, { pageviews: "pageviews", sessions: "sessions" })}
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Ranking title={msg("Top pages")} measure={msg("Page views")} items={toItems(pages)} />
            <Ranking title={msg("Where visits come from")} measure={msg("Sessions")} items={toItems(channels)} />
            <Ranking title={msg("Countries")} measure={msg("Sessions")} items={toItems(countries)} />
            <Ranking title={msg("Devices")} measure={msg("Sessions")} items={toItems(devices, { label: (row) => row.key.replace(/^./, (letter) => letter.toUpperCase()) })} />
            {referrers.length ? <Ranking title={msg("Sites that sent visits")} measure={msg("Sessions")} items={toItems(referrers)} /> : null}
          </div>

          {scope.cloudflare.length ? (
            <section className="mt-4 flex flex-col gap-3">
              <div>
                <h2 className="text-base font-semibold">{msg("Traffic at the Cloudflare edge")}</h2>
                <p className="text-muted-foreground mt-0.5 text-[13px]">{msg("Counted on the server, so it includes visitors whose browsers block Google Analytics, and bots.")}</p>
              </div>
              <Stats stats={edgeStats} comparison={comparisonLabel(range)} />
            </section>
          ) : null}
        </div>
      </PageContent>
    </>
  );
}
