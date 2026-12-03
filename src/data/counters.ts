import { msg, uiLocale } from "@/i18n";
import { addDays, eachDay, type Day } from "@/lib/dates";
import { bucketize, formatDay, type Range } from "./range";

export interface CounterGrowth {
  /** How much the counter rose during the range, or undefined without readings that cover it. */
  gained?: number;
  /** The first day measured, when the readings start after the range does. */
  since?: Day;
  /** The latest reading in or just after the range. */
  latest?: number;
  /** The rise during the previous period, when readings cover all of it. */
  previousGained?: number;
  /** The rise per chart point. */
  series: number[];
  /**
   * The total at the first reading, when the readings begin within the range: everything counted
   * before daily readings began, which has no date. Only "All time" adds it (`allTimeTotal`).
   */
  undated?: number;
  /** The day of that first reading. */
  undatedBefore?: Day;
}

/** The note under a running total's "All time" figure: how much of it has no date. */
export function undatedNote(growth: Pick<CounterGrowth, "latest" | "undated" | "undatedBefore">) {
  if (growth.latest === undefined) return msg("no reading yet");
  if (!growth.undated || !growth.undatedBefore) return msg("all counted by day");
  return msg("incl. {count} from before {date}, with no date", { count: growth.undated.toLocaleString(uiLocale), date: formatDay(growth.undatedBefore) });
}

/** "All time": the total from before daily readings began plus every rise since. */
export function allTimeTotal(growth: Pick<CounterGrowth, "gained" | "undated">): number | undefined {
  if (growth.gained === undefined && growth.undated === undefined) return undefined;
  return (growth.undated ?? 0) + (growth.gained ?? 0);
}

/** Chart points up to the last day a reading has measured, so an unmeasured day doesn't show as zero. */
function measuredSeries(lastReading: Day | undefined, range: Pick<Range, "from" | "to" | "granularity">, rises: Map<Day, number>) {
  const lastMeasured = lastReading ? addDays(lastReading, -1) : undefined;
  if (!lastMeasured || lastMeasured < range.from) return bucketize(range, rises);
  return bucketize({ ...range, to: lastMeasured < range.to ? lastMeasured : range.to }, rises);
}

function sortedReadings(readings: Map<Day, number> | undefined) {
  return [...(readings ?? new Map<Day, number>())].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * A running total's rise on each day it was measured, the way `counterGrowth` credits it: the rise
 * between two readings lands on the day before the later one, and a drop counts as no activity.
 */
export function dailyRises(readings: Map<Day, number> | undefined) {
  const points = sortedReadings(readings);
  const rises = new Map<Day, number>();
  for (let index = 1; index < points.length; index++) {
    const day = addDays(points[index][0], -1);
    rises.set(day, (rises.get(day) ?? 0) + Math.max(0, points[index][1] - points[index - 1][1]));
  }
  return rises;
}

/**
 * Turns daily readings of a running total into activity. Each collection stores the total on the
 * day it runs, early in the morning, so the rise between two readings is credited to the day
 * before the later one. When readings are days apart, the whole rise lands on that one day. A drop,
 * such as an unpublished book leaving the total, counts as no activity.
 */
export function counterGrowth(
  readings: Map<Day, number> | undefined,
  range: Pick<Range, "from" | "to" | "granularity" | "previous">,
): CounterGrowth {
  const points = sortedReadings(readings);
  const rises = dailyRises(readings);

  const sum = (from: Day, to: Day) => eachDay(from, to).reduce((total, day) => total + (rises.get(day) ?? 0), 0);
  // A reading on day R holds the total through about R - 1, so a reading on or before `from` is the baseline.
  const hasBaseline = (from: Day) => points.some(([day]) => day <= from);
  const end = addDays(range.to, 1);
  const inRange = points.filter(([day]) => day <= end);
  const latest = inRange.at(-1)?.[1];

  let gained: number | undefined;
  let since: Day | undefined;
  if (hasBaseline(range.from)) {
    gained = sum(range.from, range.to);
  } else {
    const first = points.find(([day]) => day > range.from && day <= end)?.[0];
    if (first && inRange.length > 1) {
      since = first;
      gained = sum(first, range.to);
    }
  }

  // A first reading inside the range holds everything counted before readings began.
  const first = points[0];
  const undated = first && first[0] >= range.from && first[0] <= end ? first : undefined;

  return {
    gained,
    since,
    latest,
    previousGained: range.previous && hasBaseline(range.previous.from) ? sum(range.previous.from, range.previous.to) : undefined,
    series: measuredSeries(points.at(-1)?.[0], range, rises),
    undated: undated?.[1],
    undatedBefore: undated?.[0],
  };
}

export interface CounterRanking {
  /** "period" when every listed rise is measured within the range, "all-time" for the latest totals. */
  basis: "period" | "all-time";
  items: Array<{ key: string; label: string | null; value: number }>;
}

/**
 * Ranks keys (books) by how much their running total rose in the range. Until the readings cover
 * the range, which takes two daily readings, it ranks them by their latest total instead. For
 * "All time" it ranks them by their whole total, including what was counted before readings began.
 */
export function rankCounters(
  byKey: Map<string, { label: string | null; readings: Map<Day, number> }> | undefined,
  range: Pick<Range, "from" | "to" | "granularity" | "previous"> & { id?: string },
  limit = 10,
): CounterRanking {
  const entries = [...(byKey ?? new Map<string, { label: string | null; readings: Map<Day, number> }>())].map(([key, { label, readings }]) => ({
    key,
    label,
    growth: counterGrowth(readings, { ...range, previous: null }),
  }));
  const allTime = range.id === "all";
  const measured = !allTime && entries.some((entry) => entry.growth.gained !== undefined);
  const items = entries
    .map((entry) => ({
      key: entry.key,
      label: entry.label,
      value: (allTime ? allTimeTotal(entry.growth) : measured ? entry.growth.gained : entry.growth.latest) ?? 0,
    }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key))
    .slice(0, limit);
  return { basis: measured ? "period" : "all-time", items };
}

/**
 * Strapi's totals count the app and the Gathered Type website together, and since the website began
 * tagging its events, the website's share has its own counter. The app's share is the total
 * minus the website's. A day without a website reading counts the website as zero; a day without
 * a total has no app reading.
 */
export function withoutShare(total: Map<Day, number> | undefined, share: Map<Day, number> | undefined) {
  const result = new Map<Day, number>();
  for (const [day, value] of total ?? []) result.set(day, Math.max(0, value - (share?.get(day) ?? 0)));
  return result;
}

type BookReadings = Map<string, { label: string | null; readings: Map<Day, number> }>;

/** `withoutShare` for every book. */
export function withoutBookShare(total: BookReadings | undefined, share: BookReadings | undefined): BookReadings {
  const result: BookReadings = new Map();
  for (const [key, { label, readings }] of total ?? []) {
    result.set(key, { label, readings: withoutShare(readings, share?.get(key)?.readings) });
  }
  return result;
}
