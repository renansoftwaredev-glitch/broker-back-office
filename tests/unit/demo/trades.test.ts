import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { TRADE_FACTS, TRADES } from "@/lib/demo/trades";
import { loadAllPacks } from "@/lib/packs/load";

// Task DS-2 (demo-sprint-spec.md §3): the six trades of the demo line, their packs, gas script, prefilled urgent words and Part 2 nouns.

test("the six trades, in the form's order, are the ones demo_prospects.trade accepts", () => {
  expect(TRADES).toEqual(["hvac", "plumbing", "roofing", "electrical", "garage_door", "other"]);
  expect(Object.keys(TRADE_FACTS)).toEqual([...TRADES]);
  const [migration] = globSync("supabase/migrations/*_demo_line.sql");
  expect(readFileSync(migration!, "utf8")).toContain(`trade in (${TRADES.map((t) => `'${t}'`).join(", ")})`);
});

test("each trade's pack exists (§3)", () => {
  const keys = new Set(loadAllPacks().map((p) => p.key));
  expect(Object.fromEntries(TRADES.map((t) => [t, TRADE_FACTS[t].pack]))).toEqual({
    hvac: "hvac",
    plumbing: "plumbing",
    roofing: "roofing",
    electrical: "job-estimate",
    garage_door: "job-estimate",
    other: "job-estimate",
  });
  for (const t of TRADES) expect(keys.has(TRADE_FACTS[t].pack), TRADE_FACTS[t].pack).toBe(true);
});

test("only HVAC and plumbing get the gas script", () => {
  expect(TRADES.filter((t) => TRADE_FACTS[t].gas)).toEqual(["hvac", "plumbing"]);
});

test("the urgent words are §3's, and each list fits the row's check (at most 20 phrases of 1 to 60 characters, no control character)", () => {
  expect(TRADE_FACTS.hvac.urgent).toEqual(["no heat", "heat is out", "heats out", "furnace is out", "furnace stopped", "not heating", "no ac", "ac is out", "no air", "acs out", "a c is out", "isnt heating", "is not heating"]);
  expect(TRADE_FACTS.hvac.urgent.slice(-4)).toEqual(["acs out", "a c is out", "isnt heating", "is not heating"]); // EN813
  expect(TRADE_FACTS.plumbing.urgent).toEqual(["burst pipe", "pipe burst", "water everywhere", "flooding", "sewer backup", "no hot water", "water heater leaking"]);
  expect(TRADE_FACTS.roofing.urgent).toEqual(["roof is leaking", "water coming through", "tarp", "storm damage", "tree on the roof"]);
  expect(TRADE_FACTS.electrical.urgent).toEqual(["no power", "sparking", "burning smell", "breaker keeps tripping"]);
  expect(TRADE_FACTS.garage_door.urgent).toEqual(["door is stuck", "wont close", "broken spring", "car is stuck"]);
  expect(TRADE_FACTS.other.urgent).toEqual([]);
  for (const t of TRADES) {
    const words = TRADE_FACTS[t].urgent;
    expect(words.length, t).toBeLessThanOrEqual(20);
    for (const w of words) expect(w, t).toMatch(/^[a-z][a-z ]{0,58}[a-z]$/);
  }
});

test("each trade has a label and the Part 2 nouns", () => {
  expect(Object.fromEntries(TRADES.map((t) => [t, [TRADE_FACTS[t].label, TRADE_FACTS[t].nouns]]))).toEqual({
    hvac: ["HVAC", ["furnace", "AC"]],
    plumbing: ["Plumbing", ["water heater", "leak"]],
    roofing: ["Roofing", ["roof leak"]],
    electrical: ["Electrical", ["panel", "outlet"]],
    garage_door: ["Garage door", ["spring", "opener"]],
    other: ["Other", ["visit"]],
  });
});
