import { msg } from "@/i18n";
import type { ThemeKit } from "../types";
import { NotConnected, PageHeader, Ranking, Section, Skeleton, Stats } from "./banks";
import Overview from "./overview";
import { Shell } from "./shell";
import { Trend } from "./trend";

export const confluenceKit = {
  id: "confluence",
  name: msg("Confluence"),
  description: msg("A flowing chart brings channel activity together."),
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
