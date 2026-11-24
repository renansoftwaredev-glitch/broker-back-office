import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Task P-1 (EN867): the functions run in Portland (pdx1), the AWS region of the database (us-west-2), not Vercel's default Washington DC
// (iad1), where every database round trip crossed the country. Hobby allows one region.
test("vercel.json pins the functions to pdx1 and sets nothing else", () => {
  expect(JSON.parse(readFileSync("vercel.json", "utf8"))).toEqual({ regions: ["pdx1"] });
});
