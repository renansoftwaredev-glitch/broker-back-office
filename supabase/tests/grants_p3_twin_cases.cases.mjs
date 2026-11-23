// Phase 3 Task 42a fix round 1 (task-42a-review.md M-2, M-6): writes the tables of tests/fixtures/grants/twin-cases.json into
// grants_p3_twin_cases.test.sql, between its $name_cases$, $date_cases$, $pattern_numbers$ and $pattern_cases$ marks (the last two Task 42c),
// and $shown_by_fact$, $rule_need_cases$, $need_cases$, $held_cases$ and $known_cases$ (Task 42d), and $award_word_cases$ (final review M-2), one case a line, with every character outside printable ASCII written as \uXXXX (as grants_p3_quote_rule.cases.mjs does). Run it from the
// repository root after changing the JSON (node supabase/tests/grants_p3_twin_cases.cases.mjs); tests/unit/grants/twin-cases.test.ts fails
// while the copies differ.
import { readFileSync, writeFileSync } from "node:fs";

const SQL = "supabase/tests/grants_p3_twin_cases.test.sql";
const tables = JSON.parse(readFileSync("tests/fixtures/grants/twin-cases.json", "utf8"));
const ascii = (json) => json.replace(/[^\x20-\x7e]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
let sql = readFileSync(SQL, "utf8");
const blocks = [["name_cases", tables.names], ["date_cases", tables.dates], ["pattern_numbers", tables.pattern_numbers], ["pattern_cases", tables.patterns],
  ["shown_by_fact", tables.shown_by_fact], ["rule_need_cases", tables.rule_needs], ["need_cases", tables.need_differs], ["held_cases", tables.held],
  ["known_cases", tables.known_facts], ["award_word_cases", tables.banned_words]];
for (const [mark, cases] of blocks) {
  const body = Array.isArray(cases) ? `[\n${cases.map((c) => `  ${ascii(JSON.stringify(c))}`).join(",\n")}\n]` : ascii(JSON.stringify(cases));
  const block = `$${mark}$${body}$${mark}$`;
  const marks = new RegExp(`\\$${mark}\\$[\\s\\S]*?\\$${mark}\\$`);
  if (!marks.test(sql)) throw new Error(`${SQL} has no $${mark}$ block`);
  sql = sql.replace(marks, () => block);
}
writeFileSync(SQL, sql);
