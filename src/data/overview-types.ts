import type { Granularity, Range, RangeId } from "./range";

/**
 * The data every Overview prototype receives. The four quick ranges, plus the range in the URL when
 * it is another one, are loaded up front, so a variant switches range in the browser and can
 * animate between the states.
 */
export type ProtoRangeId = RangeId;
export type ProtoChannelId = "web" | "search" | "youtube" | "facebook" | "app" | "shop";

export interface ProtoChannel {
  id: ProtoChannelId;
  /** "Websites", "YouTube", … */
  label: string;
  /** What its headline number counts, in lower case: "page views", "net sales". */
  measure: string;
  /** "usd" values are exact cents. */
  format: "number" | "usd";
  /** The channel's fixed hue in each theme. A variant may brighten or mute it, but not change the hue. */
  color: { dark: string; light: string };
  /** The page that explains this channel. */
  href: string;
  /** Websites, YouTube, Facebook and the app count toward "views across every channel". Search and Shop do not. */
  countsAsViews: boolean;
}

export interface ProtoChannelPeriod {
  /** Total for the period. */
  value: number;
  /** Total for the period before, or null when that whole period has no data. Never invent a change from null. */
  previous: number | null;
  /** One value per chart point, oldest first. Same length as `bucketLabels`. */
  series: number[];
  /** The period before, point for point, or null. */
  previousSeries: number[] | null;
  /** `value` against this channel's best period of the same length in the last year, from 0 to 1. */
  level: number;
  /** The same for the period before, or null. */
  previousLevel: number | null;
  /**
   * "ok": collected through the period. "partial": collection stopped before it ended. "none":
   * nothing was collected in it. "off": the source isn't connected. Only "ok" figures compare.
   */
  coverage: "ok" | "partial" | "none" | "off";
  /** What to say under the figure about that, or how it is counted: "No data since Oct 30", "Since Nov 21". */
  note: string | null;
}

/** One of the period's other key figures, like people reached or books downloaded. */
export interface ProtoKeyFigure {
  id: string;
  label: string;
  value: number;
  /** The period before, or null when it can't be compared. */
  previous: number | null;
  /** "percent" values are fractions from 0 to 1. */
  format: "number" | "percent";
  /** The channel whose fixed color marks it, or null for a figure across channels. */
  channel: ProtoChannelId | null;
  /** How it is counted, in a few words: "last 28 days", "total on Nov 23". */
  note: string | null;
}

export interface ProtoKeyGroup {
  id: "people" | "video" | "books" | "community";
  /** "People", "Video", "Books and listening", "Community". */
  title: string;
  figures: ProtoKeyFigure[];
}

export interface ProtoTopItem {
  channel: ProtoChannelId;
  kind: "page" | "video" | "book" | "post" | "product" | "search";
  /** A page path, a title, a search phrase. Often Khmer. Can be long. */
  label: string;
  value: number;
  /** What `value` counts: "page views", "views", "book views", "reactions, comments, shares", "books sold", "clicks". */
  measure: string;
  /** One value per chart point, like a channel's `series`. */
  series: number[];
}

export interface ProtoRange {
  id: ProtoRangeId;
  /** "7 days", "28 days", "13 weeks", "12 months", "This month", "All time", … */
  label: string;
  /** "Oct 24 – Nov 20, 2026". */
  periodText: string;
  /** "vs previous 28 days", "vs October"; empty when the range has no comparison (all time). */
  comparisonText: string;
  /** Opens a sentence: "In the last 28 days", "This month", "In 2025", "Since Mar 4, 2024". */
  during: string;
  /** The comparison period as a noun: "the previous 28 days", "October"; empty without one. */
  previousText: string;
  /** The URL query that opens this range on another page: "range=28d". */
  query: string;
  /** What each chart point covers. */
  granularity: Granularity;
  /** "Nov 3" for a day, "Nov 3 – Nov 9" for a week, "Nov 2026" for a month. */
  bucketLabels: string[];
  channels: Record<ProtoChannelId, ProtoChannelPeriod>;
  /** Websites + YouTube + Facebook + app. */
  totalViews: number;
  previousTotalViews: number | null;
  /**
   * "YouTube grew the most, up 11%; nothing fell. Incomplete: Gathered Type app, no data since Oct 30."
   * or null when there is nothing to say. Themes that show `gaps` themselves use `movement`.
   */
  summary: string | null;
  /** The summary's first sentence alone: which channel grew and which fell the most, or null. */
  movement: string | null;
  /** Up to eight items of each kind, largest first. */
  top: ProtoTopItem[];
  /** Channels whose figures are missing or stop early, for a notice: "YouTube: no data since Oct 30". */
  gaps: Array<{ channel: ProtoChannelId; label: string; text: string }>;
  /** The period's other key figures, in groups that have something to show. */
  keyNumbers: ProtoKeyGroup[];
  /** The largest comparable rises and falls across channels and key figures, largest first, at most four. */
  changes: Array<{ text: string; direction: "up" | "down" }>;
  /** Where website visits came from, largest first, with each country's share. */
  countries: Array<{ name: string; share: number }>;
}

export interface OverviewData {
  channels: ProtoChannel[];
  /** Holds every id in `rangeOrder`. */
  ranges: Record<string, ProtoRange>;
  rangeOrder: ProtoRangeId[];
  defaultRange: ProtoRangeId;
  /** The range from the URL, for variants that render on the server. */
  activeRange: Range;
  /** ISO time of the last finished collection, or null. */
  collectedAt: string | null;
  /** True while the numbers are invented demo data. */
  demo: boolean;
  user: { name: string; admin: boolean };
}

export interface VariantProps {
  data: OverviewData;
}
