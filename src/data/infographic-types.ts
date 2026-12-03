import type { InkChannel } from "@/config/channels";
import type { Granularity, RangeId } from "./range";

/** Every figure an infographic can show. The studio offers only the ones a period has data for. */
export type FactId =
  | "countries_reached"
  | "youtube_countries"
  | "facebook_follower_countries"
  | "youtube_new_viewers"
  | "youtube_engaged_views"
  | "facebook_video_views_30s"
  | "youtube_shorts_views"
  | "youtube_long_views"
  | "facebook_reel_plays"
  | "social_visits"
  | "facebook_visits"
  | "youtube_visits"
  | "facebook_reach"
  | "web_visitors"
  | "app_devices"
  | "views"
  | "web_pageviews"
  | "web_sessions"
  | "search_clicks"
  | "countries"
  | "top_country"
  | "youtube_views"
  | "youtube_hours"
  | "youtube_minutes"
  | "facebook_video_views"
  | "facebook_video_minutes"
  | "video_minutes"
  | "facebook_views"
  | "app_book_views"
  | "downloads"
  | "ebook_downloads"
  | "audio_plays"
  | "listening_hours"
  | "ebook_opens"
  | "published_books"
  | "shop_units"
  | "facebook_followers"
  | "youtube_subscribers"
  | "facebook_engagements"
  | "youtube_interactions";

export type FactGroup = "people" | "reach" | "video" | "books" | "community";

export interface Fact {
  id: FactId;
  group: FactGroup;
  /** Sentence case, read under the number: "Website page views". */
  label: string;
  value: number;
  /** "percent" values are fractions from 0 to 1. */
  format: "number" | "percent";
  /**
   * The same figure over the previous period, or null when that whole period has no data, or
   * when the figure is not one that compares (a running total read on a day). Never invent a change.
   */
  previous: number | null;
  /** The channel whose fixed color marks this figure, or null for a figure across channels. */
  channel: InkChannel | null;
  /** How the figure is counted, for the fine print. Empty when the label says it all. */
  footnote: string;
  /**
   * For a running total read on the period's last day rather than counted over the period, what it
   * totals, to go in a sentence: "Facebook followers", "books in the app".
   */
  totalOf?: string;
  /** A few words for under the figure on a dashboard tile: "last 28 days", "total on Nov 23". */
  note?: string | null;
}

/** The channels counted in "Views across our channels", in their fixed order. */
export type ViewChannel = "web" | "youtube" | "facebook" | "app";

export interface InfographicData {
  range: {
    id: RangeId;
    /** "28 days", "This year". */
    label: string;
    /** "Oct 27 – Nov 23, 2026". */
    periodText: string;
    /** "the previous 28 days", "2025"; empty without a comparison. */
    previousText: string;
    granularity: Granularity;
    /** A short default title: "2026 so far", "October 2026", "The last 28 days". */
    title: string;
    /** The last day counted, "Nov 23, 2026": running totals are read as of this day. */
    asOf: string;
  };
  /** Only figures with something to show, in a stable order. */
  facts: Fact[];
  /** Views by channel, for the split and the chart. */
  views: {
    labels: string[];
    /** Days in each chart point, so a partial month at either end draws at its daily level, not as a dip. */
    days: number[];
    channels: Array<{ id: ViewChannel; label: string; value: number; series: number[] }>;
  };
  /** The countries website visits came from, largest first, with their share of visits. */
  countries: Array<{ name: string; share: number }>;
  /** True while the numbers are invented demo data. */
  demo: boolean;
}
