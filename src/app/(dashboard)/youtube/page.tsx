import { msg } from "@/i18n";
import type { Metadata } from "next";
import { Suspense } from "react";
import type { Stat } from "@/components/charts/stat-tile";
import { PageContent } from "@/components/filter-transition";
import { comparisonLabel, DashboardPageHeader } from "@/components/page";
import { CHANNELS, trafficSourceLabel } from "@/config/channels";
import { chartRows, loadCatalog, loadMetrics, pageFilters, toItems, top } from "@/data/load";
import { countryName } from "@/data/infographic";
import { snapshots } from "@/data/queries";
import { formatNumber, perView } from "@/lib/format";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export const metadata: Metadata = { title: msg("YouTube") };

const AUDIENCE: Record<string, string> = { SUBSCRIBED: "Subscribers", UNSUBSCRIBED: "People who don't subscribe" };
const FORMATS: Record<string, string> = { SHORTS: "Shorts", VIDEO_ON_DEMAND: "Videos", LIVE_STREAM: "Live streams", STORY: "Stories", UNSPECIFIED: "Other" };

export default function YouTubePage({ searchParams }: PageProps<"/youtube">) {
  return (
    <Suspense fallback={<DashboardSkeleton variant="youtube" />}>
      <YouTube searchParams={searchParams} />
    </Suspense>
  );
}

async function YouTube({ searchParams }: Pick<PageProps<"/youtube">, "searchParams">) {
  const { user, range } = await pageFilters(searchParams, ["youtube"]);
  const { PageHeader, Stats, Trend, Ranking, NotConnected } = resolveKit(user.theme);
  const catalog = await loadCatalog();
  const ids = catalog.ids("youtube");
  if (!ids.length) {
    return (
      <>
        <DashboardPageHeader Header={PageHeader} title={msg("YouTube")} range={range} demo={catalog.demo} />
        <NotConnected source="YouTube">{msg("Set YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET and YOUTUBE_REFRESH_TOKEN for watch time and traffic sources, or YOUTUBE_API_KEY with YOUTUBE_CHANNEL_IDS for public counts only.")}</NotConnected>
      </>
    );
  }

  const [youtube, now, before, videos, sources, countries, audience, formats] = await Promise.all([
    loadMetrics(ids, ["views", "watch_minutes", "subscribers_gained", "subscribers_lost", "likes", "comments", "shares", "engaged_views"], range),
    snapshots(ids, ["subscribers_total"], range.to),
    snapshots(ids, ["subscribers_total"], range.previous?.to ?? null),
    top(ids, "video", "views", range.from, range.to, 10),
    top(ids, "traffic_source", "views", range.from, range.to, 8),
    top(ids, "country", "views", range.from, range.to, 10),
    top(ids, "subscribed_status", "views", range.from, range.to, 4),
    top(ids, "content_type", "views", range.from, range.to, 6),
  ]);

  const hours = (minutes: number | undefined) => (minutes === undefined ? undefined : minutes / 60);
  const net = (values: Record<string, number>) =>
    values.subscribers_gained === undefined ? undefined : values.subscribers_gained - (values.subscribers_lost ?? 0);
  const interactions = (values: Record<string, number>) =>
    values.likes === undefined ? undefined : values.likes + (values.comments ?? 0) + (values.shares ?? 0);

  const stats: Stat[] = [
    { label: msg("Views"), value: youtube.current.views, previous: youtube.previous.views, trend: youtube.series.views },
    {
      label: msg("Watch time"),
      value: hours(youtube.current.watch_minutes) ?? 0,
      previous: hours(youtube.previous.watch_minutes),
      format: "hours",
      trend: youtube.series.watch_minutes,
      note: youtube.current.watch_minutes
        ? youtube.current.views
          ? msg("{count} minutes, {perView}", { count: formatNumber(youtube.current.watch_minutes), perView: perView(youtube.current.watch_minutes, youtube.current.views) })
          : msg("{count} minutes", { count: formatNumber(youtube.current.watch_minutes) })
        : undefined,
    },
    { label: msg("Subscribers"), value: now.subscribers_total ?? 0, previous: before.subscribers_total, note: msg("{count} net in this period", { count: (net(youtube.current)! >= 0 ? "+" : "") + formatNumber(net(youtube.current) ?? 0) }) },
    { label: msg("Likes, comments and shares"), value: interactions(youtube.current) ?? 0, previous: interactions(youtube.previous), trend: youtube.series.likes },
  ];
  if (youtube.current.engaged_views || youtube.previous.engaged_views) {
    stats.splice(1, 0, {
      label: msg("Engaged views"),
      value: youtube.current.engaged_views ?? 0,
      previous: youtube.previous.engaged_views,
      trend: youtube.series.engaged_views,
      note: msg("played past the start"),
    });
  }

  return (
    <>
      <DashboardPageHeader Header={PageHeader} title={msg("YouTube")} range={range} demo={catalog.demo} />
      <PageContent>
        <div className="flex flex-col gap-4">
          <Stats stats={stats} comparison={comparisonLabel(range)} />
          <Trend
            title={msg("Views")}
            description={catalog.of("youtube").map((channel) => channel.name).join(", ")}
            kind="area"
            series={[{ key: "views", label: msg("Views"), color: CHANNELS.youtube.color }]}
            data={chartRows(youtube, { views: "views" })}
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Ranking title={msg("Top videos")} measure={msg("Views")}
                items={toItems(videos, { href: (row) => (row.key.startsWith("demo-") ? undefined : `https://www.youtube.com/watch?v=${row.key}`) })}
                empty={msg("Per-video views cover the last 35 days.")} />
            <Ranking title={msg("How viewers find the videos")} measure={msg("Views")} items={toItems(sources, { label: (row) => trafficSourceLabel(row.key) })} />
            {countries.length ? <Ranking title={msg("Where viewers are")} measure={msg("Views")} items={toItems(countries, { label: (row) => countryName(row.key) })} /> : null}
            {audience.length ? <Ranking title={msg("Who watched")} measure={msg("Views")} items={toItems(audience, { label: (row) => AUDIENCE[row.key] ?? row.key })} /> : null}
            {formats.length ? <Ranking title={msg("Shorts, videos and live")} measure={msg("Views")} items={toItems(formats, { label: (row) => FORMATS[row.key] ?? row.key })} /> : null}
          </div>
        </div>
      </PageContent>
    </>
  );
}
