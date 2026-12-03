import { expect, test } from "vitest";
import { overviewChange } from "./overview-change";

test("describes the largest relative gain and decline", () => {
  expect(overviewChange([
    { label: "Websites", value: 1040, previous: 1000 },
    { label: "YouTube", value: 111, previous: 100 },
    { label: "Facebook", value: 90, previous: 100 },
  ])).toBe("YouTube grew the most, up 11%, and Facebook fell the most, down 10%.");
});

test("omits comparisons without a nonzero previous period", () => {
  expect(overviewChange([{ label: "Shop", value: 50, previous: 0 }])).toBeNull();
  expect(overviewChange([{ label: "YouTube", value: 111, previous: 100 }]))
    .toBe("YouTube grew the most, up 11%; nothing fell.");
});
