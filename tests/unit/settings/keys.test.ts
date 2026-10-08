import { expect, test } from "vitest";
import { keyFromName } from "@/lib/settings/keys";

const valid = /^[a-z][a-z0-9_]*$/; // the key rule of the settings actions

test("a name becomes a lower snake case key", () => {
  expect(keyFromName("Follow-Up 1 (24 Hours)", [])).toBe("follow_up_1_24_hours");
  expect(keyFromName("  Sold  ", [])).toBe("sold");
  expect(keyFromName("Café visit", [])).toBe("cafe_visit");
});

test("a key that is taken gets a number, so adding never overwrites an existing row", () => {
  expect(keyFromName("Sold", ["sold"])).toBe("sold_2");
  expect(keyFromName("Sold", ["sold", "sold_2"])).toBe("sold_3");
});

test("keys always start with a letter and fit the limit, whatever the name", () => {
  for (const name of ["24 hour", "!!!", "", "_x", "a".repeat(200)]) {
    const key = keyFromName(name, []);
    expect(key).toMatch(valid);
    expect(key.length).toBeLessThanOrEqual(64);
  }
  expect(keyFromName("a".repeat(200), ["a".repeat(60)])).toMatch(valid);
});
