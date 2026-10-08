import { expect, test } from "vitest";
import { positiveInt } from "@/lib/ids";

test("accepts plain positive whole numbers", () => {
  expect(positiveInt("1")).toBe(1);
  expect(positiveInt("12")).toBe(12);
  expect(positiveInt("9999999999")).toBe(9999999999);
});

test("refuses everything Number() would let through", () => {
  for (const text of ["", "0", "-1", "01", "1e3", "0x10", "5.0", "5.", " 5", "5 ", "+5", "Infinity", "NaN", "12345678901", "1_000", "١"]) {
    expect(positiveInt(text), JSON.stringify(text)).toBeNull();
  }
});
