// Phase 3 Task 28b: writes the cases of tests/fixtures/grants/quote-cases.json into grants_p3_quote_rule.test.sql, between its $quote_cases$
// marks, one case a line, with every character outside printable ASCII written as \uXXXX so nothing in the file is invisible. Run it from
// the repository root after changing the JSON (node supabase/tests/grants_p3_quote_rule.cases.mjs); tests/unit/grants/quote-rule.test.ts
// fails while the two differ.
import { readFileSync, writeFileSync } from "node:fs";

const SQL = "supabase/tests/grants_p3_quote_rule.test.sql";
const { cases } = JSON.parse(readFileSync("tests/fixtures/grants/quote-cases.json", "utf8"));
const ascii = (json) => json.replace(/[^\x20-\x7e]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
const block = `$quote_cases$[\n${cases.map((c) => `  ${ascii(JSON.stringify(c))}`).join(",\n")}\n]$quote_cases$`;
const sql = readFileSync(SQL, "utf8");
const marks = /\$quote_cases\$[\s\S]*?\$quote_cases\$/;
if (!marks.test(sql)) throw new Error(`${SQL} has no $quote_cases$ block`);
writeFileSync(SQL, sql.replace(marks, () => block));
