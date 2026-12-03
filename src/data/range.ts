import { msg, uiLocale } from "@/i18n";
import { addDays, daysBetween, eachDay, fromDay, isDay, yesterday, type Day } from "@/lib/dates";

/** How many days one chart point covers. */
export type Granularity = "day" | "week" | "month";

/** Rolling windows that end yesterday. They sit in the segmented control. */
export const QUICK_RANGES = [
  { id: "7d", label: msg("7 days") },
  { id: "28d", label: msg("28 days") },
  { id: "90d", label: msg("13 weeks") },
  { id: "12m", label: msg("12 months") },
] as const;

/** Calendar periods and all time. They sit in the "More" menu beside the quick ranges. */
export const MORE_RANGES = [
  { id: "mtd", label: msg("This month") },
  { id: "lm", label: msg("Last month") },
  { id: "ytd", label: msg("This year") },
  { id: "ly", label: msg("Last year") },
  { id: "all", label: msg("All time") },
] as const;

export type QuickRangeId = (typeof QUICK_RANGES)[number]["id"];
export type PresetId = QuickRangeId | (typeof MORE_RANGES)[number]["id"];
export type RangeId = PresetId | "custom";

export const DEFAULT_RANGE: PresetId = "28d";
export const PRESETS = [...QUICK_RANGES, ...MORE_RANGES];

const ROLLING: Record<QuickRangeId, { days: number; granularity: Granularity }> = {
  "7d": { days: 7, granularity: "day" },
  "28d": { days: 28, granularity: "day" },
  // Whole weeks, so every weekly point is complete.
  "90d": { days: 91, granularity: "week" },
  "12m": { days: 364, granularity: "week" },
};

export interface Range {
  id: RangeId;
  /** The control's label: "28 days", msg("This month"), "Oct 1 – Nov 21, 2026". */
  label: string;
  from: Day;
  to: Day;
  /** The period this one is compared with, or null when there is none (all time). */
  previous: { from: Day; to: Day } | null;
  days: number;
  granularity: Granularity;
  /** "Oct 25 – Nov 21, 2026". */
  periodText: string;
  /** Opens a sentence: "In the last 28 days", msg("This month"), "In 2025", "Since Mar 4, 2024". */
  during: string;
  /** "vs previous 28 days", msg("vs same days last month"), "vs October", or null without a comparison. */
  comparisonText: string | null;
  /** The comparison period as a noun: "the previous 28 days", "October", "2024", or null. */
  previousText: string | null;
}

export interface RangeParams {
  range?: string | string[];
  from?: string | string[];
  to?: string | string[];
}

export interface RangeContext {
  now?: Date;
  /** The first day any data exists, which msg("All time") starts from. */
  earliest?: Day | null;
}

const shortDate = new Intl.DateTimeFormat(uiLocale, { timeZone: "UTC", month: "short", day: "numeric" });
const datedYear = new Intl.DateTimeFormat(uiLocale, { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const bucketMonth = new Intl.DateTimeFormat(uiLocale, { timeZone: "UTC", month: "short", year: "numeric" });


const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function monthStart(day: Day): Day {
  return `${day.slice(0, 7)}-01`;
}

/** The first day of the month `count` months after the one holding `day`. */
function addMonths(day: Day, count: number): Day {
  const date = fromDay(monthStart(day));
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 10);
}

function monthEnd(day: Day): Day {
  return addDays(addMonths(day, 1), -1);
}

/** The same date `count` years away; Feb 29 becomes Feb 28. */
function addYears(day: Day, count: number): Day {
  const year = Number(day.slice(0, 4)) + count;
  const candidate = `${year}${day.slice(4)}`;
  return isDay(candidate) && candidate.slice(5, 7) === day.slice(5, 7) && fromDay(candidate).getUTCDate() === Number(day.slice(8)) ? candidate : `${year}-02-28`;
}

function monthName(day: Day, withYear: boolean) {
  return new Intl.DateTimeFormat(uiLocale, { timeZone: "UTC", month: "long", year: withYear ? "numeric" : undefined }).format(fromDay(day));
}

/** Days for short spans, weeks up to about half a year, months beyond. */
export function autoGranularity(days: number): Granularity {
  if (days <= 45) return "day";
  if (days <= 200) return "week";
  return "month";
}

function build(
  id: RangeId,
  label: string,
  from: Day,
  to: Day,
  granularity: Granularity,
  previous: Range["previous"],
  text: Pick<Range, "during" | "comparisonText" | "previousText">,
): Range {
  return { id, label, from, to, previous, days: daysBetween(from, to) + 1, granularity, periodText: formatRange(from, to), ...text };
}

function rolling(id: RangeId, label: string, from: Day, to: Day, granularity: Granularity, during: string): Range {
  const days = daysBetween(from, to) + 1;
  const previous = { from: addDays(from, -days), to: addDays(from, -1) };
  const unit = days === 1 ? msg("day") : msg("{count} days", { count: days.toLocaleString(uiLocale) });
  return build(id, label, from, to, granularity, previous, {
    during,
    comparisonText: msg("vs previous {period}", { period: unit }),
    previousText: msg("the previous {period}", { period: unit }),
  });
}

/**
 * Reads the range from the URL: a preset id, or `custom` with `from` and `to`. Every range ends
 * yesterday at the latest, since today is not collected yet. An unknown or invalid value falls back
 * to the last 28 days.
 */
export function resolveRange(params: RangeParams | string | undefined, context: RangeContext = {}): Range {
  const { range: requested, from: fromParam, to: toParam } = typeof params === "object" ? params : { range: params };
  const id = first(requested);
  const end = yesterday(context.now);

  if (id === "custom") {
    let from = first(fromParam);
    let to = first(toParam);
    if (isDay(from) && isDay(to)) {
      if (to > end) to = end;
      if (from > to) from = to;
      return rolling("custom", formatRange(from, to), from, to, autoGranularity(daysBetween(from, to) + 1), msg("From {start} to {end}", { start: formatDay(from, from.slice(0, 4) !== to.slice(0, 4)), end: formatDay(to, true) }));
    }
  }

  switch (id) {
    case "mtd": {
      const from = monthStart(end);
      const previousFrom = addMonths(end, -1);
      const sameDay = addDays(previousFrom, daysBetween(from, end));
      const previousTo = sameDay > monthEnd(previousFrom) ? monthEnd(previousFrom) : sameDay;
      return build("mtd", msg("This month"), from, end, "day", { from: previousFrom, to: previousTo }, {
        during: msg("This month"),
        comparisonText: msg("vs same days last month"),
        previousText: msg("the same days last month"),
      });
    }
    case "lm": {
      const from = addMonths(end, -1);
      const previousFrom = addMonths(from, -1);
      const withYear = previousFrom.slice(0, 4) !== from.slice(0, 4);
      return build("lm", msg("Last month"), from, monthEnd(from), "day", { from: previousFrom, to: monthEnd(previousFrom) }, {
        during: msg("In {month}", { month: monthName(from, from.slice(0, 4) !== end.slice(0, 4)) }),
        comparisonText: msg("vs {month}", { month: monthName(previousFrom, withYear) }),
        previousText: monthName(previousFrom, withYear),
      });
    }
    case "ytd": {
      const from = `${end.slice(0, 4)}-01-01`;
      return build("ytd", msg("This year"), from, end, autoGranularity(daysBetween(from, end) + 1), { from: addYears(from, -1), to: addYears(end, -1) }, {
        during: msg("This year"),
        comparisonText: msg("vs same period last year"),
        previousText: msg("the same period last year"),
      });
    }
    case "ly": {
      const year = Number(end.slice(0, 4)) - 1;
      const previousYear = (year - 1).toLocaleString(uiLocale, { useGrouping: false });
      return build("ly", msg("Last year"), `${year}-01-01`, `${year}-12-31`, "month", { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` }, {
        during: msg("In {year}", { year: year.toLocaleString(uiLocale, { useGrouping: false }) }),
        comparisonText: msg("vs {year}", { year: previousYear }),
        previousText: previousYear,
      });
    }
    case "all": {
      const earliest = context.earliest && context.earliest <= end ? context.earliest : addDays(end, -(ROLLING["12m"].days - 1));
      return build("all", msg("All time"), earliest, end, autoGranularity(daysBetween(earliest, end) + 1), null, {
        during: msg("Since {date}", { date: formatDay(earliest, true) }),
        comparisonText: null,
        previousText: null,
      });
    }
  }

  const quick = QUICK_RANGES.find((candidate) => candidate.id === id) ?? QUICK_RANGES.find((candidate) => candidate.id === DEFAULT_RANGE)!;
  const { days, granularity } = ROLLING[quick.id];
  return rolling(quick.id, quick.label, addDays(end, -(days - 1)), end, granularity, msg("In the last {period}", { period: quick.label }));
}

/** The URL query that selects `range`, for links that keep the current period. */
export function rangeQuery(range: Pick<Range, "id" | "from" | "to">): string {
  return range.id === "custom" ? `range=custom&from=${range.from}&to=${range.to}` : `range=${range.id}`;
}

/** The range part of a URL's query, so links between pages keep the chosen period. Empty for the default. */
export function keptRangeQuery(params: { get(name: string): string | null }): string {
  const id = params.get("range");
  if (!id) return "";
  if (id !== "custom") return `range=${encodeURIComponent(id)}`;
  const from = params.get("from");
  const to = params.get("to");
  return isDay(from) && isDay(to) ? `range=custom&from=${from}&to=${to}` : "";
}

export function formatDay(day: Day, withYear = false) {
  const date = fromDay(day);
  return (withYear ? datedYear : shortDate).format(date);
}

export function formatRange(from: Day, to: Day) {
  if (from === to) return formatDay(from, true);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${formatDay(from, !sameYear)} – ${formatDay(to, true)}`;
}

export interface Bucket {
  /** First day of the bucket; the chart's x value. */
  start: Day;
  end: Day;
  label: string;
  /** Days in the bucket. The first week or a partial month can be shorter. */
  days: number;
}

export function buckets(range: Pick<Range, "from" | "to" | "granularity">): Bucket[] {
  const result: Bucket[] = [];
  if (range.from > range.to) return result;
  const make = (start: Day, end: Day, label: string): Bucket => ({ start, end, label, days: daysBetween(start, end) + 1 });

  if (range.granularity === "day") {
    for (const day of eachDay(range.from, range.to)) result.push(make(day, day, formatDay(day)));
    return result;
  }

  if (range.granularity === "week") {
    // Weeks count back from the last day, so only the first one can be short.
    for (let end = range.to; end >= range.from; end = addDays(end, -7)) {
      const start = addDays(end, -6) < range.from ? range.from : addDays(end, -6);
      result.unshift(make(start, end, `${formatDay(start)} – ${formatDay(end)}`));
    }
    return result;
  }

  for (let month = monthStart(range.from); month <= range.to; month = addMonths(month, 1)) {
    const start = month < range.from ? range.from : month;
    const end = monthEnd(month) > range.to ? range.to : monthEnd(month);
    const whole = start === month && end === monthEnd(month);
    result.push(make(start, end, whole ? bucketMonth.format(fromDay(month)) : formatRange(start, end)));
  }
  return result;
}

/** Sums daily values into the range's buckets. Days without a row count as zero. */
export function bucketize(range: Pick<Range, "from" | "to" | "granularity">, daily: Map<Day, number> | undefined): number[] {
  return buckets(range).map((bucket) => {
    if (!daily) return 0;
    let total = 0;
    for (const day of eachDay(bucket.start, bucket.end)) total += daily.get(day) ?? 0;
    return total;
  });
}

/** The period before `range`, bucketed the same way, or null when there is none. */
export function previousPeriod(range: Pick<Range, "previous" | "granularity">) {
  return range.previous ? { ...range.previous, granularity: range.granularity } : null;
}

/** "Each bar is one week." */
export function bucketDescription(range: Pick<Range, "granularity">) {
  return range.granularity === "day" ? msg("Each bar is one day.") : range.granularity === "week" ? msg("Each bar is one week.") : msg("Each bar is one month.");
}

/** msg("Daily"), msg("Weekly") or msg("Monthly"). */
export function granularityLabel(range: Pick<Range, "granularity">) {
  return range.granularity === "day" ? msg("Daily") : range.granularity === "week" ? msg("Weekly") : msg("Monthly");
}
