import { msg } from "@/i18n";
import type { ThemeKit } from "../types";
import Overview from "./overview";
import { Shell } from "./shell";
import { NotConnected, PageHeader, Ranking, Section, Skeleton, Stats, Trend } from "./panels";

export const signalKit = {
  id: "signal",
  name: msg("Signal"),
  description: msg("Channel strips highlight the numbers that moved."),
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
