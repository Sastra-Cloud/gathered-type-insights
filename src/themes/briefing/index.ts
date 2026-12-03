import { msg } from "@/i18n";
import type { ThemeKit } from "../types";
import { Shell } from "./shell";
import { PageHeader, Stats, Trend, Ranking, Section, NotConnected, Skeleton } from "./edition";
import Overview from "./overview";

export const briefingKit = {
  id: "briefing",
  name: msg("Briefing"),
  description: msg("An editorial digest leads with the period’s main story."),
  Shell,
  PageHeader,
  Stats,
  Trend,
  Ranking,
  Section,
  NotConnected,
  Skeleton,
  Overview,
} satisfies ThemeKit;
