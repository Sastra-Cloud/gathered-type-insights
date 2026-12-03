import type { ThemeId } from "./types";

export const themeIds = ["signal", "strip", "confluence", "night-sky", "briefing"] as const satisfies readonly ThemeId[];
export const defaultTheme: ThemeId = "strip";

export function isThemeId(value: unknown): value is ThemeId {
  return themeIds.some((id) => id === value);
}

export function normalizeThemeId(value: unknown): ThemeId {
  return isThemeId(value) ? value : defaultTheme;
}
