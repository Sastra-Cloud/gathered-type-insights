import { msg } from "@/i18n";
import type { ThemeKit } from "../types";
import Overview from "./overview";
import { Shell } from "./shell";
import { PageHeader, Stats, Ranking, Section, NotConnected, Skeleton } from "./plate";
import { Trend } from "./trend";

export const nightSkyKit = {
  id: "night-sky",
  name: msg("Night sky"),
  description: msg("A night-sky atlas maps activity across channels."),
  Shell, PageHeader, Stats, Trend, Ranking, Section, NotConnected, Skeleton,
  Overview,
} satisfies ThemeKit;
