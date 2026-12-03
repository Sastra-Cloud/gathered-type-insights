import { expect, it } from "vitest";
import { english, translate, validatePack } from "../src/i18n/pack";

it("reorders named fields and falls back on missing or unfinished translations", () => {
  const pack = validatePack({ locale: "es", direction: "ltr", messages: {
    "{count} views for {site}": "{site}: {count} vistas", "Overview": "",
  } }, "es");
  expect(translate(pack, "{count} views for {site}", { count: 2, site: "Editorial" })).toBe("Editorial: 2 vistas");
  expect(translate(pack, "Overview")).toBe("Overview");
  expect(translate(pack, "constructor")).toBe("constructor");
  expect(translate(english, "From {name}", { name: "$&" })).toBe("From $&");
});

it("accepts right-to-left packs and rejects tag, direction and placeholder errors", () => {
  const pack = { locale: "ar", direction: "rtl", messages: {} };
  expect(validatePack(pack, "ar").direction).toBe("rtl");
  expect(() => validatePack(pack, "fa")).toThrow();
  expect(() => validatePack({ ...pack, direction: "invalid" }, "ar")).toThrow();
  expect(() => validatePack({ ...pack, messages: { "By {name}": "{other}" } }, "ar")).toThrow(/placeholders/);
});
