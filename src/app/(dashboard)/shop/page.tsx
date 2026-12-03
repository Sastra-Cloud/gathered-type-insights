import { msg } from "@/i18n";
import { readIdentity } from "@/config/identity";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { Stat } from "@/components/charts/stat-tile";
import { PageContent } from "@/components/filter-transition";
import { comparisonLabel, DashboardPageHeader } from "@/components/page";
import { CHANNELS, trafficSourceLabel } from "@/config/channels";
import { chartRows, loadCatalog, loadMetrics, pageFilters, toItems, top } from "@/data/load";
import { bucketDescription } from "@/data/range";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export const metadata: Metadata = { title: msg("Shop") };

const CHANNEL_LABELS: Record<string, string> = { web: "Online", pos: "In store" };

export default function ShopPage({ searchParams }: PageProps<"/shop">) {
  return (
    <Suspense fallback={<DashboardSkeleton variant="shop" />}>
      <ShopContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ShopContent({ searchParams }: Pick<PageProps<"/shop">, "searchParams">) {
  const { user, range } = await pageFilters(searchParams, ["book_shop"]);
  const { PageHeader, Stats, Trend, Ranking, NotConnected } = resolveKit(user.theme);
  const catalog = await loadCatalog();
  const ids = catalog.ids("book_shop");
  if (!ids.length) {
    return (
      <>
        <DashboardPageHeader Header={PageHeader} title={msg("Shop")} range={range} demo={catalog.demo} />
        <NotConnected source={readIdentity(process.env).shop}>{msg("Set SHOP_URL and SHOP_INSIGHTS_KEY.")}</NotConnected>
      </>
    );
  }

  const [shop, sellers, sales, downloaded, viewed, channels, sources] = await Promise.all([
    loadMetrics(ids, ["net_cents", "orders", "units", "visits", "downloads", "product_views", "refunded_cents"], range),
    top(ids, "product", "units", range.from, range.to, 10),
    top(ids, "product", "sales_cents", range.from, range.to, 10),
    top(ids, "product", "downloads", range.from, range.to, 10),
    top(ids, "product", "product_views", range.from, range.to, 10),
    top(ids, "channel", "net_cents", range.from, range.to, 10),
    top(ids, "source", "visits", range.from, range.to, 10),
  ]);
  const { current, previous, series } = shop;
  const previousAverage =
    previous.net_cents !== undefined && previous.orders ? previous.net_cents / previous.orders : undefined;
  const stats: Stat[] = [
    { label: msg("Net sales"), value: current.net_cents, previous: previous.net_cents, format: "usd", trend: series.net_cents },
    { label: msg("Orders"), value: current.orders, previous: previous.orders, trend: series.orders },
    { label: msg("Books sold"), value: current.units, previous: previous.units, trend: series.units },
    { label: msg("Visits"), value: current.visits, previous: previous.visits, trend: series.visits },
    { label: msg("Download clicks"), value: current.downloads, previous: previous.downloads, trend: series.downloads },
    { label: msg("Book page views"), value: current.product_views, previous: previous.product_views, trend: series.product_views },
    { label: msg("Average order"), value: current.orders ? current.net_cents / current.orders : 0, previous: previousAverage, format: "usd" },
    { label: msg("Refunded"), value: current.refunded_cents, previous: previous.refunded_cents, format: "usd", upIsGood: false, trend: series.refunded_cents },
  ];

  return (
    <>
      <DashboardPageHeader Header={PageHeader} title={msg("Shop")} range={range} demo={catalog.demo} />
      <PageContent>
        <div className="flex flex-col gap-4">
          <Link href="/shop/downloads" className="self-start text-sm underline underline-offset-4">{msg("Download history")}</Link>
          <Stats stats={stats} comparison={comparisonLabel(range)} />
          <Trend
            title={msg("Net sales over time")}
            description={bucketDescription(range)}
            kind="bars"
            series={[{ key: "net_cents", label: msg("Net sales"), color: CHANNELS.shop.color }]}
            data={chartRows(shop, { net_cents: "net_cents" })}
            format="usd"
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Ranking title={msg("Best sellers")} measure={msg("Books sold")} items={toItems(sellers)} />
            <Ranking title={msg("Top books by sales")} measure={msg("Sales")} items={toItems(sales)} format="usd" />
            <Ranking title={msg("Most clicked downloads")} measure={msg("Download clicks")} items={toItems(downloaded)} />
            <Ranking title={msg("Most viewed books")} measure={msg("Book page views")} items={toItems(viewed)} />
            <Ranking title={msg("Sales by channel")} measure={msg("Net sales")} items={toItems(channels, { label: ({ key }) => CHANNEL_LABELS[key] ?? key })} format="usd" />
            <Ranking title={msg("Where visits come from")} measure={msg("Visits")} items={toItems(sources, { label: ({ key }) => trafficSourceLabel(key) })} />
          </div>
        </div>
      </PageContent>
    </>
  );
}
