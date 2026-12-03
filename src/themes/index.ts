import { briefingKit } from "./briefing";
import { confluenceKit } from "./confluence";
import { normalizeThemeId, themeIds } from "./ids";
import { nightSkyKit } from "./night-sky";
import { signalKit } from "./signal";
import { standardKit } from "./standard";
import { stripKit } from "./strip";
import type { ResolvedThemeKit, ThemeId, ThemeKit } from "./types";

export { defaultTheme } from "./ids";

const registry = {
  signal: signalKit,
  strip: stripKit,
  confluence: confluenceKit,
  "night-sky": nightSkyKit,
  briefing: briefingKit,
  standard: standardKit,
} satisfies Record<ThemeId | "standard", ThemeKit>;

export const themes = themeIds.map((id) => registry[id]);

export function resolveKit(themeId: unknown): ResolvedThemeKit {
  const kit = registry[normalizeThemeId(themeId)];
  return { ...registry.standard, ...kit };
}
