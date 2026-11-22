// Phase 3 Task 42a fix round 1 (task-42a-review.md M-2, M-6): writes the two tables of tests/fixtures/grants/twin-cases.json into
// grants_p3_twin_cases.test.sql, between its $name_cases$ and $date_cases$ marks, one case a line, with every character outside printable
// ASCII written as \uXXXX (as grants_p3_quote_rule.cases.mjs does). Run it from the repository root after changing the JSON
// (node supabase/tests/grants_p3_twin_cases.cases.mjs); tests/unit/grants/twin-cases.test.ts fails while the copies differ.
import { readFileSync, writeFileSync } from "node:fs";

const SQL = "supabase/tests/grants_p3_twin_cases.test.sql";
const tables = JSON.parse(readFileSync("tests/fixtures/grants/twin-cases.json", "utf8"));
const ascii = (json) => json.replace(/[^\x20-\x7e]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
let sql = readFileSync(SQL, "utf8");
for (const [mark, cases] of [["name_cases", tables.names], ["date_cases", tables.dates]]) {
  const block = `$${mark}$[\n${cases.map((c) => `  ${ascii(JSON.stringify(c))}`).join(",\n")}\n]$${mark}$`;
  const marks = new RegExp(`\\$${mark}\\$[\\s\\S]*?\\$${mark}\\$`);
  if (!marks.test(sql)) throw new Error(`${SQL} has no $${mark}$ block`);
  sql = sql.replace(marks, () => block);
}
writeFileSync(SQL, sql);
