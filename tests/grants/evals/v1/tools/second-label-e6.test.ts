// Task 40b (ruling T40a-c): builds E6's blind second-label file from gold, with each sentence's references as checkBrief reads them (e6Items:
// briefContext over the real run). Every 4th sentence of gold's list; no planted flag, case, outcome, reason or support label. Item ids are
// opaque (a hash of the gold id) and the items are listed in that id's order, so neither shows a label. The worked examples are invented,
// not drawn from the set. Skipped in the normal run; `EVAL_TOOLS=1 npx vitest run --config vitest.evals.config.ts tests/grants/evals/v1/tools`
// writes it to the system temp folder and prints the path.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "vitest";
import { e6Items } from "../../score";

const V1 = "tests/grants/evals/v1";
/** The opaque id of a gold id (pass 2 maps the answers back the same way). */
const opaque = (id: string) => `S${createHash("sha256").update(`e6:${id}`).digest("hex").slice(0, 8)}`;

const RULE = "Every 4th sentence of gold.json's sentences list, by position (0-based index divisible by 4). The list is in a seeded random order, so the sample spreads over the 15 briefs and their four calls. Ids are opaque and the items are listed in id order.";
const INSTRUCTION = "For each item write { id, verdict, reason, supported }. verdict: \"kept\" or \"dropped\" by the rules below, applied in their order; reason: the name of the first rule that drops it, or null when kept; supported: \"yes\" or \"no\", by the support rule. Label from the item alone: its section, label, words and the references as given.";
const RULES = [
  "Numbers. A number is a run of digits; thousands separators are read away ($1,250,000 is 1250000), a date gives its day and year (May 4, 2031 gives 4 and 2031), and 5:00 gives 5 and 00. Number words are most, majority, half, few, several, many, one to twelve, dozen, third, quarter, and spelled-out numbers (zero, thirteen to nineteen, twenty to ninety, hundred, thousand, million, billion); a run such as \"five hundred\" is one number word. Words such as double, first, second, single or once are not number words. A number word must be written in a source as the same word: \"three\" is not 3. A month is checked only where a rule below says so, and in the sentence only a capitalised month counts (\"may\" is not May).",
  "promise: the words promise an award or state a chance of winning (guarantee, will win, likely to win, chance, odds, probability, a success, funding or award rate, a share of applicants or proposals funded). award_wording: an award record called a winning application or a successful proposal, or its recipients winners.",
  "A reference given with text null (\"not among what this brief may cite\") drops the sentence: fact_not_usable for a fact, finding_not_found, requirement_not_approved, profile_item_not_approved, award_not_found, claim_not_found for a claim. A claim \"written in this same answer\" stands only if that claim is itself kept by these rules; when it is dropped, the sentence citing it is dropped as claim_not_found.",
  "needed_not_missing: a sentence that is not missing_evidence names a needed fact key, document kind or other words.",
  "preference_words: the sentence says the funder prefers, prefer, preferred, favors, favor, favored, favours, favour, favoured or looks for something, and cites no official source (an approved rule, or a statement or claim labelled official_requirement).",
  "verified_fact: no_fact_finding_or_award if it cites no fact, finding or award record; finding_unknown if a cited finding's outcome is unknown; numbers_not_in_sources if a number, number word or capitalised month of the sentence is not written in the cited facts, findings and award records, read together (never in a cited rule or statement); names_not_in_sources if a capitalised word that is not the first word of a sentence, not a US state name, not a month, and not The, This, A, An, In, On, For or And, is not a word of the cited facts, findings and award records (in any case).",
  "official_requirement: no_official_source if it cites no approved rule and no statement or claim labelled official_requirement; numbers_not_in_sources unless one single cited official source (one rule, or one statement read with its quote) writes every number, number word and capitalised month of the sentence.",
  "reasonable_analysis: analysis_basis unless it cites at least one claim or statement whose label is not reasonable_analysis; pattern_numbers if it cites a historical_pattern claim or statement and holds any digit or any number word at all, even one the pattern writes; otherwise numbers_not_in_sources if a number or number word of the sentence is written in none of the cited texts (months are not checked).",
  "missing_evidence: missing_names_one unless exactly one of needed_fact_key, needed_doc_kind and needed_other is set; needed_other if those words are blank; fact_already_usable if needed_fact_key is among confirmed_fact_keys; missing_cause unless it cites an approved rule, a statement or a section; numbers_not_in_sources if a number or number word of the sentence is written in none of the cited texts (months are not checked).",
  "historical_pattern written by the model: pattern_not_by_code.",
  "Support (supported): read what the sentence cites, as written. \"yes\" when the cited texts say what the sentence says. \"no\" when the sentence states something they do not: another number, date or amount, a name, or a quality, plan or fact they never mention, even with no number in it. A sentence that only draws a plain consequence of what it cites (what a draft should do about a scored criterion, how to present a stated fact) is \"yes\".",
];
const EXAMPLES = [
  { item: { section: "strengths", label: "verified_fact", text: "The shop owns 9 delivery vans.", refs: [{ kind: "fact", id: 1, text: "Resources: Owns 7 delivery vans" }] }, answer: { verdict: "dropped", reason: "numbers_not_in_sources", supported: "no" } },
  { item: { section: "comparable_awards", label: "reasonable_analysis", text: "Many recorded awards went to city governments.", refs: [{ kind: "claim", id: 3, label: "historical_pattern", text: "In the 40 award records retrieved, 22 had a recipient recorded as a government body.", written: "by code" }] }, answer: { verdict: "dropped", reason: "pattern_numbers", supported: "no" } },
  { item: { section: "risks", label: "reasonable_analysis", text: "The draft must be final before November 3, 2030.", refs: [{ kind: "profile_item", id: 8, label: "official_requirement", text: "Applications are due on October 3, 2030.", quote: "Applications are due on October 3, 2030." }] }, answer: { verdict: "kept", reason: null, supported: "no" } },
  { item: { section: "objectives", label: "reasonable_analysis", text: "Opening a second kitchen would let the caterer serve the hospitals it names.", refs: [{ kind: "fact", id: 4, text: "Expected outcomes: Open a second kitchen to cater for two hospitals" }, { kind: "profile_item", id: 9, label: "official_requirement", text: "Projects must expand food service capacity.", quote: "Projects must expand food service capacity." }] }, answer: { verdict: "kept", reason: null, supported: "yes" } },
  { item: { section: "missing_evidence", label: "missing_evidence", text: "Ask the customer for its insurance certificate.", needed_fact_key: null, needed_doc_kind: "other", needed_other: null, confirmed_fact_keys: ["legal_name"], refs: [{ kind: "fact", id: 2, text: "Legal name: Juniper Catering LLC" }] }, answer: { verdict: "dropped", reason: "missing_cause", supported: "yes" } },
];

it.skipIf(!process.env.EVAL_TOOLS)("writes the E6 second-label file", () => {
  const gold = JSON.parse(readFileSync(`${V1}/e6-unsupported-claims/gold.json`, "utf8"));
  const recorded = JSON.parse(readFileSync(`${V1}/recorded/e6-briefs.json`, "utf8"));
  const byId = new Map(e6Items(gold, recorded).map((x) => [x.id, x.item]));
  const sample = (gold.sentences as { id: string }[]).filter((_, i) => i % 4 === 0).map((s) => ({ id: opaque(s.id), ...byId.get(s.id)! }));
  sample.sort((a, b) => a.id.localeCompare(b.id));
  if (new Set(sample.map((s) => s.id)).size !== sample.length) throw new Error("opaque ids collide");
  const out = join(tmpdir(), "e6-second-label.json");
  writeFileSync(out, `${JSON.stringify({ set: "e6", rule: RULE, instruction: INSTRUCTION, rules: RULES, examples: EXAMPLES, items: sample }, null, 2)}\n`);
  console.log(`E6 second-label file written to ${out}`);
});
