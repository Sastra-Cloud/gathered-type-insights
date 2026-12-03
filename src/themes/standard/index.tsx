import { msg } from "@/i18n";
import { BarList, ListCard } from "@/components/charts/bar-list";
import { StatGrid } from "@/components/charts/stat-tile";
import { TrendCard } from "@/components/charts/trend-card";
import { NotConnected, PageHeader, PageSkeleton } from "@/components/page";
import type { RankingProps, ResolvedThemeKit } from "../types";
import { StandardOverview } from "./overview";
import { Section } from "./section";
import { StandardShell } from "./shell";

function Ranking({ title, measure, ...list }: RankingProps) {
  return <ListCard title={title} measure={measure}><BarList {...list} /></ListCard>;
}

export const standardKit = {
  id: "standard",
  name: msg("Standard"),
  description: msg("The original dashboard layout."),
  Shell: StandardShell,
  PageHeader,
  Stats: StatGrid,
  Trend: TrendCard,
  Ranking,
  Section,
  NotConnected,
  Skeleton: PageSkeleton,
  Overview: StandardOverview,
} satisfies ResolvedThemeKit;
