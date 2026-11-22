// Phase 3 Task 42a fix round 1 (task-42a-review.md M-2, M-6): the shared case tables of tests/fixtures/grants/twin-cases.json. The same rows
// are copied into supabase/tests/grants_p3_twin_cases.test.sql (by grants_p3_twin_cases.cases.mjs), where private.grant_names_customer,
// private.grant_dates_of and private.grant_without_dates answer them; here namesCustomer, datesIn and withoutDates do. Task 42c (Gate 3C M-2):
// private.grant_pattern_value and patternValue answer the pattern table. Pure.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { patternValue, type PatternNumbers } from "@/lib/grants/awards/patterns";
import { datesIn, withoutDates } from "@/lib/grants/extract/quote-check";
import { namesCustomer } from "@/lib/grants/research/quote-rule";

type NameCase = { name: string; text: string; quote: string; quote_found: boolean; names: string[]; refused: boolean };
type DateCase = { name: string; text: string; dates: string[]; rest: string };
type PatternCase = { name: string; kind: string; filters: Record<string, string>; value: unknown };
const tables = JSON.parse(readFileSync("tests/fixtures/grants/twin-cases.json", "utf8")) as {
  names: NameCase[]; dates: DateCase[]; pattern_numbers: PatternNumbers; patterns: PatternCase[];
};
const sql = readFileSync("supabase/tests/grants_p3_twin_cases.test.sql", "utf8");
const copied = (mark: string) => JSON.parse(sql.match(new RegExp(`\\$${mark}\\$([\\s\\S]*?)\\$${mark}\\$`))?.[1] ?? "null");

describe("the shared twin tables", () => {
  it("are the copies the pgTAP file carries (node supabase/tests/grants_p3_twin_cases.cases.mjs writes them)", () => {
    expect(copied("name_cases")).toEqual(tables.names);
    expect(copied("date_cases")).toEqual(tables.dates);
    expect(copied("pattern_numbers")).toEqual(tables.pattern_numbers);
    expect(copied("pattern_cases")).toEqual(tables.patterns);
    expect(tables.names.some((c) => c.refused) && tables.names.some((c) => !c.refused)).toBe(true);
  });

  it.each(tables.names.map((c) => [c.name, c] as const))("namesCustomer: %s", (_, c) => {
    expect(namesCustomer({ text: c.text, quote: c.quote, quoteFound: c.quote_found }, c.names)).toBe(c.refused);
  });

  it.each(tables.dates.map((c) => [c.name, c] as const))("datesIn and withoutDates: %s", (_, c) => {
    expect([...datesIn(c.text)].sort()).toEqual(c.dates);
    expect(withoutDates(c.text)).toBe(c.rest);
  });

  it.each(tables.patterns.map((c) => [c.name, c] as const))("patternValue: %s", (_, c) => {
    expect(patternValue(tables.pattern_numbers, c.kind, c.filters)).toEqual(c.value);
  });
});
