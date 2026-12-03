import { msg, uiLocale } from "@/i18n";
import { readIdentity } from "@/config/identity";
import "server-only";
import type { Source } from "@/collectors/types";
import { CHANNEL_INKS } from "@/config/channels";
import { pool } from "@/db/client";
import { channelPeriod, combineViews, coverageNote, loadChannelHistory, type ChannelPeriod } from "@/data/channel-history";
import { loadInfographicData } from "@/data/infographic";
import type { Fact, FactId } from "@/data/infographic-types";
import { loadCatalog } from "@/data/load";
import { latestCollection, top } from "@/data/queries";
import { bucketize, buckets, QUICK_RANGES, rangeQuery, resolveRange, type Range } from "@/data/range";
import { addDays, eachDay, type Day } from "@/lib/dates";
import { delta } from "@/lib/format";
import { overviewChange } from "@/lib/overview-change";
import type { OverviewData, ProtoChannel, ProtoChannelId, ProtoChannelPeriod, ProtoKeyGroup, ProtoRange, ProtoTopItem } from "./overview-types";

const CHANNELS: Array<ProtoChannel & { source: Source; metric: string; phrase: string }> = [
  { id: "web", label: msg("Websites"), measure: msg("page views"), format: "number", color: CHANNEL_INKS.web, href: "/websites", countsAsViews: true, source: "ga4", metric: "pageviews", phrase: msg("Website page views") },
  { id: "search", label: msg("Search"), measure: msg("clicks from Google"), format: "number", color: CHANNEL_INKS.search, href: "/search", countsAsViews: false, source: "search_console", metric: "search_clicks", phrase: msg("Clicks from Google") },
  { id: "youtube", label: msg("YouTube"), measure: msg("views"), format: "number", color: CHANNEL_INKS.youtube, href: "/youtube", countsAsViews: true, source: "youtube", metric: "views", phrase: msg("YouTube views") },
  { id: "facebook", label: msg("Facebook"), measure: msg("content views"), format: "number", color: CHANNEL_INKS.facebook, href: "/facebook", countsAsViews: true, source: "facebook", metric: "views", phrase: msg("Facebook content views") },
  { id: "app", label: msg("Gathered Type app"), measure: msg("book views"), format: "number", color: CHANNEL_INKS.app, href: "/app", countsAsViews: true, source: "reader_app", metric: "book_views", phrase: msg("Book views in the app") },
  { id: "shop", label: msg("Shop"), measure: msg("net sales"), format: "usd", color: CHANNEL_INKS.shop, href: "/shop", countsAsViews: false, source: "book_shop", metric: "net_cents", phrase: msg("Shop sales") },
];

const TOP: Array<{ channel: ProtoChannelId; kind: ProtoTopItem["kind"]; dimension: string; metric: string; measure: string }> = [
  { channel: "web", kind: "page", dimension: "page", metric: "pageviews", measure: msg("page views") },
  { channel: "youtube", kind: "video", dimension: "video", metric: "views", measure: msg("views") },
  { channel: "app", kind: "book", dimension: "book", metric: "book_views", measure: msg("book views") },
  { channel: "facebook", kind: "post", dimension: "post", metric: "engagements", measure: msg("reactions, comments, shares") },
  { channel: "shop", kind: "product", dimension: "product", metric: "units", measure: msg("books sold") },
  { channel: "search", kind: "search", dimension: "query", metric: "search_clicks", measure: msg("clicks") },
];

/**
 * The key figures beside the channels, from the same loader as the infographic so the two agree.
 * A list in place of a figure takes the first one this period has.
 */
const KEY_GROUPS: Array<{ id: ProtoKeyGroup["id"]; title: string; facts: Array<FactId | FactId[]> }> = [
  { id: "people", title: msg("People"), facts: ["facebook_reach", "web_visitors", "app_devices", ["countries_reached", "countries"], "youtube_new_viewers"] },
  { id: "video", title: msg("Video"), facts: [["video_minutes", "youtube_minutes", "facebook_video_minutes"], ["youtube_engaged_views", "youtube_views"], ["facebook_video_views_30s", "facebook_video_views"], "youtube_shorts_views", "facebook_reel_plays"] },
  { id: "books", title: msg("Books and listening"), facts: ["downloads", "audio_plays", "listening_hours", "ebook_opens"] },
  { id: "community", title: msg("Community"), facts: ["facebook_followers", "youtube_subscribers", "facebook_engagements", "youtube_interactions", "social_visits"] },
];

const YEAR_DAYS = 364;
/** A change smaller than this, or from a smaller base, isn't worth a line in "What changed". */
const NOTABLE_CHANGE = 0.03;
const NOTABLE_BASE = 20;

/** The largest total over any run of `length` consecutive days. */
function bestWindow(days: Day[], daily: Map<Day, number>, length: number) {
  let best = 0;
  let running = 0;
  days.forEach((day, index) => {
    running += daily.get(day) ?? 0;
    if (index >= length) running -= daily.get(days[index - length]) ?? 0;
    if (index >= length - 1) best = Math.max(best, running);
  });
  return best;
}

async function itemSeries(ids: string[], dimension: string, metric: string, keys: string[], range: Range) {
  const result = new Map<string, Map<Day, number>>();
  if (!ids.length || !keys.length) return result;
  const { rows } = await pool().query<{ key: string; day: Day; value: number }>(
    `select key, day::text as day, sum(value)::float8 as value from breakdowns_daily
     where property_id = any($1) and dimension = $2 and metric = $3 and day between $4 and $5 and key = any($6)
     group by key, day`,
    [ids, dimension, metric, range.from, range.to, keys],
  );
  for (const row of rows) {
    if (!result.has(row.key)) result.set(row.key, new Map());
    result.get(row.key)!.set(row.day, row.value);
  }
  return result;
}

const count = new Intl.NumberFormat(uiLocale, { maximumFractionDigits: 0 });

/**
 * The biggest comparable moves, in words. Running totals like followers say how many they gained,
 * since a percent of a large total hides it; everything else says by how much it rose or fell.
 */
export function notableChanges(items: Array<{ label: string; value: number; previous: number | null; total?: boolean }>, limit = 4) {
  return items
    .flatMap((item) => {
      if (item.previous === null || Math.abs(item.previous) < NOTABLE_BASE) return [];
      const change = delta(item.value, item.previous);
      if (change.change === null || Math.abs(change.change) < NOTABLE_CHANGE) return [];
      const direction: "up" | "down" = change.change > 0 ? "up" : "down";
      const amount = item.total ? count.format(Math.abs(item.value - item.previous)) : change.text.replace(/^[+−]/, "");
      const text = direction === "up"
        ? msg("{label} up {amount}", { label: item.label, amount })
        : msg("{label} down {amount}", { label: item.label, amount });
      return [{ text, direction, size: Math.abs(change.change) }];
    })
    .sort((a, b) => b.size - a.size)
    .slice(0, limit)
    .map(({ text, direction }) => ({ text, direction }));
}

/** "Gathered Type app: no data since Oct 30" for each channel whose figure is missing or stops early. */
function gapsOf(channels: Record<ProtoChannelId, ProtoChannelPeriod>, definitions: ProtoChannel[]) {
  return definitions.flatMap(({ id, label }) => {
    const period = channels[id];
    if (period.coverage !== "none" && period.coverage !== "partial") return [];
    return [{ channel: id, label, text: (period.note ?? "").replace(/^./, (letter) => letter.toLocaleLowerCase(uiLocale)) }];
  });
}

function keyGroups(facts: Fact[]): ProtoKeyGroup[] {
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  return KEY_GROUPS.flatMap(({ id, title, facts: wanted }) => {
    const figures = wanted.flatMap((choice) => {
      const fact = (Array.isArray(choice) ? choice : [choice]).map((factId) => byId.get(factId)).find(Boolean);
      if (!fact) return [];
      return [{ id: fact.id, label: fact.label, value: fact.value, previous: fact.previous, format: fact.format, channel: fact.channel, note: fact.note ?? null }];
    });
    return figures.length ? [{ id, title, figures }] : [];
  });
}

export async function loadOverviewData(user: { name: string; admin: boolean }, active: Range = resolveRange(undefined)): Promise<OverviewData> {
  const { app } = readIdentity(process.env);
  const channelDefinitions = CHANNELS.map((channel) => channel.id === "app" ? { ...channel, label: app } : channel);
  const catalog = await loadCatalog();
  const list: Range[] = QUICK_RANGES.map((preset) => resolveRange(preset.id));
  if (!list.some((range) => range.id === active.id)) list.push(active);
  const end = list.reduce((latest, range) => (range.to > latest ? range.to : latest), list[0].to);
  const historyFrom = list.reduce((earliest, range) => {
    const start = range.previous && range.previous.from < range.from ? range.previous.from : range.from;
    return start < earliest ? start : earliest;
  }, addDays(end, -(YEAR_DAYS - 1)));
  const yearDays = eachDay(addDays(end, -(YEAR_DAYS - 1)), end);

  const [histories, keyData] = await Promise.all([
    Promise.all(channelDefinitions.map((channel) => loadChannelHistory(catalog, channel.id, historyFrom, end))),
    Promise.all(list.map((range) => loadInfographicData(range))),
  ]);

  const ranges: Record<string, ProtoRange> = {};
  await Promise.all(list.map(async (range, rangeIndex) => {
    const channels = {} as Record<ProtoChannelId, ProtoChannelPeriod>;
    const periods = {} as Record<ProtoChannelId, ChannelPeriod>;

    channelDefinitions.forEach((channel, index) => {
      const period = channelPeriod(histories[index], range);
      periods[channel.id] = period;
      const best = Math.max(bestWindow(yearDays, period.daily, range.days), period.value, period.previous ?? 0);
      channels[channel.id] = {
        value: period.value,
        previous: period.previous,
        series: period.series,
        previousSeries: period.previousSeries,
        level: best ? period.value / best : 0,
        previousLevel: period.previous !== null && best ? period.previous / best : null,
        coverage: period.coverage,
        note: coverageNote(period),
      };
    });

    const viewChannels = channelDefinitions.filter((channel) => channel.countsAsViews);
    const views = combineViews(viewChannels.map((channel) => periods[channel.id]));
    // Only channels collected through both periods take part in "grew the most" and "fell the most".
    const compared = viewChannels.filter((channel) => channels[channel.id].coverage === "ok");
    const gaps = gapsOf(channels, channelDefinitions);
    const moves = overviewChange(compared.map((channel) => ({ label: channel.label, value: channels[channel.id].value, previous: channels[channel.id].previous ?? undefined })));
    const missing = gaps.length ? msg("Incomplete: {details}.", { details: gaps.map((gap) => msg("{channel}, {note}", { channel: gap.label, note: gap.text })).join("; ") }) : null;

    const topItems: ProtoTopItem[] = [];
    await Promise.all(
      TOP.map(async (entry) => {
        const ids = catalog.ids(channelDefinitions.find((channel) => channel.id === entry.channel)!.source);
        const rows = await top(ids, entry.dimension, entry.metric, range.from, range.to, 8);
        const seriesByKey = await itemSeries(ids, entry.dimension, entry.metric, rows.map((row) => row.key), range);
        for (const row of rows) {
          topItems.push({
            channel: entry.channel,
            kind: entry.kind,
            label: row.label ?? row.key,
            value: row.value,
            measure: entry.measure,
            series: bucketize(range, seriesByKey.get(row.key)),
          });
        }
      }),
    );
    topItems.sort((a, b) => TOP.findIndex((entry) => entry.kind === a.kind) - TOP.findIndex((entry) => entry.kind === b.kind) || b.value - a.value);

    const key = keyData[rangeIndex];
    const keyNumbers = keyGroups(key.facts);
    const changes = notableChanges([
      ...channelDefinitions.filter((channel) => channels[channel.id].coverage === "ok").map((channel) => ({ label: channel.phrase, value: channels[channel.id].value, previous: channels[channel.id].previous })),
      ...keyNumbers.flatMap((group) => group.figures).filter((figure) => figure.format === "number").map((figure) => ({
        label: figure.label,
        value: figure.value,
        previous: figure.previous,
        total: key.facts.find((fact) => fact.id === figure.id)?.totalOf !== undefined,
      })),
    ]);

    ranges[range.id] = {
      id: range.id,
      label: range.label,
      periodText: range.periodText,
      comparisonText: range.comparisonText ?? "",
      during: range.during,
      previousText: range.previousText ?? "",
      granularity: range.granularity,
      query: rangeQuery(range),
      bucketLabels: buckets(range).map((bucket) => bucket.label),
      channels,
      totalViews: views.value,
      previousTotalViews: views.previous,
      summary: [moves, missing].filter(Boolean).join(" ") || null,
      movement: moves,
      top: topItems,
      gaps,
      keyNumbers,
      changes,
      countries: key.countries,
    };
  }));

  const collected = await latestCollection();
  return {
    channels: channelDefinitions.map(({ id, label, measure, format, color, href, countsAsViews }) => ({ id, label, measure, format, color, href, countsAsViews })),
    ranges,
    rangeOrder: list.map((range) => range.id),
    defaultRange: active.id,
    activeRange: active,
    collectedAt: collected ? collected.toISOString() : null,
    demo: catalog.demo,
    user,
  };
}
