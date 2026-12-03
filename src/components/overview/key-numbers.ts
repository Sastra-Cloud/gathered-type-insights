import type { Stat } from "@/components/charts/stat-tile";
import type { ProtoKeyFigure, ProtoKeyGroup } from "@/data/overview-types";

/** A key figure as a theme's stat tile: the change compares only when the period before does. */
export function keyStat(figure: ProtoKeyFigure): Stat {
  return {
    label: figure.label,
    value: figure.value,
    previous: figure.previous ?? undefined,
    format: figure.format === "percent" ? "percent" : "number",
    note: figure.note ?? undefined,
  };
}

export const keyStats = (group: ProtoKeyGroup) => group.figures.map(keyStat);
