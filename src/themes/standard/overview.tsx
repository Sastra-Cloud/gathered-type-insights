import { msg } from "@/i18n";
import type { VariantProps } from "@/data/overview-types";
import { PageContent } from "@/components/filter-transition";
import { AnimatedValue } from "@/components/charts/animated-value";
import { overviewChange } from "@/lib/overview-change";
import Link from "next/link";
import { BarList, ListCard } from "@/components/charts/bar-list";
import { ShareBar } from "@/components/charts/share-bar";
import { DeltaLabel, Sparkline, StatTile, type Stat } from "@/components/charts/stat-tile";
import { TrendCard } from "@/components/charts/trend-card";
import { comparisonLabel, NotConnected, DashboardPageHeader } from "@/components/page";
import { CHANNELS, type ChannelId } from "@/config/channels";
import { loadCatalog, loadMetrics, toItems, top } from "@/data/load";
import { dailySeriesByProperty, snapshots } from "@/data/queries";
import { bucketDescription, bucketize, previousPeriod, rangeQuery, type Range } from "@/data/range";
import { formatNumber, formatValue } from "@/lib/format";

export async function StandardOverview({ data }: VariantProps) {
  const range: Range = data.activeRange;
  const catalog = await loadCatalog();
  if (!catalog.all.length) {
    return (
      <>
        <DashboardPageHeader title={msg("Overview")} range={range} />
        <NotConnected source={msg("Nothing")}>{msg("Connect a source on the Sources page to see collected data.")}</NotConnected>
      </>
    );
  }

  const ga4 = catalog.ids("ga4");
  const audienceIds = [...catalog.ids("youtube"), ...catalog.ids("facebook")];
  const [web, search, youtube, facebook, app, shop, audienceNow, audienceBefore, appNow, appBefore, perSite, pages, videos, books, posts] = await Promise.all([
    loadMetrics(ga4, ["sessions", "pageviews"], range),
    loadMetrics(catalog.ids("search_console"), ["search_clicks"], range),
    loadMetrics(catalog.ids("youtube"), ["views", "watch_minutes"], range),
    loadMetrics(catalog.ids("facebook"), ["views", "engagements"], range),
    loadMetrics(catalog.ids("reader_app"), ["book_views", "active_installs"], range),
    loadMetrics(catalog.ids("book_shop"), ["net_cents", "downloads"], range),
    snapshots(audienceIds, ["subscribers_total", "followers_total"], range.to),
    snapshots(audienceIds, ["subscribers_total", "followers_total"], range.previous?.to ?? null),
    snapshots(catalog.ids("reader_app"), ["active_installs_28d"], range.to),
    snapshots(catalog.ids("reader_app"), ["active_installs_28d"], range.previous?.to ?? null),
    dailySeriesByProperty(ga4, "sessions", range.previous?.from ?? range.from, range.to),
    top(ga4, "page", "pageviews", range.from, range.to, 7),
    top(catalog.ids("youtube"), "video", "views", range.from, range.to, 7),
    top(catalog.ids("reader_app"), "book", "book_views", range.from, range.to, 7),
    top(catalog.ids("facebook"), "post", "engagements", range.from, range.to, 7),
  ]);

  const channels: Array<{ id: ChannelId; value: number; previous?: number; series: number[]; href: string }> = [
    { id: "web", value: web.current.pageviews, previous: web.previous.pageviews, series: web.series.pageviews, href: "/websites" },
    { id: "youtube", value: youtube.current.views, previous: youtube.previous.views, series: youtube.series.views, href: "/youtube" },
    { id: "facebook", value: facebook.current.views, previous: facebook.previous.views, series: facebook.series.views, href: "/facebook" },
    { id: "app", value: app.current.book_views, previous: app.previous.book_views, series: app.series.book_views, href: "/app" },
  ];
  const change = overviewChange(channels.map((channel) => ({ ...channel, label: CHANNELS[channel.id].label })));
  const totalViews = channels.reduce((sum, channel) => sum + channel.value, 0);
  // Compare totals only when every channel that has views also has a full previous period.
  const comparable = channels.every((channel) => !channel.value || channel.previous !== undefined);
  const previousViews = comparable ? channels.reduce((sum, channel) => sum + (channel.previous ?? 0), 0) || undefined : undefined;

  const sum = (values: Record<string, number>) => Object.values(values).reduce((total, value) => total + value, 0);
  const stats: Array<Stat & { href: string }> = [
    { label: msg("Website sessions"), href: "/websites", value: web.current.sessions, previous: web.previous.sessions, trend: web.series.sessions },
    { label: msg("Clicks from Google Search"), href: "/search", value: search.current.search_clicks, previous: search.previous.search_clicks, trend: search.series.search_clicks },
    {
      label: msg("YouTube watch time"), href: "/youtube",
      value: youtube.current.watch_minutes / 60,
      previous: youtube.previous.watch_minutes === undefined ? undefined : youtube.previous.watch_minutes / 60,
      format: "hours",
      trend: youtube.series.watch_minutes,
    },
    { label: msg("Facebook engagements"), href: "/facebook", value: facebook.current.engagements, previous: facebook.previous.engagements, trend: facebook.series.engagements },
    {
      label: msg("App installs active"), href: "/app",
      value: appNow.active_installs_28d ?? 0,
      previous: appBefore.active_installs_28d,
      trend: app.series.active_installs,
      note: msg("rolling 28 days"),
    },
    { label: msg("Subscribers and followers"), href: "/youtube", value: sum(audienceNow), previous: sum(audienceBefore) || undefined, note: msg("YouTube and Facebook") },
    { label: msg("Shop net sales"), href: "/shop", value: shop.current.net_cents, previous: shop.previous.net_cents, format: "usd", trend: shop.series.net_cents },
    { label: msg("Shop downloads"), href: "/shop", value: shop.current.downloads, previous: shop.previous.downloads, trend: shop.series.downloads },
  ];

  const sites = catalog.of("ga4").map((property) => {
    const daily = perSite.get(property.id);
    const series = bucketize(range, daily);
    const before = previousPeriod(range);
    const covered = before && daily ? [...daily.keys()].some((day) => day <= before.from) : false;
    const previous = before && covered ? bucketize(before, daily).reduce((a, b) => a + b, 0) : 0;
    return { property, sessions: series.reduce((a, b) => a + b, 0), previous: previous || undefined, series };
  });
  sites.sort((a, b) => b.sessions - a.sessions);

  return (
    <>
      <DashboardPageHeader title={msg("Overview")} range={range} demo={catalog.demo} />
      <PageContent>
        <div className="flex flex-col gap-4">
          <section className="bg-card grid gap-6 rounded-xl p-5 elevation-raised sm:p-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10">
            <div className="flex flex-col gap-2">
              <h2 className="text-ink-2 text-[13px]">{msg("Views across every channel")}</h2>
              <p className="text-5xl leading-none font-semibold tracking-tight sm:text-6xl"><AnimatedValue value={totalViews} /></p>
              <p className="flex flex-wrap items-center gap-x-1.5 text-[13px]">
                <DeltaLabel current={totalViews} previous={previousViews} className="text-[13px]" />
                {previousViews ? <span className="text-muted-foreground">{comparisonLabel(range)}</span> : null}
              </p>
              {change ? <p className="text-ink-2 text-[13px]">{change}</p> : null}
              <p className="text-muted-foreground mt-auto pt-2 text-xs leading-relaxed">{msg("Page views on the websites, video views on YouTube, content views on Facebook and book views in the app. One person can count in several.")}</p>
            </div>
            <div className="flex flex-col gap-3">
              <ShareBar
                label={msg("Share of views by channel")}
                parts={channels.map((channel) => ({ key: channel.id, label: CHANNELS[channel.id].label, value: channel.value, color: CHANNELS[channel.id].color }))}
              />
              <ul className="flex flex-col">
                {channels.map((channel) => (
                  <li key={channel.id} className="border-border border-b last:border-b-0">
                    <Link href={`${channel.href}?${rangeQuery(range)}`} className="hover:bg-muted/60 -mx-2 flex items-center gap-3 rounded-md px-2 py-2 text-[13px] transition-colors">
                      <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: CHANNELS[channel.id].color }} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate font-medium">{CHANNELS[channel.id].label}</span>
                      <DeltaLabel current={channel.value} previous={channel.previous} />
                      <span className="w-16 text-end font-semibold tabular-nums">{formatNumber(channel.value)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {stats.map((stat) => (
              <StatTile key={stat.label} stat={stat} href={`${stat.href}?${rangeQuery(range)}`} comparison={comparisonLabel(range)} />
            ))}
          </div>

          <TrendCard
            title={msg("Views by channel")}
            description={bucketDescription(range)}
            kind="bars"
            series={channels.map((channel) => ({ key: channel.id, label: CHANNELS[channel.id].label, color: CHANNELS[channel.id].color }))}
            data={web.labels.map((label, index) => ({ label, ...Object.fromEntries(channels.map((channel) => [channel.id, channel.series[index] ?? 0])) }))}
          />

          {sites.length ? (
            <section className="bg-card rounded-xl p-4 elevation-panel sm:p-5">
              <h2 className="mb-3 text-base leading-snug font-semibold">{msg("Websites")}</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-[13px]">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="py-1.5 pe-3 text-start font-medium">{msg("Site")}</th>
                      <th className="px-3 py-1.5 text-end font-medium">{msg("Sessions")}</th>
                      <th className="px-3 py-1.5 text-end font-medium">{msg("Change")}</th>
                      <th className="py-1.5 ps-3 text-end font-medium">{msg("Trend")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sites.map(({ property, sessions, previous, series }) => (
                      <tr key={property.id} className="border-border border-t">
                        <td className="py-2 pe-3">
                          <Link href={`/websites?site=${encodeURIComponent(property.id)}&${rangeQuery(range)}`} className="font-medium underline-offset-4 hover:underline">
                            {property.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-end font-medium tabular-nums">{formatValue(sessions)}</td>
                        <td className="px-3 py-2 text-end">
                          <DeltaLabel current={sessions} previous={previous} />
                        </td>
                        <td className="py-2 ps-3">
                          <Sparkline values={series} className="ml-auto" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ListCard title={msg("Top pages")} measure={msg("Page views")}>
              <BarList items={toItems(pages)} />
            </ListCard>
            <ListCard title={msg("Top videos")} measure={msg("Views")}>
              <BarList items={toItems(videos, { href: (row) => (row.key.startsWith("demo-") ? undefined : `https://www.youtube.com/watch?v=${row.key}`) })} empty={msg("Per-video views cover the last 35 days.")} />
            </ListCard>
            <ListCard title={msg("Top books in the app")} measure={msg("Book views")}>
              <BarList items={toItems(books)} />
            </ListCard>
            <ListCard title={msg("Top Facebook posts")} measure={msg("Reactions, comments, shares")}>
              <BarList items={toItems(posts, { href: (row) => (row.key.startsWith("http") ? row.key : undefined) })} />
            </ListCard>
          </div>
        </div>
      </PageContent>
    </>
  );
}
