import { msg } from "@/i18n";
import type { Metadata } from "next";
import { Suspense } from "react";
import type { BarListItem } from "@/components/charts/bar-list";
import type { Stat } from "@/components/charts/stat-tile";
import { PageTable } from "@/components/facebook/page-table";
import { PostTable } from "@/components/facebook/post-table";
import { PageContent } from "@/components/filter-transition";
import { comparisonLabel, DashboardPageHeader } from "@/components/page";
import { CHANNELS } from "@/config/channels";
import { engagementRate, pageRows, pageScope, reachMeasure } from "@/data/facebook-view";
import { countryName } from "@/data/infographic";
import { chartRows, loadCatalog, loadMetrics, pageFilters, toItems, top } from "@/data/load";
import {
  breakdownTotals,
  dailySeriesByProperty,
  firstDays,
  firstDaysByProperty,
  keyCounts,
  latestBreakdown,
  snapshots,
  snapshotsByProperty,
  topEntries,
  totalsByProperty,
} from "@/data/queries";
import { bucketize, formatDay, rangeQuery } from "@/data/range";
import { formatNumber, formatValue, perView } from "@/lib/format";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export const metadata: Metadata = { title: msg("Facebook") };

export default function FacebookPage({ searchParams }: PageProps<"/facebook">) {
  return (
    <Suspense fallback={<DashboardSkeleton variant="facebook" />}>
      <Facebook searchParams={searchParams} />
    </Suspense>
  );
}

const DAILY = ["views", "reach", "engagements", "new_follows", "unfollows", "video_views", "video_view_ms", "video_views_30s", "page_visits", "views_followers", "views_non_followers"];
const POST_MEASURES = ["engagements", "views", "reactions", "comments", "shares"];
const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0);

async function Facebook({ searchParams }: Pick<PageProps<"/facebook">, "searchParams">) {
  const { user, range, site } = await pageFilters(searchParams, ["facebook"]);
  const { PageHeader, Stats, Trend, Ranking, Section, NotConnected } = resolveKit(user.theme);
  const catalog = await loadCatalog();
  const pages = catalog.of("facebook");
  if (!pages.length) {
    return (
      <>
        <DashboardPageHeader Header={PageHeader} title={msg("Facebook")} range={range} demo={catalog.demo} />
        <NotConnected source="Facebook">{msg("Set META_ACCESS_TOKEN to a long-lived token from your own Meta app. Every Page that token manages is picked up automatically.")}</NotConnected>
      </>
    );
  }

  const scope = pageScope(pages, site);
  const { ids } = scope;
  const several = ids.length > 1;
  const previous = range.previous;
  const rolling = reachMeasure(range.days);
  const counted = ["followers_total", ...(rolling ? [rolling] : [])];
  const [facebook, now, before, starts, posts, postsByPage, previousPostsByPage, postsWithSplit, engagedBy, totals, previousTotals, pageStarts, followersNow, followersBefore, pageViews] =
    await Promise.all([
      loadMetrics(ids, DAILY, range),
      snapshots(ids, counted, range.to),
      snapshots(ids, counted, previous?.to ?? null),
      firstDays(ids, ["views", "views_followers"]),
      topEntries(ids, "post", "engagements", POST_MEASURES, range.from, range.to, 10),
      keyCounts(ids, "post", "engagements", range.from, range.to),
      previous ? keyCounts(ids, "post", "engagements", previous.from, previous.to) : Promise.resolve(new Map<string, number>()),
      keyCounts(ids, "post", "reactions", range.from, range.to),
      breakdownTotals(ids, "post", ["engagements", "reactions", "comments", "shares"], range.from, range.to),
      several ? totalsByProperty(ids, ["views", "engagements", "new_follows"], range.from, range.to) : Promise.resolve(new Map()),
      several && previous ? totalsByProperty(ids, ["views"], previous.from, previous.to) : Promise.resolve(new Map()),
      several ? firstDaysByProperty(ids, ["views"]) : Promise.resolve(new Map()),
      several ? snapshotsByProperty(ids, ["followers_total"], range.to) : Promise.resolve(new Map()),
      several ? snapshotsByProperty(ids, ["followers_total"], previous?.to ?? null) : Promise.resolve(new Map()),
      several ? dailySeriesByProperty(ids, "views", range.from, range.to) : Promise.resolve(new Map()),
    ]);

  const { current } = facebook;
  const postCount = sum(postsByPage.values());
  // Post counts compare only when the previous period is inside the collected history.
  const postsComparable = previous !== null && starts.views !== undefined && starts.views <= previous.from;
  const previousPostCount = postsComparable ? sum(previousPostsByPage.values()) : undefined;
  const rate = engagementRate(current.engagements, current.views);

  // Followers and everyone else: the split is collected from a later day than plain views.
  const followerViews = current.views_followers ?? 0;
  const otherViews = current.views_non_followers ?? 0;
  const splitViews = followerViews + otherViews;
  const splitFrom = starts.views_followers;
  const splitCoversRange = splitFrom !== undefined && splitFrom <= range.from;
  const reachShare = splitViews ? otherViews / splitViews : undefined;

  // Unique people can't be added up across days, so the rolling count Meta keeps is shown when it fits.
  const perDay = (total: number | undefined) => (total === undefined ? undefined : total / range.days);
  const rollingDays = rolling === "reach_7d" ? 7 : 28;
  const reach: Stat = rolling && now[rolling] !== undefined
    ? {
        label: msg("People reached"),
        value: now[rolling],
        previous: before[rolling],
        note: several ? msg("last {days} days, added up across Pages", { days: rollingDays }) : msg("last {days} days", { days: rollingDays }),
      }
    : {
        label: msg("People reached per day"),
        value: perDay(current.reach) ?? 0,
        previous: perDay(facebook.previous.reach),
        trend: facebook.series.reach,
        note: msg("daily average"),
      };

  const netFollows = (current.new_follows ?? 0) - (current.unfollows ?? 0);
  const stats: Stat[] = [
    {
      label: msg("Content views"),
      value: current.views,
      previous: facebook.previous.views,
      trend: facebook.series.views,
      note: splitCoversRange && reachShare !== undefined ? msg("{percent} by people who don’t follow", { percent: formatValue(reachShare, "percent") }) : undefined,
    },
    reach,
    {
      label: msg("Engagements"),
      value: current.engagements,
      previous: facebook.previous.engagements,
      trend: facebook.series.engagements,
      note: rate === undefined ? undefined : msg("{percent} of views", { percent: formatValue(rate, "percent") }),
    },
    {
      label: msg("Followers"),
      value: now.followers_total ?? 0,
      previous: before.followers_total,
      note: current.unfollows
        ? msg("{newCount} new, {lostCount} left", { newCount: formatNumber(current.new_follows ?? 0), lostCount: formatNumber(current.unfollows) })
        : msg("{count} new in this period", { count: formatNumber(current.new_follows ?? 0) }),
    },
  ];

  // Video: plays of 3 seconds or more, and the time they were watched (Meta reports milliseconds).
  const minutes = (milliseconds: number | undefined) => (milliseconds === undefined ? undefined : milliseconds / 60_000);
  const watched = minutes(current.video_view_ms) ?? 0;
  if (current.video_views || facebook.previous.video_views) {
    const longer = current.video_views_30s ? msg("{count} for 30 seconds or more", { count: formatNumber(current.video_views_30s) }) : "";
    stats.push({ label: msg("Video views"), value: current.video_views ?? 0, previous: facebook.previous.video_views, trend: facebook.series.video_views, note: [msg("played 3 seconds or more"), longer].filter(Boolean).join(" · ") });
  }
  if (watched || facebook.previous.video_view_ms) {
    stats.push({
      label: msg("Minutes of video watched"),
      value: watched,
      previous: minutes(facebook.previous.video_view_ms),
      trend: facebook.series.video_view_ms,
      note: current.video_views ? perView(watched, current.video_views) : undefined,
    });
  }

  const pageNames = new Map(pages.map((page) => [page.id, page.name]));
  const params = await searchParams;
  const kept = typeof params.range === "string" ? rangeQuery(range) : "";
  const hrefFor = (id: string) => `/facebook?${[kept, `site=${encodeURIComponent(id)}`].filter(Boolean).join("&")}`;
  const rows = several
    ? pageRows({
        pages: pages.filter((page) => ids.includes(page.id)),
        totals,
        previousTotals,
        firstDays: pageStarts,
        followersNow,
        followersBefore,
        posts: postsByPage,
        previousPosts: previousPostsByPage,
        trends: new Map(ids.map((id) => [id, bucketize(range, pageViews.get(id))])),
        previousFrom: previous?.from ?? null,
      })
    : [];

  const scopeText = scope.selected ? scope.selected.name : msg("{count} Pages together", { count: formatNumber(ids.length) });
  const splitPosts = sum(postsWithSplit.values());
  const rankings: Array<{ title: string; measure: string; items: BarListItem[] }> = [];
  if (splitViews) {
    rankings.push({
      title: msg("Who saw the content"),
      measure: splitCoversRange ? msg("Content views") : msg("Content views since {date}", { date: formatDay(splitFrom!) }),
      items: [
        { key: "others", label: msg("People who don't follow"), value: otherViews },
        { key: "followers", label: msg("Followers"), value: followerViews },
      ],
    });
  }
  if (splitPosts) {
    rankings.push({
      title: msg("How people engaged"),
      measure: splitPosts < postCount ? msg("On {count} of {total} posts", { count: formatNumber(splitPosts), total: formatNumber(postCount) }) : msg("On posts from this period"),
      items: [
        { key: "reactions", label: msg("Reactions"), value: engagedBy.reactions ?? 0 },
        { key: "comments", label: msg("Comments"), value: engagedBy.comments ?? 0 },
        { key: "shares", label: msg("Shares"), value: engagedBy.shares ?? 0 },
      ],
    });
  }
  const activity = [
    { key: "page_visits", label: msg("Page visits"), value: current.page_visits ?? 0 },
  ].filter((item) => item.value > 0);
  if (activity.length) rankings.push({ title: msg("Other activity"), measure: msg("Total in period"), items: activity });
  const [followerCountries, reels] = await Promise.all([
    latestBreakdown(ids, "follower_country", "followers", range.to),
    top(ids, "reel", "plays", range.from, range.to, 8),
  ]);
  if (followerCountries.size) {
    const largest = [...followerCountries].sort((a, b) => b[1] - a[1]).slice(0, 8);
    rankings.push({ title: msg("Where followers live"), measure: msg("Followers on {date}", { date: formatDay(range.to) }), items: largest.map(([key, value]) => ({ key, label: countryName(key), value })) });
  }
  if (reels.length) rankings.push({ title: msg("Most played reels"), measure: msg("Plays so far, of reels posted in this period"), items: toItems(reels) });

  const hasUnfollows = (current.unfollows ?? 0) > 0;
  const perPost = postCount && engagedBy.engagements !== undefined ? Math.round(engagedBy.engagements / postCount) : undefined;
  const postsText = [
    postCount === 1
      ? (several ? msg("1 post published across the Pages") : msg("1 post published"))
      : (several ? msg("{count} posts published across the Pages", { count: formatNumber(postCount) }) : msg("{count} posts published", { count: formatNumber(postCount) })),
    previousPostCount !== undefined && range.previousText ? msg(", {count} in {period}", { count: formatNumber(previousPostCount), period: range.previousText }) : "",
    perPost !== undefined ? msg(". Each drew {count} reactions, comments and shares on average", { count: formatNumber(perPost) }) : "",
    ".",
  ].join("");

  return (
    <>
      <DashboardPageHeader Header={PageHeader} title={msg("Facebook")} range={range} sites={scope.options} site={scope.site} siteLabel={msg("Page")} demo={catalog.demo} />
      <PageContent>
        <div className="flex flex-col gap-4">
          <Stats stats={stats} comparison={comparisonLabel(range)} />
          {rows.length ? (
            <Section title={msg("Pages")} description={msg("Each Page in this period, most viewed first. Choose a name to see only that Page.")}>
              <PageTable rows={rows} hrefFor={hrefFor} />
            </Section>
          ) : null}
          <Trend
            title={msg("Content views")}
            description={scopeText}
            kind="area"
            series={[{ key: "views", label: msg("Content views"), color: CHANNELS.facebook.color }]}
            data={chartRows(facebook, { views: "views" })}
          />
          <Section title={msg("Top posts")} description={postsText}>
            <PostTable posts={posts} pageNames={pageNames} showPage={several} />
          </Section>
          <Trend
            title={hasUnfollows ? msg("Follows and unfollows") : msg("New follows")}
            description={hasUnfollows ? msg("{count} net in this period", { count: (netFollows >= 0 ? "+" : "−") + formatNumber(Math.abs(netFollows)) }) : scopeText}
            kind="bars"
            series={[
              { key: "follows", label: msg("New follows"), color: CHANNELS.facebook.color },
              ...(hasUnfollows ? [{ key: "unfollows", label: msg("Unfollows"), color: "color-mix(in oklab, var(--muted-foreground) 55%, transparent)" }] : []),
            ]}
            data={chartRows(facebook, { follows: "new_follows", unfollows: (facebook.series.unfollows ?? []).map((value) => -value) })}
          />
          {rankings.length ? (
            <div className={`grid grid-cols-1 gap-4 ${rankings.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
              {rankings.map((ranking) => <Ranking key={ranking.title} title={ranking.title} measure={ranking.measure} items={ranking.items} />)}
            </div>
          ) : null}
        </div>
      </PageContent>
    </>
  );
}
