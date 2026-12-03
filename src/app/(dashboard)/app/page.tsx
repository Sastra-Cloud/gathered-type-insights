import { msg, uiLocale } from "@/i18n";
import { readIdentity } from "@/config/identity";
import { connection } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { Stat } from "@/components/charts/stat-tile";
import { PageContent } from "@/components/filter-transition";
import { comparisonLabel, DashboardPageHeader } from "@/components/page";
import { CHANNELS, platformLabel } from "@/config/channels";
import { chartRows, loadCatalog, loadMetrics, pageFilters, toItems, top, topDailyAverage } from "@/data/load";
import { allTimeTotal, counterGrowth, rankCounters, undatedNote, withoutBookShare, withoutShare } from "@/data/counters";
import type { TopRow } from "@/data/queries";
import { breakdownReadings, dailySeries, snapshots } from "@/data/queries";
import { formatDay } from "@/data/range";
import { addDays } from "@/lib/dates";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return { title: readIdentity(process.env).app };
}

/** Every daily figure this page reads. */
const APP_METRICS = [
  "active_installs", "new_installs", "listening_seconds",
  "book_views", "audio_starts", "audio_sessions", "audio_completions", "audio_resumes",
  "ebook_opens", "ebook_completions",
  "download_starts", "downloads", "download_failures",
  "devotional_views", "devotional_engagements",
  "searches", "search_result_opens", "searches_without_results",
  "bookmarks", "purchase_clicks", "notification_opens",
];

/**
 * Running totals Strapi keeps on every published book. Every app version updates them, including
 * builds without the opt-in analytics, so they show activity from everyone using the app. The
 * Gathered Type website updates them too; its share is subtracted (see the Books page).
 */
const COUNTERS = [
  { metric: "lifetime_views", label: msg("Book views"), ranking: "Most viewed books" },
  { metric: "lifetime_audio_plays", label: msg("Audio plays"), ranking: "Most played audiobooks" },
  { metric: "lifetime_book_opens", label: msg("eBook opens"), ranking: "Most opened eBooks" },
  { metric: "lifetime_downloads", label: msg("Downloads"), ranking: "Most downloaded books" },
];

/** The Gathered Type website's share of a counter. */
const webShare = (metric: string) => metric.replace(/^lifetime_/, "lifetime_web_");
const COUNTER_METRICS = COUNTERS.flatMap(({ metric }) => [metric, webShare(metric)]);

/** "chapter_changed" becomes "Chapter changed". */
const titleCase = (key: string) => key.replace(/[_-]+/g, " ").replace(/^./, (letter) => letter.toUpperCase());

export default function AppPage({ searchParams }: PageProps<"/app">) {
  return (
    <Suspense fallback={<DashboardSkeleton variant="app" />}>
      <AppContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AppContent({ searchParams }: Pick<PageProps<"/app">, "searchParams">) {
  const { user, range } = await pageFilters(searchParams, ["reader_app"]);
  const { PageHeader, Stats, Trend, Ranking, NotConnected } = resolveKit(user.theme);
  const catalog = await loadCatalog();
  const { app: appName } = readIdentity(process.env);
  const ids = catalog.ids("reader_app");
  if (!ids.length) {
    return (
      <>
        <DashboardPageHeader Header={PageHeader} title={appName} range={range} demo={catalog.demo} />
        <NotConnected source={appName}>{msg("Set READER_APP_API_URL and READER_APP_INSIGHTS_TOKEN. The Strapi backend needs its read-only insights endpoint deployed first.")}</NotConnected>
      </>
    );
  }

  const counterFrom = addDays(range.previous?.from ?? range.from, -45);
  const [counterReadings, bookReadings, app, now, before, viewed, listened, listeningTime, opened, downloaded, purchased, devotionals, surfaces, platforms, versions, audioDepth, ebookDepth, mediaSources, downloadProblems] =
    await Promise.all([
      dailySeries(ids, COUNTER_METRICS, counterFrom, addDays(range.to, 1)),
      breakdownReadings(ids, "book", COUNTER_METRICS, addDays(range.from, -45), addDays(range.to, 1)),
      loadMetrics(ids, APP_METRICS, range),
      snapshots(ids, ["active_installs_28d", "published_books"], range.to),
      snapshots(ids, ["active_installs_28d"], range.previous?.to ?? null),
      top(ids, "book", "book_views", range.from, range.to, 10),
      top(ids, "book", "audio_starts", range.from, range.to, 10),
      top(ids, "book", "listening_seconds", range.from, range.to, 10),
      top(ids, "book", "ebook_opens", range.from, range.to, 10),
      top(ids, "book", "downloads", range.from, range.to, 10),
      top(ids, "book", "purchase_clicks", range.from, range.to, 10),
      top(ids, "devotional", "devotional_views", range.from, range.to, 10),
      top(ids, "surface", "book_views", range.from, range.to, 10),
      topDailyAverage(ids, "platform", "active_installs", range.from, range.to, 5),
      topDailyAverage(ids, "app_version", "active_installs", range.from, range.to, 8),
      top(ids, "progress", "audio_progress_milestones", range.from, range.to, 10),
      top(ids, "progress", "ebook_progress_milestones", range.from, range.to, 10),
      top(ids, "media_source", "audio_starts", range.from, range.to, 5),
      top(ids, "reason", "download_failures", range.from, range.to, 10),
    ]);

  const { current: c, previous: p, series, days: bucketDays } = app;
  const hours = (seconds: number | undefined) => (seconds === undefined ? undefined : seconds / 3600);
  // Daily unique counts cannot be summed into a week or month, so those points show the daily average.
  const averaged = (values: number[]) => values.map((value, index) => value / (bucketDays[index] || 1));
  const session = (seconds: number | undefined, sessions: number | undefined) =>
    seconds !== undefined && sessions ? seconds / sessions : undefined;
  const sessionTrend = series.listening_seconds.map((seconds, index) => (series.audio_sessions[index] ? seconds / series.audio_sessions[index] : 0));

  const stats: Stat[] = [
    { label: msg("Active installs"), value: now.active_installs_28d ?? 0, previous: before.active_installs_28d, trend: averaged(series.active_installs), note: msg("rolling 28 days") },
    { label: msg("New installs"), value: c.new_installs, previous: p.new_installs, trend: series.new_installs, note: msg("first seen") },
    { label: msg("Book views"), value: c.book_views, previous: p.book_views, trend: series.book_views },
    { label: msg("Listening time"), value: hours(c.listening_seconds) ?? 0, previous: hours(p.listening_seconds), format: "hours", trend: series.listening_seconds },
    { label: msg("Audiobooks started"), value: c.audio_starts, previous: p.audio_starts, trend: series.audio_starts },
    { label: msg("eBooks opened"), value: c.ebook_opens, previous: p.ebook_opens, trend: series.ebook_opens },
    { label: msg("Average listening session"), value: session(c.listening_seconds, c.audio_sessions) ?? 0, previous: session(p.listening_seconds, p.audio_sessions), format: "duration", trend: sessionTrend },
    { label: msg("Purchase links opened"), value: c.purchase_clicks, previous: p.purchase_clicks, trend: series.purchase_clicks },
  ];

  const counters: Stat[] = COUNTERS.flatMap(({ metric, label }) => {
    const growth = counterGrowth(withoutShare(counterReadings.get(metric), counterReadings.get(webShare(metric))), range);
    if (growth.latest === undefined) return [];
    // "All time" is the whole total, including what was counted before daily readings began.
    if (range.id === "all") return [{ label, value: allTimeTotal(growth) ?? 0, trend: growth.series, note: undatedNote(growth) }];
    const total = msg("{count} since counting began", { count: new Intl.NumberFormat(uiLocale).format(growth.latest) });
    return [{
      label,
      value: growth.gained ?? 0,
      previous: growth.previousGained,
      trend: growth.series,
      note: growth.gained === undefined ? msg("{total}; needs a second daily reading", { total }) : growth.since ? msg("since {date} · {total}", { date: formatDay(growth.since), total }) : total,
    }];
  });

  const counterRankings = COUNTERS.map(({ metric, label, ranking }) => {
    const ranked = rankCounters(withoutBookShare(bookReadings.get(metric), bookReadings.get(webShare(metric))), range);
    return { title: ranking, measure: ranked.basis === "period" ? msg("{label} in this period", { label }) : msg("{label}, all time", { label }), items: toItems(ranked.items) };
  }).filter((ranking) => ranking.items.length);

  const activity = [
    { key: "audio_starts", label: msg("Audiobooks started"), value: c.audio_starts },
    { key: "audio_completions", label: msg("Audiobooks finished"), value: c.audio_completions },
    { key: "audio_resumes", label: msg("Listening resumed"), value: c.audio_resumes },
    { key: "ebook_opens", label: msg("eBooks opened"), value: c.ebook_opens },
    { key: "ebook_completions", label: msg("eBooks finished"), value: c.ebook_completions },
    { key: "download_starts", label: msg("Downloads started"), value: c.download_starts },
    { key: "downloads", label: msg("Recorded download completions"), value: c.downloads },
    { key: "download_failures", label: msg("Downloads that failed"), value: c.download_failures },
    { key: "devotional_views", label: msg("Devotionals read"), value: c.devotional_views },
    { key: "devotional_engagements", label: msg("Devotional interactions"), value: c.devotional_engagements },
    { key: "searches", label: msg("Searches"), value: c.searches },
    { key: "search_result_opens", label: msg("Search results opened"), value: c.search_result_opens },
    { key: "bookmarks", label: msg("Bookmarks added"), value: c.bookmarks },
    { key: "notification_opens", label: msg("Notifications opened"), value: c.notification_opens },
  ].filter((item) => item.value > 0);

  const share = (part: number, whole: number) => (whole > 0 ? part / whole : undefined);
  const followThrough = [
    { key: "audio_finish", label: msg("Audiobooks finished"), value: share(c.audio_completions, c.audio_starts) },
    { key: "ebook_finish", label: msg("eBooks finished"), value: share(c.ebook_completions, c.ebook_opens) },
    { key: "audio_resume", label: msg("Listening that resumed earlier progress"), value: share(c.audio_resumes, c.audio_starts) },
    { key: "download_success", label: msg("Downloads completed"), value: share(c.downloads, c.download_starts) },
    { key: "search_open", label: msg("Searches that opened a result"), value: share(c.search_result_opens, c.searches) },
    { key: "search_empty", label: msg("Searches with no results"), value: share(c.searches_without_results, c.searches) },
  ].flatMap((item) => (item.value === undefined ? [] : [{ ...item, value: item.value }]));

  const byPercent = (rows: TopRow[]) => [...rows].sort((left, right) => Number(left.key) - Number(right.key));
  const depth = (rows: TopRow[]) => toItems(byPercent(rows), { label: (row) => msg("Reached {percent}", { percent: row.label ?? `${row.key}%` }) });
  const asHours = (rows: TopRow[]) => rows.map((row) => ({ ...row, value: row.value / 3600 }));

  return (
    <>
      <DashboardPageHeader Header={PageHeader} title={appName} range={range} demo={catalog.demo} />
      <PageContent>
        <div className="flex flex-col gap-4">
          <Link href="/shop/downloads" className="self-start text-sm underline underline-offset-4">{msg("Download history")}</Link>
          {counters.length ? (
            <section className="flex flex-col gap-2" aria-labelledby="app-counters">
              <div>
                <h2 id="app-counters" className="text-base leading-snug font-semibold">{msg("Everyone using the app")}</h2>
                <p className="text-muted-foreground text-[13px]">{msg("The book counters every app version updates")}{now.published_books ? msg(", across {count} published books", { count: now.published_books.toLocaleString(uiLocale) }) : ""}{msg(". Each day is the rise between two daily readings")}{range.id === "all" ? msg("; All time also includes what they held before the first reading") : ""}.
                </p>
              </div>
              <Stats stats={counters} comparison={comparisonLabel(range)} />
              {counterRankings.length ? (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {counterRankings.map((ranking) => (
                    <Ranking key={ranking.title} title={ranking.title} measure={ranking.measure} items={ranking.items} />
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
          <section className="flex flex-col gap-2" aria-labelledby="app-analytics">
            <div>
              <h2 id="app-analytics" className="text-base leading-snug font-semibold">{msg("Opt-in analytics")}</h2>
              <p className="text-muted-foreground text-[13px]">{msg("Sent only by app versions with the analytics consent prompt, and only by people who allow it.")}</p>
            </div>
            <Stats stats={stats} comparison={comparisonLabel(range)} />
          </section>
          <Trend
            title={msg("What people do in the app")}
            description={msg("Anonymous, opt-in events. The app keeps 90 days of history; this dashboard keeps what it has collected.")}
            kind="line"
            series={[
              { key: "book_views", label: msg("Book views"), color: CHANNELS.app.color },
              { key: "audio_starts", label: msg("Audiobooks started"), color: "var(--chart-1)" },
              { key: "ebook_opens", label: msg("eBooks opened"), color: "var(--chart-3)" },
            ]}
            data={chartRows(app, { book_views: "book_views", audio_starts: "audio_starts", ebook_opens: "ebook_opens" })}
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Ranking title={msg("Most viewed books")} measure={msg("Book views")} items={toItems(viewed)} />
            <Ranking title={msg("Most listened books")} measure={msg("Audiobooks started")} items={toItems(listened)} />
            <Ranking title={msg("Longest listening")} measure={msg("Hours listened")} format="hours" items={toItems(asHours(listeningTime))} />
            <Ranking title={msg("Most opened eBooks")} measure={msg("eBooks opened")} items={toItems(opened)} />
            <Ranking title={msg("Most downloaded books")} measure={msg("Download completions")} items={toItems(downloaded)} />
            <Ranking title={msg("Most purchase links opened")} measure={msg("Purchase links opened")} items={toItems(purchased)} />
            <Ranking title={msg("Activity")} measure={msg("Total in period")} items={activity} />
            <Ranking title={msg("Follow-through")} measure={msg("Share of the step before")} format="percent" items={followThrough} />
            <Ranking title={msg("How far people listen")} measure={msg("Audiobook milestones")} items={depth(audioDepth)} />
            <Ranking title={msg("How far people read")} measure={msg("eBook milestones")} items={depth(ebookDepth)} />
            <Ranking title={msg("Streamed or downloaded")} measure={msg("Audiobooks started")} items={toItems(mediaSources, { label: (row) => titleCase(row.key) })} />
            <Ranking title={msg("Download problems")} measure={msg("Failed downloads")} items={toItems(downloadProblems, { label: (row) => titleCase(row.key) })} />
            <Ranking title={msg("Where book views start")} measure={msg("Book views by screen")} items={toItems(surfaces, { label: (row) => titleCase(row.key) })} />
            <Ranking title={msg("Most read devotionals")} measure={msg("Devotionals read")} items={toItems(devotionals)} />
            <Ranking title={msg("Platforms")} measure={msg("Average daily active installs")} items={toItems(platforms, { label: (row) => platformLabel(row.key) })} />
            <Ranking title={msg("App versions")} measure={msg("Average daily active installs")} items={toItems(versions)} />
          </div>
        </div>
      </PageContent>
    </>
  );
}
