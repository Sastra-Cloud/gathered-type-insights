import { msg, uiLocale } from "@/i18n";
import "server-only";
import type { Source } from "@/collectors/types";
import { dailyRises, withoutShare } from "@/data/counters";
import type { Catalog } from "@/data/load";
import { dailySeries, firstDays } from "@/data/queries";
import { bucketize, formatDay, previousPeriod, type Range } from "@/data/range";
import { addDays, type Day } from "@/lib/dates";

export type ChannelKey = "web" | "search" | "youtube" | "facebook" | "app" | "shop";

/** One way of counting a channel's figure, day by day. */
export interface ChannelSeries {
  /** "daily": the source's own daily figure. "counter": the daily rise of a running total. */
  basis: "daily" | "counter";
  /** How it is counted, when that differs from the channel's usual measure: "public view count". */
  note: string | null;
  /** The figure on each day it was collected, inside the window that was loaded. */
  daily: Map<Day, number>;
  /** The first day with data, which decides whether an earlier period can be compared. */
  first?: Day;
  /** The last day with data inside the window. */
  last?: Day;
}

export interface ChannelHistory {
  key: ChannelKey;
  /** False when no property of the source is connected. */
  connected: boolean;
  /** Ways of counting, preferred first; each period uses the first one with data in it. */
  options: ChannelSeries[];
}

interface Definition {
  source: Source;
  metric: string;
  /** Collection usually lags by this many days, so a shorter gap at the end isn't flagged. */
  lag: number;
  /** A running total to count from: preferred over the daily figure, or only a fallback for it. */
  counter?: { metric: string; less?: string; prefer: boolean; note: string | null };
  /** How the daily figure is counted when a counter is the usual measure. */
  dailyNote?: string;
}

const DEFINITIONS: Record<ChannelKey, Definition> = {
  web: { source: "ga4", metric: "pageviews", lag: 2 },
  // Search Console publishes about three days late.
  search: { source: "search_console", metric: "search_clicks", lag: 4 },
  // With only an API key there are no daily views, but the public view count is read every day.
  youtube: { source: "youtube", metric: "views", lag: 4, counter: { metric: "views_total", prefer: false, note: msg("from the public view count") } },
  facebook: { source: "facebook", metric: "views", lag: 2 },
  // Strapi's book counters count everyone using the app; the app's own events only those who opted in.
  // press.example.org updates the same counters, and its page views are in Websites, so its share is taken out.
  app: {
    source: "reader_app",
    metric: "book_views",
    lag: 2,
    counter: { metric: "lifetime_views", less: "lifetime_web_views", prefer: true, note: null },
    dailyNote: msg("from opted-in app analytics"),
  },
  shop: { source: "book_shop", metric: "net_cents", lag: 2 },
};

const span = (days: Iterable<Day>) => {
  const sorted = [...days].sort();
  return { first: sorted[0], last: sorted.at(-1) };
};

/** A channel's daily figures from `from` to `to`, in each way the collected data can count them. */
export async function loadChannelHistory(catalog: Catalog, key: ChannelKey, from: Day, to: Day): Promise<ChannelHistory> {
  const definition = DEFINITIONS[key];
  const ids = catalog.ids(definition.source);
  if (!ids.length) return { key, connected: false, options: [] };
  const counter = definition.counter;
  const [daily, first, readings] = await Promise.all([
    dailySeries(ids, [definition.metric], from, to),
    firstDays(ids, [definition.metric]),
    // A reading holds the total through the day before it, so the window reaches one day further each way.
    counter ? dailySeries(ids, [counter.metric, ...(counter.less ? [counter.less] : [])], addDays(from, -1), addDays(to, 1)) : null,
  ]);

  const own = daily.get(definition.metric) ?? new Map<Day, number>();
  const options: ChannelSeries[] = [];
  const dailyOption: ChannelSeries = {
    basis: "daily",
    note: counter?.prefer ? definition.dailyNote ?? null : null,
    daily: own,
    first: first[definition.metric],
    last: span(own.keys()).last,
  };
  if (counter && readings) {
    const total = readings.get(counter.metric);
    const less = counter.less ? readings.get(counter.less) : undefined;
    const rises = dailyRises(counter.less ? withoutShare(total, less) : total);
    // Before the share's own counter began, the total still held it, so those days don't compare.
    const shareFrom = less?.size ? span(less.keys()).first : undefined;
    const start = shareFrom && shareFrom > addDays(from, -1) ? shareFrom : from;
    for (const day of rises.keys()) if (day < start || day > to) rises.delete(day);
    if (rises.size) {
      const counted = { basis: "counter" as const, note: counter.note, daily: rises, ...span(rises.keys()) };
      options.push(...(counter.prefer ? [counted, dailyOption] : [dailyOption, counted]));
    }
  }
  if (!options.length) options.push(dailyOption);
  return { key, connected: true, options };
}

function daysIn(series: ChannelSeries, from: Day, to: Day) {
  let count = 0;
  for (const day of series.daily.keys()) if (day >= from && day <= to) count++;
  return count;
}

export type Coverage = "ok" | "partial" | "none" | "off";

export interface ChannelPeriod {
  value: number;
  /** The period before, or null when it isn't comparable: no full history, or this period's data is incomplete. */
  previous: number | null;
  series: number[];
  previousSeries: number[] | null;
  /**
   * "ok": collected through the period. "partial": collection stopped before the period ended.
   * "none": nothing was collected in the period. "off": the source isn't connected.
   */
  coverage: Coverage;
  /** The first day counted, "Nov 21", when it is after the period begins. */
  since: string | null;
  /** The last day with data, "Nov 12", when collection stopped early; null if there never was any. */
  through: string | null;
  /** How the figure is counted, when that differs from the channel's usual measure. */
  note: string | null;
  /** The days the figure was taken from, for measures over the whole history. */
  daily: Map<Day, number>;
}

/**
 * A channel's figure for one period, from the first way of counting with data in it, so a period
 * never mixes two ways. The preferred way wins even when it covers fewer days: the fallback can be
 * a stream that stopped and still writes zeros. The period before uses the same way, and compares
 * only when that way covers all of it and this period's data is complete.
 */
export function channelPeriod(history: ChannelHistory, range: Pick<Range, "from" | "to" | "granularity" | "previous">): ChannelPeriod {
  const empty = (coverage: Coverage, through: string | null = null): ChannelPeriod => ({
    value: 0, previous: null, series: bucketize(range, undefined), previousSeries: null, coverage, since: null, through, note: null, daily: new Map(),
  });
  if (!history.connected) return empty("off");
  const lag = DEFINITIONS[history.key].lag;
  const chosen = history.options.find((option) => daysIn(option, range.from, range.to) > 0);
  const lastEver = history.options.map((option) => option.last).filter((day): day is Day => Boolean(day)).sort().at(-1);
  if (!chosen) return empty("none", lastEver && lastEver < range.from ? formatDay(lastEver, true) : null);

  const partial = chosen.last !== undefined && chosen.last < addDays(range.to, -lag);
  const series = bucketize(range, chosen.daily);
  const before = previousPeriod(range);
  const covered = !partial && before !== null && chosen.first !== undefined && chosen.first <= before.from;
  const previousSeries = covered ? bucketize(before, chosen.daily) : null;
  return {
    value: series.reduce((total, value) => total + value, 0),
    previous: previousSeries ? previousSeries.reduce((total, value) => total + value, 0) : null,
    series,
    previousSeries,
    coverage: partial ? "partial" : "ok",
    since: chosen.first && chosen.first > range.from ? formatDay(chosen.first) : null,
    through: partial && chosen.last ? formatDay(chosen.last) : null,
    note: chosen.note,
    daily: chosen.daily,
  };
}

/** "No data since Oct 30", "Through Nov 12", "Since Nov 21", for the note under a channel's figure. */
export function coverageNote(period: Pick<ChannelPeriod, "coverage" | "since" | "through" | "note">) {
  if (period.coverage === "off") return msg("Not connected");
  if (period.coverage === "none") return period.through ? msg("No data since {date}", { date: period.through }) : msg("No data in this period");
  const parts = [period.coverage === "partial" && period.through ? msg("through {date}", { date: period.through }) : null, period.since ? msg("since {date}", { date: period.since }) : null, period.note];
  const text = parts.filter(Boolean).join(" · ");
  return text ? text.charAt(0).toLocaleUpperCase(uiLocale) + text.slice(1) : null;
}

/**
 * Views added up across channels. The total compares with the period before only when every
 * channel in it was collected through both periods; one that stopped would read as a fall.
 */
export function combineViews(periods: ChannelPeriod[]) {
  const live = periods.filter((period) => period.coverage !== "off");
  const value = live.reduce((total, period) => total + period.value, 0);
  const incomplete = live.some((period) => period.coverage === "partial" || period.coverage === "none");
  const counted = live.filter((period) => period.value > 0);
  const previous = !incomplete && counted.length && counted.every((period) => period.previous !== null)
    ? counted.reduce((total, period) => total + (period.previous ?? 0), 0) || null
    : null;
  return { value, previous };
}
