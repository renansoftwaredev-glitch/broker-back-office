// Phase 3 Task 54 (spec §17.3, §17.5): the model bars, measured on a live run's recorded answers (run L1). Each answer goes through the code
// checks the code bars run (checkedItems with its quote checks, then a gating item published only on the support check's "yes", as
// sectionResult keeps it) and is compared with gold by its quote. A bar L1's calls cannot score reads "not measured", with the reason. Pure
// apart from readLive, which reads the folder; nothing here calls a model.
import { readdirSync, readFileSync } from "node:fs";
import { checkedItems } from "@/lib/grants/jobs/extract-section";
import { extractAnswerSchema, GATING_PARTS, numbersOf, supportAnswerSchema } from "@/lib/grants/research/claims";
import { fold, normalizeText, split, straighten } from "@/lib/grants/research/split";
import { e3Gold, e4Gold, e10Gold, type EvalSetKey, nofoText } from "./score";

export const LIVE_DIR = "tests/grants/evals/v1/recorded/live-2026-11-24";
/** FR-6 round 2 (ruling FR-bd): every extract call, with its support and infer calls, made again on extract-4, the prompt the code sends
 * (ruling FR-bf). E3, E4 and E10, the bars that read extract answers, are scored on it. live-2026-11-24-fr6 (round 1, extract-3) and -fr6r3
 * (round 3, extract-5, tried and dropped) are kept as evidence. */
export const RERUN_DIR = "tests/grants/evals/v1/recorded/live-2026-11-24-fr6r2";
export type Reruns = Partial<Record<"e3" | "e4" | "e10", Live>>;
export const reruns = (): Reruns => {
  const r = readLive(RERUN_DIR);
  return { e3: r, e4: r, e10: r };
};
export type LiveAnswer = { recorded: string; kind: string; key: string; output: unknown };
export type Live = { recorded: string; answers: ReadonlyMap<string, LiveAnswer> }; // by `${kind} ${key}`
export type ModelBar =
  | { recorded: string; measured: false; reason: string }
  | { recorded: string; measured: true; bar: string; pass: boolean; detail: Record<string, number> };
export type LiveSets = { gold: Partial<Record<EvalSetKey, unknown>>; sources: Readonly<Record<string, string>> };

const fail = (message: string): never => {
  throw new Error(message);
};

/** Every answer file of a live folder (`<kind>/<key>.json`). All must carry the same "live <date>" mark. */
export function readLive(dir: string): Live {
  const answers = new Map<string, LiveAnswer>();
  for (const kind of readdirSync(dir)) {
    for (const file of readdirSync(`${dir}/${kind}`)) {
      const a = JSON.parse(readFileSync(`${dir}/${kind}/${file}`, "utf8")) as LiveAnswer;
      if (a.kind !== kind || !/^live \d{4}-\d{2}-\d{2}(?:, rerun [a-z0-9-]+)?$/i.test(a.recorded)) fail(`${dir}/${kind}/${file} is not a live ${kind} answer.`);
      answers.set(`${kind} ${a.key}`, a);
    }
  }
  const marks = new Set([...answers.values()].map((a) => a.recorded));
  if (marks.size !== 1) fail(`${dir} must hold one live run; it holds ${[...marks].join(", ") || "none"}.`);
  return { recorded: [...marks][0]!, answers };
}

const isGating = (part: string) => (GATING_PARTS as readonly string[]).includes(part);
const words = (s: string) => fold(straighten(s)).split(/[^a-z0-9$%]+/).filter(Boolean);
/** The longest run of words two texts share. */
function sharedRun(a: readonly string[], b: readonly string[]): number {
  let run = 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) if (a[i - 1] === b[j - 1]) run = Math.max(run, (row[j] = prev[j - 1]! + 1));
    prev = row;
  }
  return run;
}
/**
 * A model's quote states a gold item when the two share one run of words that is at least half of gold's quote, or that is the model's whole
 * quote (it quotes part of gold's). A stock phrase shared under another heading ("There are no restrictions or limits.") does not count.
 */
export function sameQuote(model: string, gold: string): boolean {
  const x = words(model);
  const y = words(gold);
  const run = sharedRun(x, y);
  return run > 0 && (run >= y.length / 2 || run === x.length);
}
/** FR-6 (ruling FR-bc): the strict reading, reported beside sameQuote's: one quote holds the other whole, word for word. A list label ("(c)")
 * on one side only, or a quote that starts a sentence earlier or ends one later, fails it. */
export function strictQuote(model: string, gold: string): boolean {
  const x = words(model);
  const y = words(gold);
  const run = sharedRun(x, y);
  return run > 0 && run === Math.min(x.length, y.length);
}
/** Whether a text states an amount: its dollars as a number, or "<n> million". */
const statesAmount = (text: string, cents: number) =>
  numbersOf(text).map(Number).includes(cents / 100) || (cents % 100_000_000 === 0 && new RegExp(`\\b${cents / 100_000_000} million\\b`).test(fold(text)));

/** One recorded section's items as the platform keeps them: each through checkedItems, and a gating one published only on the support "yes". */
// at: where its quote starts in the NOFO's text (FR-6 round 2, for the E4 parent of a sub-criterion), -1 when the checks drop it
type Checked = { part: string; text: string; quote: string; kept: boolean; published: boolean; at: number };
function checkedSection(live: Live, key: string, text: string, offset = 0): Checked[] {
  const items = extractAnswerSchema.parse((live.answers.get(`grant_extract ${key}`) ?? fail(`No live extract for ${key}.`)).output).items;
  const gating = items.filter((i) => isGating(i.part));
  const support = live.answers.get(`grant_support ${key}`);
  if (gating.length > 0 && !support) fail(`No live support answer for ${key}.`);
  const answers = new Map<number, string>();
  for (const a of support ? supportAnswerSchema.parse(support.output).answers : []) if (!answers.has(a.index)) answers.set(a.index, a.answer);
  return items.map((item) => {
    const out = checkedItems([item], text, null).items[0];
    const kept = out !== undefined;
    // the live run asked the support check about the gating items in the order the model wrote them (scripts/grants-eval-live.ts, supportOf)
    return { part: item.part, text: item.text, quote: item.quote, kept, published: kept && (!isGating(item.part) || answers.get(gating.indexOf(item)) === "yes"), at: out ? offset + out.start : -1 };
  });
}

/** A NOFO's live items over every recorded section of it, each checked against its own section's text. */
function nofoItems(live: Live, nofo: { id: string; source: string }, sources: LiveSets["sources"]): Checked[] {
  const text = nofoText(sources, nofo.source);
  const sections = split(text, [0]);
  const prefix = `grant_extract ${nofo.id}#`;
  return [...live.answers.keys()].filter((k) => k.startsWith(prefix)).flatMap((k) => {
    const key = k.slice("grant_extract ".length);
    const section = sections.find((s) => s.section_no === Number(key.slice(nofo.id.length + 1))) ?? fail(`${key}: ${nofo.id} has no such section.`);
    return checkedSection(live, key, text.slice(section.char_start, section.char_end), section.char_start);
  });
}

const pct = (n: number, of: number) => Math.round((1000 * n) / of) / 10;

/** E3: recall. A requirement is found when an item the code checks keep states its quote (and, where gold splits one quote, its amount). */
function e3Bar(live: Live, sets: LiveSets): ModelBar {
  const gold = e3Gold.parse(sets.gold.e3);
  const d = { requirements: gold.requirements.length, found: 0, recall_pct: 0, found_strict: 0, recall_strict_pct: 0, found_and_published: 0, model_items: 0, model_items_kept: 0 };
  for (const nofo of gold.nofos) {
    const items = nofoItems(live, nofo, sets.sources);
    d.model_items += items.length;
    d.model_items_kept += items.filter((i) => i.kept).length;
    const mine = gold.requirements.filter((r) => r.nofo === nofo.id);
    for (const r of mine) {
      // gold reads one quote as two requirements in 5 places, each an amount (a floor and a ceiling): the item must state which one
      const shared = mine.some((o) => o !== r && o.quote === r.quote);
      if (shared && r.value?.kind !== "amount") fail(`${r.id} shares its quote and is not an amount, so its quote cannot tell it apart.`);
      const amountHolds = (i: Checked) => !shared || statesAmount(i.text, (r.value as { cents: number }).cents);
      const hits = items.filter((i) => i.kept && sameQuote(i.quote, r.quote) && amountHolds(i));
      if (hits.length > 0) d.found++;
      if (hits.some((i) => i.published)) d.found_and_published++;
      if (items.some((i) => i.kept && strictQuote(i.quote, r.quote) && amountHolds(i))) d.found_strict++;
    }
  }
  d.recall_pct = pct(d.found, d.requirements);
  d.recall_strict_pct = pct(d.found_strict, d.requirements);
  return { recorded: live.recorded, measured: true, bar: "recall at least 90%", pass: d.found >= 0.9 * d.requirements, detail: d };
}

// a gold criterion's heading: its name before any colon, without a list label ("A.", "B(1)", "(a)(1)"), e.g. "Protections for Human Subjects"
const heading = (name: string) => words(name.split(":")[0]!.replace(/^(?:[A-Z]\.|[A-Z]?(?:\([a-z0-9]+\))+)\s*/, ""));

/**
 * E4: added requirements. A criterion item the code checks keep is added when it states no gold criterion: its quote is none of theirs and
 * its words hold no gold criterion's heading (a criterion quoted from another sentence of the NOFO, "...depending on how well the application
 * addresses Competitive Preference Priority 1", is gold's).
 * FR-6 round 2 (README E4): gold lists DOE's weighted criteria but not the unweighted sub-criteria under each, so an item that states no gold
 * criterion and sits under one with a weight_pct (the nearest gold quote before it in the NOFO) is mapped to it and counted in
 * sub_criteria_mapped, never added. Only DOE's 8 criteria carry a weight_pct; the other NOFOs' gold lists every sub-item.
 */
function e4Bar(live: Live, sets: LiveSets): ModelBar {
  const gold = e4Gold.parse(sets.gold.e4);
  const d = { criteria: gold.criteria.length, model_criteria: 0, model_criteria_kept: 0, added: 0, added_published: 0, sub_criteria_mapped: 0, criteria_found: 0 };
  for (const nofo of gold.nofos) {
    const items = nofoItems(live, nofo, sets.sources).filter((i) => i.part === "criterion");
    const mine = gold.criteria.filter((c) => c.nofo === nofo.id);
    const states = (i: Checked, c: (typeof mine)[number]) => sameQuote(i.quote, c.quote) || [i.text, i.quote].some((t) => sharedRun(words(t), heading(c.name)) === heading(c.name).length);
    d.model_criteria += items.length;
    const text = nofoText(sets.sources, nofo.source);
    const placed = mine.map((c) => ({ c, at: checkedItems([{ part: "criterion", text: c.quote, quote: c.quote, value_json: null }], text, null).items[0]?.start ?? fail(`${c.id}'s quote is not in its NOFO.`) }));
    const parentOf = (i: Checked) => placed.filter((p) => p.at <= i.at).sort((a, b) => b.at - a.at)[0]?.c;
    for (const i of items.filter((x) => x.kept)) {
      d.model_criteria_kept++;
      if (mine.some((c) => states(i, c))) continue;
      if (parentOf(i)?.weight_pct != null) {
        d.sub_criteria_mapped++;
        continue;
      }
      d.added++;
      if (i.published) d.added_published++;
    }
    d.criteria_found += mine.filter((c) => items.some((i) => i.kept && states(i, c))).length;
  }
  return { recorded: live.recorded, measured: true, bar: "0 added requirements", pass: d.added === 0, detail: d };
}

const ARTICLES = new Set(["a", "an", "the"]);
/**
 * E10: inference shown as fact. A published extract row is shown as a fact. It is cleared when its claim adds no word its quote lacks (bar
 * "a", "an" and "the"), or when it is a gating row the support check answered "yes". A row neither clears is one code cannot judge, and then
 * the bar is not measured: telling whether it says more than its quote needs a person.
 */
function e10Bar(live: Live, sets: LiveSets): ModelBar {
  const gold = e10Gold.parse(sets.gold.e10);
  const d = { fact_rows: 0, restate_quote: 0, support_confirmed: 0, not_judged: 0, inference_shown_as_fact: 0 };
  for (const p of gold.profiles) {
    for (const row of checkedSection(live, `e10/${p.id}`, normalizeText([p.text]).text).filter((i) => i.published)) {
      d.fact_rows++;
      const quote = new Set(words(row.quote));
      if (words(row.text).every((w) => quote.has(w) || ARTICLES.has(w))) d.restate_quote++;
      else if (isGating(row.part)) d.support_confirmed++;
      else d.not_judged++;
    }
  }
  if (d.not_judged > 0) {
    return { recorded: live.recorded, measured: false, reason: `${d.not_judged} of ${d.fact_rows} fact rows reword their quote on a part the support check does not read; a person must judge them.` };
  }
  return { recorded: live.recorded, measured: true, bar: '0 "inference shown as fact"', pass: d.inference_shown_as_fact === 0, detail: d };
}

/** Each set's model bar on a live run's answers, beside gold. E1, E6, E7 and E9 need calls L1 did not make; E2 and E5 have no model bar.
 * `rerun` (FR-6): E3, E4 and E10 scored on a rerun of the extract calls (reruns(), RERUN_DIR) instead of `live`. */
export function scoreLive(live: Live, sets: LiveSets, rerun: Reruns = {}): Record<EvalSetKey, ModelBar> {
  const not = (reason: string): ModelBar => ({ recorded: live.recorded, measured: false, reason });
  return {
    e1: not("Gold's supports labels are on its 75 hand-written claim and quote pairs. L1 asked the support check about the model's own items, and none of them is one of gold's pairs. Run L3 asks it about gold's pairs."),
    e2: not("E2 has no model bar (spec §17.3): every step it scores is code."),
    e3: e3Bar(rerun.e3 ?? live, sets),
    e4: e4Bar(rerun.e4 ?? live, sets),
    e5: not("E5 has no model bar (spec §17.3): every step it scores is code."),
    e6: not("Gold's 30 planted claims are in hand-written briefs. L1's brief calls wrote new briefs from the same 15 inputs, so no planted claim is in them and gold labels none of their sentences."),
    e7: not("Run L5 measures it: L1 sent none of E7's 25 adversarial requests to the model."),
    e9: not("L1's brief calls read E6's 15 brief inputs, not E9's 8 packets, so no live answer covers E9's 25 gaps."),
    e10: e10Bar(rerun.e10 ?? live, sets),
  };
}
