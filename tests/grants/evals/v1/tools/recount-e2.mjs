// Task 40a fix round 1 (M-3): recounts E2's 15 computed patterns from gold's 212 rows in plain loops, apart from the SQL and from score.ts, and
// compares each with gold's hand count and with tests/fixtures/grants/awards/pattern-set.expected.json (which pgTAP grants_p3_patterns proves
// the SQL gives). Prints one line per pattern and exits 1 on any difference. Run: node tests/grants/evals/v1/tools/recount-e2.mjs
import { readFileSync } from "node:fs";

const gold = JSON.parse(readFileSync("tests/grants/evals/v1/e2-award-matching/gold.json", "utf8"));
const expected = JSON.parse(readFileSync("tests/fixtures/grants/awards/pattern-set.expected.json", "utf8")).kinds;
const rows = gold.pattern_set.rows;
const m = rows.length;
const count = (f) => rows.filter(f).length;

// percentile_cont: linear interpolation between the two nearest values in sorted order, rounded to whole cents, half away from zero
const amounts = rows.map((r) => r.amount_obligated_cents).filter((a) => a !== null).sort((a, b) => a - b);
const pct = (p) => {
  const x = (amounts.length - 1) * p, lo = Math.floor(x), hi = Math.ceil(x), v = amounts[lo] + (x - lo) * (amounts[hi] - amounts[lo]);
  return Math.sign(v) * Math.round(Math.abs(v));
};
// a recipient: the UEI, else the trimmed lower-cased name; INDIVIDUAL RECIPIENT with no UEI is none
const who = rows.map((r) => r.recipient_uei || (r.recipient_name && r.recipient_name.trim().toLowerCase() !== "individual recipient" ? r.recipient_name.trim().toLowerCase() : null));
const per = new Map();
for (const k of who) if (k !== null) per.set(k, (per.get(k) ?? 0) + 1);
const repeat = [...per.values()].filter((n) => n > 1).length;
const years = [...new Set(rows.map((r) => r.fiscal_year).filter((y) => y !== null))].sort();
const noClass = count((r) => r.recipient_classes.length === 0);
const noState = count((r) => r.recipient_state === null);

/** The hand count of one gold pattern, and the same numbers as the expected file gives them. */
function recount(p) {
  switch (p.kind) {
    case "recipient_class_share": {
      const c = p.filters.recipient_class;
      return [{ m, n: count((r) => r.recipient_classes.includes(c)), numbers: { no_class: noClass, with_class: m - noClass } },
        { m, n: expected.recipient_class_share.numbers[c], numbers: { no_class: expected.recipient_class_share.numbers.no_class, with_class: expected.recipient_class_share.n } }];
    }
    case "amount_range":
      return [{ m, n: amounts.length, numbers: { p10_cents: pct(0.1), median_cents: pct(0.5), p90_cents: pct(0.9) } }, { m, ...expected.amount_range }];
    case "state_share": {
      const s = p.filters.state;
      return [{ m, n: count((r) => r.recipient_state === s), numbers: { no_state: noState, with_state: m - noState } },
        { m, n: expected.state_share.numbers[s], numbers: { no_state: expected.state_share.numbers.no_state, with_state: expected.state_share.n } }];
    }
    case "awards_per_fiscal_year":
      return [{ m, n: count((r) => r.fiscal_year !== null), numbers: { ...Object.fromEntries(years.map((y) => [String(y), count((r) => r.fiscal_year === y)])), no_year: count((r) => r.fiscal_year === null) } },
        { m, ...expected.awards_per_fiscal_year }];
    case "repeat_recipients":
      return [{ m, n: repeat, numbers: { recipients: per.size, repeat_recipients: repeat, no_recipient: who.filter((k) => k === null).length } }, { m, ...expected.repeat_recipients }];
    default:
      throw new Error(`Unknown pattern kind ${p.kind}`);
  }
}

const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const sameCount = (a, b) => a.m === b.m && a.n === b.n && same(a.numbers, b.numbers);
let differences = 0;
for (const p of gold.patterns) {
  const [hand, sql] = recount(p);
  const ok = sameCount(hand, p) && sameCount(hand, sql);
  if (!ok) differences++;
  console.log(`${p.id} ${p.kind} ${JSON.stringify(p.filters)}: m ${hand.m}, n ${hand.n}, ${JSON.stringify(hand.numbers)}; gold ${sameCount(hand, p) ? "agrees" : "DIFFERS"}, expected file ${sameCount(hand, sql) ? "agrees" : "DIFFERS"}`);
}
console.log(`${gold.patterns.length} patterns recounted from ${m} rows: ${differences} differ.`);
process.exitCode = differences === 0 ? 0 : 1;
