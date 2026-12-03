import { describe, expect, it } from "vitest";
import { readIdentity, sourceDisplayName } from "@/config/identity";
import { brandFor, brandName } from "@/config/brands";
import { fileName } from "@/components/infographic/export";
import { DEFAULT_PREFS, prefsToSave, restorePrefs } from "@/components/infographic/model";

describe("installation identity", () => {
  it("preserves the Gathered Type defaults", () => {
    expect(readIdentity({ INSIGHTS_NAME: " " })).toMatchObject({
      name: "Gathered Type Insights", shortName: "Insights", initials: "GT", app: "Gathered Type app",
      shop: "Gathered Type Shop", website: "", logo: "/branding/gathered-type.svg", icon: "/icon.svg",
    });
    expect(brandFor("Gathered Type", null, {})).toBeNull();
    expect(fileName("This week", "portrait", "image/png")).toBe("gathered-type-this-week-portrait.png");
  });

  it("uses the configured labels, local assets, groups and report identity", () => {
    const env = {
      INSIGHTS_ORGANIZATION: "Northstar", INSIGHTS_NAME: "Northstar Metrics",
      INSIGHTS_APP_NAME: "Northstar Reader", INSIGHTS_SHOP_NAME: "Northstar Store",
      INSIGHTS_WEBSITE: "reading.example.org", INSIGHTS_LOGO_PATH: "/branding/northstar.svg",
      INSIGHTS_BRANDS: '[{"id":"northstar","name":"Northstar","match":["reading.example.org"]}]',
    };
    const identity = readIdentity(env);
    expect(identity).toMatchObject({
      name: "Northstar Metrics", shortName: "Northstar Metrics",
      logo: "/branding/northstar.svg", icon: "/branding/northstar.svg",
    });
    expect(sourceDisplayName("reader_app", "Gathered Type app", env)).toBe("Northstar Reader");
    expect(sourceDisplayName("book_shop", "Gathered Type Shop", env)).toBe("Northstar Store");
    expect(brandFor("Reading", "https://reading.example.org", env)).toBe("northstar");
    expect(brandName("northstar", env)).toBe("Northstar");
    expect(brandFor("Gathered Type", null, env)).toBeNull();
    const defaults = { ...DEFAULT_PREFS, org: identity.organization, website: identity.website };
    expect(restorePrefs({}, defaults)).toMatchObject({ org: "Northstar", website: "reading.example.org" });
    expect(prefsToSave(restorePrefs({ org: "My report" }, defaults), defaults)).toEqual({ org: "My report" });
    expect(fileName("This week", "portrait", "image/png", identity.organization)).toBe("northstar-this-week-portrait.png");
  });

  it("keeps a new organization's reports independent of the original source list", () => {
    const env = { INSIGHTS_ORGANIZATION: "Northstar" };
    expect(readIdentity(env)).toMatchObject({ website: "", ebookSourceShort: "eBook library" });
    expect(brandFor("Reading Notes", null, env)).toBeNull();
  });

  it("accepts only local image paths under the branding directory", () => {
    for (const path of ["//external.example/logo.svg", "/branding/../logo.svg", "/api/logo.svg", "/branding/logo.svg?token=demo"]) {
      expect(readIdentity({ INSIGHTS_ORGANIZATION: "Example", INSIGHTS_LOGO_PATH: path }).logo).toBeNull();
    }
    expect(readIdentity({ INSIGHTS_ICON_PATH: "/branding/team/icon.png" }).icon).toBe("/branding/team/icon.png");
  });
});
