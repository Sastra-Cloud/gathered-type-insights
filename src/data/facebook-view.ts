import type { Day } from "@/lib/dates";
import type { PropertyRow } from "./queries";

/** Engagements for each view, the share Meta's own tools call engagement rate. */
export function engagementRate(engagements: number | undefined, views: number | undefined) {
  return engagements !== undefined && views ? engagements / views : undefined;
}

/**
 * The rolling count of people reached that matches the range, or null when none does. Unique
 * people can't be added up across days, so a longer range shows a daily average instead.
 */
export function reachMeasure(days: number): "reach_7d" | "reach_28d" | null {
  if (days <= 7) return "reach_7d";
  if (days <= 31) return "reach_28d";
  return null;
}

export interface PageRow {
  id: string;
  name: string;
  url: string | null;
  followers?: number;
  /** Followers gained less those lost between the two readings; absent without an earlier reading. */
  followersChange?: number;
  newFollows: number;
  views: number;
  /** Absent unless the Page has data for the whole previous period. */
  viewsPrevious?: number;
  engagements: number;
  rate?: number;
  posts: number;
  postsPrevious?: number;
  trend: number[];
}

export interface PageRowInput {
  pages: Array<Pick<PropertyRow, "id" | "name" | "url">>;
  totals: Map<string, Record<string, number>>;
  previousTotals: Map<string, Record<string, number>>;
  /** Each Page's first day of views, so a comparison is made only against a fully covered period. */
  firstDays: Map<string, Record<string, Day>>;
  followersNow: Map<string, Record<string, number>>;
  followersBefore: Map<string, Record<string, number>>;
  posts: Map<string, number>;
  previousPosts: Map<string, number>;
  trends: Map<string, number[]>;
  /** The first day of the previous period, or null when the range has none. */
  previousFrom: Day | null;
}

/** One row per Page, most viewed first. */
export function pageRows(input: PageRowInput): PageRow[] {
  return input.pages
    .map((page) => {
      const totals = input.totals.get(page.id) ?? {};
      const first = input.firstDays.get(page.id)?.views;
      const comparable = input.previousFrom !== null && first !== undefined && first <= input.previousFrom;
      const followers = input.followersNow.get(page.id)?.followers_total;
      const before = input.followersBefore.get(page.id)?.followers_total;
      const views = totals.views ?? 0;
      const engagements = totals.engagements ?? 0;
      return {
        id: page.id,
        name: page.name,
        url: page.url,
        followers,
        followersChange: followers !== undefined && before !== undefined ? followers - before : undefined,
        newFollows: totals.new_follows ?? 0,
        views,
        viewsPrevious: comparable ? input.previousTotals.get(page.id)?.views ?? 0 : undefined,
        engagements,
        rate: engagementRate(engagements, views),
        posts: input.posts.get(page.id) ?? 0,
        postsPrevious: comparable ? input.previousPosts.get(page.id) ?? 0 : undefined,
        trend: input.trends.get(page.id) ?? [],
      } satisfies PageRow;
    })
    .sort((a, b) => b.views - a.views || a.name.localeCompare(b.name));
}

/** The Page filter: one Page's id, or every Page's. */
export function pageScope(pages: Array<Pick<PropertyRow, "id" | "name">>, site: string | undefined) {
  const selected = pages.find((page) => page.id === site);
  return {
    selected,
    site: selected?.id ?? "all",
    ids: selected ? [selected.id] : pages.map((page) => page.id),
    options: [{ value: "all", label: "All Pages" }, ...pages.map((page) => ({ value: page.id, label: page.name }))],
  };
}
