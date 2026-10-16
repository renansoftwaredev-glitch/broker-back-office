import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { LENDER_CLASS_LABELS, LENDER_CLASS_WORDS } from "@/lib/funding/authorizations";
import { LENDER_TABS, lenderStatusWords, lenderTab } from "@/lib/funding/lenders";

// FR36, FR37: lenders.class (Task 18's migration) holds codes; staff and clients only ever read their labels, the lender words of the
// document link.
const dir = join("supabase", "migrations");
// The class check is created by the lenders migration and restated by later lender migrations (FR42 added 'marketplace'): the last one wins.
const lists = readdirSync(dir)
  .filter((f) => /lender/.test(f))
  .sort()
  .flatMap((f) => [...readFileSync(join(dir, f), "utf8").matchAll(/check \(class in \(([^)]*)\)\)/g)].map((m) => m[1] ?? ""));
const classes = [...(lists.at(-1) ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);

test("every lender class in the database's check has a label, and only those", () => {
  expect(classes).toEqual(["mca", "revenue_based", "term", "equipment", "bank_sba", "card_issuer", "personal", "marketplace"]);
  expect(Object.keys(LENDER_CLASS_LABELS).sort()).toEqual([...classes].sort());
});

test("every label is one of the lender words staff choose from", () => {
  for (const label of Object.values(LENDER_CLASS_LABELS)) expect(LENDER_CLASS_WORDS).toContain(label);
});

// Task 23: package_check matches a data-sharing consent naming the lender's class in these same words (private.lender_class_words, the
// newest migration that defines it).
const classWords = readdirSync(dir)
  .sort()
  .map((f) => readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n"))
  .map((sql) => sql.match(/function private\.lender_class_words\(p_class text\)[\s\S]*?\n\$\$;/)?.[0])
  .filter((body): body is string => body !== undefined)
  .at(-1) ?? "";

test("the database says each lender class in LENDER_CLASS_LABELS's words, for all eight classes", () => {
  const pairs = Object.fromEntries([...classWords.matchAll(/when '([a-z_]+)' then '((?:[^']|'')*)'/g)].map((m) => [m[1], (m[2] ?? "").replace(/''/g, "'")]));
  expect(pairs).toEqual(LENDER_CLASS_LABELS);
  expect(Object.keys(pairs)).toHaveLength(8);
});

// Task 98-3b (carry 3): the Lenders tabs group the status words: Working with is active and applying, Not applied is prospect, Paused is
// paused; offboarded lenders are kept out of the tabs (under ⋮ Show offboarded). The status words themselves do not change.
test("lenderTab puts each status in its tab, and the tabs keep their words", () => {
  expect(LENDER_TABS.map((t) => t.words)).toEqual(["Working with", "Not applied", "Paused"]);
  expect((["active", "applying", "prospect", "paused", "offboarded"] as const).map(lenderTab)).toEqual(["working", "working", "not-applied", "paused", "offboarded"]);
  expect([lenderStatusWords("prospect", false), lenderStatusWords("paused", true), lenderStatusWords("offboarded", true)]).toEqual([
    "Not applied yet — see how to join",
    "Paused: left out of matching; open files continue",
    "Offboarded: records kept",
  ]);
});
