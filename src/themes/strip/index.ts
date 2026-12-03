import { msg } from "@/i18n";
import type { ThemeKit } from "../types";
import Overview from "./overview";
import { NotConnected, PageHeader, Ranking, Section, Skeleton, Stats } from "./parts";
import { Shell } from "./shell";
import { Trend } from "./trend";

export const stripKit = {
  id: "strip",
  name: "Strip",
  description: msg("A compact report puts the channels side by side."),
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
