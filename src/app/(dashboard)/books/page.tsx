import { msg, uiLocale } from "@/i18n";
import { readIdentity } from "@/config/identity";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { Stat } from "@/components/charts/stat-tile";
import { PageContent } from "@/components/filter-transition";
import { comparisonLabel, DashboardPageHeader } from "@/components/page";
import { CCR_UNDATED_EBOOKS, ccrLinkMetric, type CcrLink } from "@/collectors/ccr-downloads";
import { EBOOK_DOWNLOADS } from "@/collectors/ebook-downloads";
import { CHANNELS } from "@/config/channels";
import { COUNTER_METRICS, COUNTERS, latestReading, loadDownloads, webShare } from "@/data/books";
import { allTimeTotal, counterGrowth, rankCounters, undatedNote, withoutBookShare, type CounterGrowth } from "@/data/counters";
import { loadCatalog, loadMetrics, pageFilters, toItems, top } from "@/data/load";
import { breakdownReadings, firstDays, snapshots } from "@/data/queries";
import { formatDay } from "@/data/range";
import { addDays, type Day } from "@/lib/dates";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export const metadata: Metadata = { title: msg("Books") };

/** CCR's other links, by what a visitor does. CCR keeps only a lifetime counter for each, read daily. */
const CCR_GROUPS: Array<{ label: string; links: CcrLink[] }> = [
  { label: msg("Listen clicks"), links: ["audio", "missionary_audio"] },
  { label: msg("Watch clicks"), links: ["video", "video_lessons"] },
  { label: msg("Purchase clicks"), links: ["purchase", "english_purchase", "english_kindle"] },
  { label: msg("Missionary resource downloads"), links: ["missionary_download"] },
  { label: msg("Other link clicks"), links: ["external", "missionary_external"] },
];

export default function BooksPage({ searchParams }: PageProps<"/books">) {
  return (
    <Suspense fallback={<DashboardSkeleton variant="books" />}>
      <Books searchParams={searchParams} />
    </Suspense>
  );
}

const count = new Intl.NumberFormat(uiLocale);

/** "since Nov 21 · 878 since counting began", the way the App page labels its counters. */
function counterNote(growth: CounterGrowth) {
  if (growth.latest === undefined) return msg("no reading yet");
  const total = msg("{count} since counting began", { count: count.format(growth.latest) });
  if (growth.gained === undefined) return msg("{total}; needs a second daily reading", { total });
  return growth.since ? msg("since {date} · {total}", { date: formatDay(growth.since), total }) : total;
}

/** Several running totals added day by day, on the days every one of them was read. */
function sumReadings(series: Array<Map<Day, number> | undefined>) {
  const present = series.filter((readings): readings is Map<Day, number> => readings !== undefined);
  const result = new Map<Day, number>();
  if (!present.length) return result;
  for (const day of present[0].keys()) {
    if (present.every((readings) => readings.has(day))) result.set(day, present.reduce((sum, readings) => sum + readings.get(day)!, 0));
  }
  return result;
}

/** "5,223 listen clicks, 1,677 watch clicks and 2,651 purchase clicks". */
function listAmounts(items: Array<{ value: number; what: string }>) {
  const parts = items.map((item) => `${count.format(item.value)} ${item.what}`);
  if (uiLocale !== "en") return new Intl.ListFormat(uiLocale, { type: "conjunction" }).format(parts);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}

/** "/files/John%20(Khmer).pdf" becomes "John (Khmer).pdf". */
function fileLabel(path: string) {
  const name = path.split(/[?#]/)[0].split("/").filter(Boolean).at(-1) ?? path;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

async function Books({ searchParams }: Pick<PageProps<"/books">, "searchParams">) {
  const { user, range } = await pageFilters(searchParams, ["ga4", "landing_downloads", "ccr_downloads", "book_shop", "reader_app"]);
  const { PageHeader, Stats, Trend, Ranking, Section, NotConnected } = resolveKit(user.theme);
  const catalog = await loadCatalog();
  const web = catalog.ids("ga4");
  const landing = catalog.ids("landing_downloads");
  const ccr = catalog.ids("ccr_downloads");
  const forms = [...landing, ...ccr];
  const identity = readIdentity(process.env);
  const website = identity.website || msg("{organization} website", { organization: identity.organization });
  const shop = catalog.ids("book_shop");
  const app = catalog.ids("reader_app");

  if (!web.length && !forms.length && !shop.length && !app.length) {
    return (
      <>
        <DashboardPageHeader Header={PageHeader} title={msg("Books")} range={range} demo={catalog.demo} />
        <NotConnected source={msg("Download sources")}>{msg("Connect Google Analytics, {app}, the Shop or the landing page export on the Sources page. This page adds up the downloads they report.", { app: identity.app })}</NotConnected>
      </>
    );
  }

  // "All time" also counts what running totals held before daily counts began, which has no date.
  const allTime = range.id === "all";
  const readingsTo = addDays(range.to, 1);
  const [downloaded, ccrRequests, bookReadings, ccrBookUndated, published, topFiles, topRequests, topShop, webStarts, ccrFirst] = await Promise.all([
    loadDownloads(catalog, range),
    loadMetrics(ccr, [EBOOK_DOWNLOADS], range),
    breakdownReadings(app, "book", COUNTER_METRICS, addDays(range.from, -45), readingsTo),
    allTime ? breakdownReadings(ccr, "book", [CCR_UNDATED_EBOOKS], addDays(range.to, -45), readingsTo) : Promise.resolve(undefined),
    snapshots(app, ["published_books"], range.to),
    top(web, "file", "file_downloads", range.from, range.to, 10),
    // All time adds CCR's undated downloads to each book, so it needs every book's dated count.
    top(forms, "book", EBOOK_DOWNLOADS, range.from, range.to, allTime ? 10_000 : 10),
    top(shop, "product", "downloads", range.from, range.to, 10),
    Promise.all(catalog.of("ga4").map(async (property) => ({ property, first: (await firstDays([property.id], ["file_downloads"])).file_downloads }))),
    firstDays(ccr, [EBOOK_DOWNLOADS]),
  ]);
  const ccrStart = ccrFirst[EBOOK_DOWNLOADS];

  const { files, counterReadings, ccrReadings, growth, siteCounted, ccrUndated, undated, undatedDownloads, websites, shopPart, appPart, all, ebooks, audio } = downloaded;
  const withUndated = (note: string, amount: number) => (amount > 0 ? msg("{note} · {count} with no date", { note, count: count.format(amount) }) : note);

  const downloads: Stat[] = [
    { label: msg("Downloads"), value: all.value, previous: all.previous, trend: all.trend, note: withUndated(msg("websites, app and Shop together"), undatedDownloads) },
    { label: msg("From websites"), value: websites.value, previous: websites.previous, trend: websites.trend, note: withUndated(msg("files, {website}, download forms and {source}", { website, source: identity.ebookSourceShort }), undated.pdfs + undated.audio + undated.ccr) },
    { label: msg("eBook downloads"), value: ebooks.value, previous: ebooks.previous, trend: ebooks.trend, note: withUndated(msg("PDFs and eBooks from websites and Shop"), undated.pdfs + undated.ccr) },
    { label: msg("Audio downloads"), value: audio.value, previous: audio.previous, trend: audio.trend, note: withUndated(msg("audio files from websites"), undated.audio) },
  ];

  const counterStat = (label: string, reading: CounterGrowth): Stat => ({
    label,
    value: (allTime ? allTimeTotal(reading) : reading.gained) ?? 0,
    previous: reading.previousGained,
    trend: reading.series,
    note: allTime ? undatedNote(reading) : counterNote(reading),
  });
  const counter = (label: string, metric: string) => counterStat(label, growth[metric]);
  const inApp: Stat[] = app.length ? [
    counter(msg("Downloads"), "lifetime_downloads"),
    counter(msg("Audio plays"), "lifetime_audio_plays"),
    counter(msg("eBook opens"), "lifetime_book_opens"),
    counter(msg("Book views"), "lifetime_views"),
  ] : [];
  const onSite: Stat[] = siteCounted ? [
    counter(msg("PDF downloads"), "lifetime_web_book_opens"),
    counter(msg("Audio downloads"), "lifetime_web_downloads"),
    counter(msg("Audio plays"), "lifetime_web_audio_plays"),
    counter(msg("Book page views"), "lifetime_web_views"),
  ] : [];

  // CCR: eBook downloads counted by day, and its other links' lifetime counters read daily.
  const ccrLinks = CCR_GROUPS.map(({ label, links }) => ({
    label,
    reading: counterGrowth(sumReadings(links.map((link) => ccrReadings.get(ccrLinkMetric(link)))), range),
  })).filter(({ reading }) => reading.latest !== undefined);
  const ccrDated = ccrRequests.current[EBOOK_DOWNLOADS] ?? 0;
  const onCcr: Stat[] = ccr.length ? [
    {
      label: msg("eBook downloads"),
      value: ccrDated + ccrUndated,
      previous: ccrRequests.previous[EBOOK_DOWNLOADS],
      trend: ccrRequests.series[EBOOK_DOWNLOADS],
      note: ccrUndated > 0
        ? (ccrStart
          ? msg("incl. {count} from before {date}, with no date", { count: count.format(ccrUndated), date: formatDay(ccrStart) })
          : msg("incl. {count} from before daily counts began, with no date", { count: count.format(ccrUndated) }))
        : ccrStart ? msg("counted by day since {date}", { date: formatDay(ccrStart) }) : msg("counted by day once collected"),
    },
    ...ccrLinks.map(({ label, reading }) => counterStat(label, reading)),
  ] : [];

  // Everything "All time" includes that has no date, by source.
  const amounts = (items: Array<{ value: number; what: string }>) => items.filter((item) => item.value > 0);
  const firstOf = (readings: CounterGrowth[]) => readings.map((reading) => reading.undatedBefore).filter(Boolean).sort()[0];
  const undatedLines = allTime ? [
    { source: identity.ebookSource, items: amounts([{ value: ccrUndated, what: msg("eBook downloads") }]), before: ccrStart },
    {
      source: identity.ebookSource,
      items: amounts(ccrLinks.map(({ label, reading }) => ({ value: reading.undated ?? 0, what: label.toLowerCase() }))),
      before: firstOf(ccrLinks.map(({ reading }) => reading)),
    },
    {
      source: identity.app,
      items: amounts(COUNTERS.map((metric, index) => ({ value: growth[metric].undated ?? 0, what: [msg("downloads"), msg("audio plays"), msg("eBook opens"), msg("book views")][index] }))),
      before: firstOf(COUNTERS.map((metric) => growth[metric])),
    },
    {
      source: website,
      items: amounts(COUNTERS.map((metric, index) => ({ value: growth[webShare(metric)].undated ?? 0, what: [msg("audio downloads"), msg("audio plays"), msg("PDF downloads"), msg("book page views")][index] }))),
      before: firstOf(COUNTERS.map((metric) => growth[webShare(metric)])),
    },
  ].filter((line) => line.items.length) : [];

  const labels = files.labels;
  const chart = labels.map((label, index) => ({
    label,
    web: websites.trend[index] ?? 0,
    app: appPart.series[index] ?? 0,
    shop: shopPart.series[index] ?? 0,
  }));

  const ranked = (metric: string, title: string, label: string) => {
    const readings = metric.startsWith("lifetime_web_")
      ? bookReadings.get(metric)
      : withoutBookShare(bookReadings.get(metric), bookReadings.get(webShare(metric)));
    const ranking = rankCounters(readings, range);
    return { title, measure: ranking.basis === "period" ? msg("{label} in this period", { label }) : msg("{label}, all time", { label }), items: toItems(ranking.items) };
  };
  // For "All time", each CCR book also gets the downloads it had before daily counts began.
  const requestRows = [...topRequests];
  for (const [key, { label, readings }] of ccrBookUndated?.get(CCR_UNDATED_EBOOKS) ?? []) {
    const value = latestReading(readings, readingsTo) ?? 0;
    const row = requestRows.find((candidate) => candidate.key === key);
    if (row) row.value += value;
    else if (value > 0) requestRows.push({ key, label, value });
  }
  requestRows.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
  const requestSources = new Intl.ListFormat(uiLocale).format([landing.length ? msg("download forms") : null, ccr.length ? msg("{source} downloads", { source: identity.ebookSourceShort }) : null].filter((source): source is string => source !== null));

  const rankings = [
    web.length ? { title: msg("Most downloaded files"), measure: msg("Downloads from websites"), items: toItems(topFiles, { label: (row) => fileLabel(row.key) }) } : null,
    forms.length ? {
      title: msg("Most requested eBooks"),
      measure: allTime ? msg("{label}, all time", { label: requestSources.charAt(0).toLocaleUpperCase(uiLocale) + requestSources.slice(1) })
        : requestSources.charAt(0).toLocaleUpperCase(uiLocale) + requestSources.slice(1),
      items: toItems(requestRows.slice(0, 10)),
    } : null,
    app.length ? ranked("lifetime_downloads", msg("Most downloaded in the app"), msg("Downloads")) : null,
    app.length ? ranked("lifetime_audio_plays", msg("Most played audiobooks"), msg("Audio plays")) : null,
    app.length ? ranked("lifetime_book_opens", msg("Most opened eBooks"), msg("eBook opens")) : null,
    siteCounted ? ranked("lifetime_web_book_opens", msg("Most downloaded PDFs on {website}", { website }), msg("PDF downloads")) : null,
    siteCounted ? ranked("lifetime_web_audio_plays", msg("Most played on {website}", { website }), msg("Audio plays")) : null,
    shop.length ? { title: msg("Most clicked Shop downloads"), measure: msg("Download clicks"), items: toItems(topShop) } : null,
  ].filter((ranking) => ranking !== null);

  const counting = webStarts.filter(({ first }) => first).sort((a, b) => a.property.name.localeCompare(b.property.name));
  const firstReading = (metric: string) => [...(counterReadings.get(metric)?.keys() ?? [])].sort()[0];
  const counterStart = firstReading("lifetime_downloads");
  const siteStart = firstReading("lifetime_web_downloads");

  return (
    <>
      <DashboardPageHeader Header={PageHeader} title={msg("Books")} range={range} demo={catalog.demo} />
      <PageContent>
        <div className="flex flex-col gap-4">
          <Link href="/shop/downloads" className="self-start text-sm underline underline-offset-4">{msg("Download history")}</Link>
          <Stats stats={downloads} comparison={comparisonLabel(range)} />
          <Trend
            title={msg("Downloads by channel")}
            description={[
              msg("Websites include {website}, files, download forms and {source}", { website, source: identity.ebookSourceShort }),
              undatedDownloads > 0 ? msg("The {count} downloads with no date are in the totals above, not the chart", { count: count.format(undatedDownloads) }) : null,
            ].filter(Boolean).join(". ")}
            kind="bars"
            series={[
              { key: "web", label: CHANNELS.web.label, color: CHANNELS.web.color },
              { key: "app", label: identity.app, color: CHANNELS.app.color },
              { key: "shop", label: CHANNELS.shop.label, color: CHANNELS.shop.color },
            ]}
            data={chart}
          />
          {inApp.length ? (
            <section className="mt-2 flex flex-col gap-2" aria-labelledby="books-app">
              <div>
                <h2 id="books-app" className="text-base leading-snug font-semibold">{msg("Reading and listening in the app")}</h2>
                {published.published_books ? <p className="text-muted-foreground text-[13px]">{count.format(published.published_books)}{" "}{msg("published books")}</p> : null}
              </div>
              <Stats stats={inApp} comparison={comparisonLabel(range)} />
            </section>
          ) : null}
          {onSite.length ? (
            <section className="mt-2 flex flex-col gap-2" aria-labelledby="books-site">
              <h2 id="books-site" className="text-base leading-snug font-semibold">{msg("Reading and listening on")}{" "}{website}</h2>
              <Stats stats={onSite} comparison={comparisonLabel(range)} />
            </section>
          ) : null}
          {onCcr.length ? (
            <section className="mt-2 flex flex-col gap-2" aria-labelledby="books-ccr">
              <div>
                <h2 id="books-ccr" className="text-base leading-snug font-semibold">{identity.ebookSource}</h2>
                <p className="text-muted-foreground text-[13px]">{msg("Listen, watch and purchase links open other sites, such as YouTube.")}</p>
              </div>
              <Stats stats={onCcr} comparison={comparisonLabel(range)} />
            </section>
          ) : null}
          {rankings.length ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {rankings.map((ranking) => <Ranking key={ranking.title} title={ranking.title} measure={ranking.measure} items={ranking.items} />)}
            </div>
          ) : null}
          {undatedLines.length ? (
            <Section title={msg("Counted before daily counts began")} description={msg("These running totals have no dates. They are in the All time figures above, but not in the charts.")}>
              <ul className="text-muted-foreground flex list-disc flex-col gap-1.5 pl-5 text-sm">
                {undatedLines.map((line) => (
                  <li key={`${line.source}-${line.items[0].what}`}>
                    {line.source}: {listAmounts(line.items)}{line.before ? msg(", before {date}", { date: formatDay(line.before, true) }) : ""}.
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          <Section title={msg("Where these numbers come from")}>
            <ul className="text-muted-foreground flex list-disc flex-col gap-1.5 pl-5 text-sm">
              {web.length ? (
                <li>{msg("Websites: files people download, counted by Google Analytics")}{counting.length ? msg(" on {sites}", { sites: new Intl.ListFormat(uiLocale).format(counting.map(({ property, first }) => msg("{name} (since {date})", { name: property.name, date: formatDay(first!, true) }))) }) : msg(", which hasn't recorded any yet")}.
                </li>
              ) : null}
              {landing.length ? <li>{msg("Download forms: eBooks requested through the signup form on the book sites.")}</li> : null}
              {ccr.length ? (
                <li>
                  {identity.ebookSource}{msg(": eBook downloads counted by day")}{ccrStart ? msg(" since {date}", { date: formatDay(ccrStart, true) }) : ""}{msg(", and the lifetime counters of its other links, read daily. All time adds what was counted before.")}</li>
              ) : null}
              {app.length ? <li>{msg("App: the book counters every app version updates")}{counterStart ? msg(", read daily since {date}", { date: formatDay(counterStart, true) }) : ""}{msg(", excluding the share from {website}.", { website })}</li> : null}
              {app.length ? <li>{website}{msg(": PDF downloads, “download all audio”, audio plays and book page views on the book pages")}{siteStart ? msg(", counted separately since {date}", { date: formatDay(siteStart, true) }) : msg(", counted separately once the next collection runs")}.</li> : null}
              {shop.length ? <li>{msg("Shop: download links clicked on")}{" "}{identity.shop}.</li> : null}
            </ul>
          </Section>
        </div>
      </PageContent>
    </>
  );
}
