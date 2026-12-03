import type { ComponentProps, ComponentType, ReactNode } from "react";
import type { BarList } from "@/components/charts/bar-list";
import type { StatGrid } from "@/components/charts/stat-tile";
import type { TrendCardProps } from "@/components/charts/trend-card";
import type { NotConnected, PageSkeleton } from "@/components/page";
import type { OverviewData } from "@/data/overview-types";

export type ThemeId = "signal" | "strip" | "confluence" | "night-sky" | "briefing";

export type DashboardSection = "overview" | "books" | "infographic" | "websites" | "search" | "youtube" | "facebook" | "app" | "shop" | "sources" | "account";

export interface ShellProps {
  user: { name: string; admin: boolean };
  section: DashboardSection;
  children: ReactNode;
}

export interface PageHeaderProps {
  title: string;
  period: string;
  collectedAt: string | null;
  demo?: boolean;
  filters: ReactNode;
}

export type RankingProps = ComponentProps<typeof BarList> & { title: string; measure?: string };

export interface SectionProps {
  title: string;
  description?: string;
  detail?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}

export interface ThemeKit {
  id: ThemeId | "standard";
  name: string;
  description: string;
  /** Client component. The dashboard frame provides the active section on navigation. */
  Shell?: ComponentType<ShellProps>;
  PageHeader?: ComponentType<PageHeaderProps>;
  Stats?: ComponentType<ComponentProps<typeof StatGrid>>;
  Trend?: ComponentType<TrendCardProps>;
  Ranking?: ComponentType<RankingProps>;
  Section?: ComponentType<SectionProps>;
  NotConnected?: ComponentType<ComponentProps<typeof NotConnected>>;
  Skeleton?: ComponentType<ComponentProps<typeof PageSkeleton>>;
  Overview?: ComponentType<{ data: OverviewData }>;
}

export type ResolvedThemeKit = Required<ThemeKit>;
