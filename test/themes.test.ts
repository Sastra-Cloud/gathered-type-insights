import { expect, it, vi } from "vitest";
import { resolveKit, themes } from "@/themes";
import { standardKit } from "@/themes/standard";

vi.mock("server-only", () => ({}));
vi.mock("next/font/google", () => ({ Cormorant_Garamond: () => ({ className: "test-serif" }) }));

it("resolves the five selectable themes with complete kits", () => {
  expect(themes.map(({ id }) => id)).toEqual(["signal", "strip", "confluence", "night-sky", "briefing"]);
  const components = ["Shell", "PageHeader", "Stats", "Trend", "Ranking", "Section", "NotConnected", "Skeleton", "Overview"] as const;
  for (const theme of themes) {
    const kit = resolveKit(theme.id);
    expect(kit.id).toBe(theme.id);
    expect(kit.Overview).toBe(theme.Overview);
    for (const component of components) expect(kit[component]).toBeDefined();
  }
});

it("gives every theme its own parts on every page, not the standard ones", () => {
  const own = ["Shell", "PageHeader", "Stats", "Trend", "Ranking", "Section", "NotConnected", "Skeleton", "Overview"] as const;
  for (const theme of themes) {
    for (const component of own) expect(resolveKit(theme.id)[component], `${theme.id} ${component}`).not.toBe(standardKit[component]);
  }
});

it("falls back to Strip for a preference it does not recognize", () => {
  for (const value of [null, undefined, "unknown", "standard", "__proto__"]) {
    expect(resolveKit(value)).toEqual(resolveKit("strip"));
  }
});
