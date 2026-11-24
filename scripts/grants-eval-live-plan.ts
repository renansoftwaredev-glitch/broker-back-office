// Phase 3 Task 52 (spec §17.5): the pure half of the live eval runs, with no side effect on import so tests and Phase 4 (gate 4G) can import it:
// the budget guard and the estimate. Nothing here reads the environment or calls a model; loadSets reads the v1 files.
import { readdirSync, readFileSync } from "node:fs";
import { AI_MODELS, GRANT_RESEARCH_MAX_TOKENS } from "@/lib/ai/step";
import { patternSentence } from "@/lib/grants/awards/patterns";
import { codeClaims } from "@/lib/grants/research/brief";
import { GATING_PARTS } from "@/lib/grants/research/claims";
import { briefInput, SYSTEM as BRIEF_SYSTEM } from "@/lib/grants/research/prompts/brief";
import { extractInput, SYSTEM as EXTRACT_SYSTEM } from "@/lib/grants/research/prompts/extract";
import { inferInput, SYSTEM as INFER_SYSTEM } from "@/lib/grants/research/prompts/infer";
import { supportInput, SYSTEM as SUPPORT_SYSTEM } from "@/lib/grants/research/prompts/support";
import { type CallSize, worstCaseMicrocents } from "@/lib/grants/research/reserve";
import { split } from "@/lib/grants/research/split";
import { e7Texts, fixtureInputs } from "../tests/grants/evals/score";

export type LiveRun = "L1" | "L2" | "L3" | "L4" | "L5";
export const LIVE_RUNS: readonly LiveRun[] = ["L1", "L2", "L3", "L4", "L5"];
export type CallKind = "grant_extract" | "grant_support" | "grant_infer" | "grant_brief";
export type PlannedCall = { kind: CallKind; key: string; size: CallSize };

export type GuardResult = "ok" | "not_enabled" | "no_budget" | "over_budget";
/** Whether a paid run may start: the switch is on, a budget was given, and the estimate fits it. The checks come in that order. */
export function guardLiveRun(env: { GRANT_EVAL_LIVE?: string }, budgetCents: number | null, estimateCents: number): GuardResult {
  if (env.GRANT_EVAL_LIVE !== "1") return "not_enabled";
  if (budgetCents === null || !Number.isFinite(budgetCents) || budgetCents <= 0) return "no_budget";
  // fail closed: a NaN, infinite or negative estimate is never "ok" (NaN passes a plain ">" test)
  if (!Number.isFinite(estimateCents) || estimateCents < 0) return "over_budget";
  return estimateCents > budgetCents ? "over_budget" : "ok";
}

type SetKey = "e1" | "e3" | "e4" | "e6" | "e7" | "e10";
export type EvalSets = { sources: Record<string, string>; gold: Record<SetKey, unknown>; recorded: Record<SetKey, unknown> };

const V1 = "tests/grants/evals/v1";
const FILES: Record<SetKey, [string, string]> = {
  e1: ["e1-citations", "e1-extract.json"], e3: ["e3-requirements", "e3-extract.json"], e4: ["e4-rubric", "e4-extract.json"],
  e6: ["e6-unsupported-claims", "e6-briefs.json"], e7: ["e7-isolation", "e7-cache.json"], e10: ["e10-fact-inference", "e10-answers.json"],
};
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
/** The v1 sets and their recorded NOFO texts, as files. */
export function loadSets(): EvalSets {
  const keys = Object.keys(FILES) as SetKey[];
  return {
    sources: Object.fromEntries(readdirSync(`${V1}/sources`).map((f) => [`sources/${f}`, readFileSync(`${V1}/sources/${f}`, "utf8")])),
    gold: Object.fromEntries(keys.map((k) => [k, readJson(`${V1}/${FILES[k][0]}/gold.json`)])) as Record<SetKey, unknown>,
    recorded: Object.fromEntries(keys.map((k) => [k, readJson(`${V1}/recorded/${FILES[k][1]}`)])) as Record<SetKey, unknown>,
  };
}

export type Item = { part: string; text: string; quote: string };
type Obj = Record<string, unknown>;
const missing = (what: string): never => {
  throw new Error(`The eval sets are missing ${what}.`);
};
const arr = (x: unknown, what: string): Obj[] => (Array.isArray(x) ? (x as Obj[]) : missing(what));
const answersOf = (recorded: unknown): Record<string, unknown> => ((recorded as Obj | undefined)?.answers as Record<string, unknown> | undefined) ?? {};
const itemsOf = (answer: unknown): Item[] => (answer as { items?: Item[] } | undefined)?.items ?? [];

/** One section the live run extracts from, by the key its recorded answer carries, and what it holds in the hand-written fixtures. */
export type EvalSection = {
  key: string;
  set: "e1" | "e3e4" | "e10";
  nofo: string;
  heading: string;
  kind: string;
  text: string;
  doc: { title: string; doc_type: string };
  recorded: Item[];
};

// a NOFO's stored text, as the recorded sources hold it: the "recorded:" first line, then the normalized body
const bodyOf = (sources: Record<string, string>, path: string): string => {
  const [, ...rest] = (sources[path] ?? "").split(/\r?\n/);
  return rest.join(" ").trim();
};

/** Every section the live runs read, each once: E1's, E3's and E4's (one entry where they share a NOFO section) and E10's profiles. */
export function sectionsOf(sets: EvalSets): EvalSection[] {
  const out: EvalSection[] = [];
  for (const s of arr((sets.gold.e1 as Obj).sections, "e1 sections")) {
    out.push({
      key: `e1/${s.id}`, set: "e1", nofo: "e1", heading: String(s.title), kind: "other", text: String(s.text),
      doc: { title: "Synthetic notice of funding opportunity (E1)", doc_type: "nofo" }, recorded: itemsOf(answersOf(sets.recorded.e1)[String(s.id)]),
    });
  }
  const seen = new Set<string>();
  for (const set of ["e3", "e4"] as const) {
    const answers = answersOf(sets.recorded[set]);
    for (const nofo of arr((sets.gold[set] as Obj).nofos, `${set} nofos`)) {
      const text = bodyOf(sets.sources, String(nofo.source));
      for (const section of split(text, [0])) {
        const key = `${nofo.id}#${section.section_no}`;
        if (!(key in answers) || seen.has(key)) continue;
        seen.add(key);
        out.push({
          key, set: "e3e4", nofo: String(nofo.id), heading: section.heading, kind: section.section_kind, text: text.slice(section.char_start, section.char_end),
          doc: { title: String(nofo.title), doc_type: "nofo" }, recorded: itemsOf(answers[key]),
        });
      }
    }
  }
  for (const p of arr((sets.gold.e10 as Obj).profiles, "e10 profiles")) {
    const extract = (answersOf(sets.recorded.e10)[String(p.id)] as { extract?: unknown } | undefined)?.extract;
    out.push({
      key: `e10/${p.id}`, set: "e10", nofo: `e10/${p.id}`, heading: String(p.document), kind: "other", text: String(p.text),
      doc: { title: String(p.document), doc_type: "nofo" }, recorded: itemsOf(extract),
    });
  }
  return out;
}

export const isGating = (i: Item): boolean => (GATING_PARTS as readonly string[]).includes(i.part);
const sized = (kind: CallKind, system: string, input: string): CallSize => ({ systemChars: system.length, inputChars: input.length, maxTokens: GRANT_RESEARCH_MAX_TOKENS[kind] });
/** A section's support input over its gating items, or null when it has none (no support call is made). */
export const supportOf = (text: string, items: readonly Item[]): string | null => {
  const gating = items.filter(isGating);
  return gating.length ? supportInput(text, gating.map((it, index) => ({ index, text: it.text, quote: it.quote }))) : null;
};
/** An infer call's input from a document's items and its pattern sentences. */
export const inferOf = (items: readonly { part: string; text: string }[], patterns: readonly string[]): string =>
  inferInput(items.map((it, i) => ({ id: i + 1, part: it.part, text: it.text })), patterns.map((text, i) => ({ id: items.length + i + 1, text })));

/** The documents an infer call reads: each E3 or E4 NOFO and each E10 profile, with its items and the profile's pattern sentences. */
export function inferDocs(sections: EvalSection[], sets: EvalSets, items: (s: EvalSection) => Item[] = (s) => s.recorded): { key: string; items: Item[]; patterns: string[] }[] {
  const byNofo = new Map<string, Item[]>();
  for (const s of sections) if (s.nofo !== "e1") byNofo.set(s.nofo, [...(byNofo.get(s.nofo) ?? []), ...items(s)]);
  const profiles = new Map(arr((sets.gold.e10 as Obj).profiles, "e10 profiles").map((p) => [`e10/${p.id}`, p]));
  return [...byNofo].map(([key, list]) => ({
    key, items: list, patterns: arr(profiles.get(key)?.patterns ?? [], "patterns").map((p) => patternSentence(p.value as Parameters<typeof patternSentence>[0])),
  }));
}

/** One brief's inputs, as the E6 harness hands them to the prompt. */
export function briefInputsOf(sets: EvalSets): { key: string; inputs: ReturnType<typeof fixtureInputs> }[] {
  const gold = sets.gold.e6 as Obj;
  const grants = arr(gold.grants, "e6 grants");
  return arr(gold.briefs, "e6 briefs").map((app) => {
    const grant = grants.find((g) => g.id === app.grant) ?? missing(`the grant of brief ${String(app.key)}`);
    return { key: String(app.key), inputs: fixtureInputs(grant as never, app as never) };
  });
}

const ONLY_SETS = ["e1", "e3", "e4", "e10"] as const;
/** FR-6 (--only): the sections each name selects: a set (its recorded fixture's sections), a document (a NOFO id or an E10 profile key) or
 * one section by its key. A name that selects none is an error, so a typo never plans an empty run. */
export function onlySections(sections: EvalSection[], sets: EvalSets, names: readonly string[]): EvalSection[] {
  const inSet = (name: string, s: EvalSection) =>
    (ONLY_SETS as readonly string[]).includes(name) && (s.set === name || (s.set === "e3e4" && s.key in answersOf(sets.recorded[name as SetKey])));
  const named = (name: string, s: EvalSection) => s.key === name || s.nofo === name || inSet(name, s);
  for (const name of names) if (!sections.some((s) => named(name, s))) throw new Error(`--only: ${name} selects no section (sets: ${ONLY_SETS.join(", ")}, a document or a section key).`);
  return sections.filter((s) => names.some((name) => named(name, s)));
}
/** FR-6 round 2: the selected sections of each document whose every section is selected, so its infer call reads the whole document. */
export const wholeDocSections = (selected: EvalSection[], all: EvalSection[]): EvalSection[] =>
  selected.filter((s) => all.filter((a) => a.nofo === s.nofo).every((a) => selected.some((x) => x.key === a.key)));

/** The calls a run makes, one entry each. L1: every step on the gold sets. L2: extract and infer on E3, E4, E10. L3: the support checks. L4: the largest NOFO end to end. L5: E7's requests.
 * With `only` (FR-6), extract and support on the sections it names, infer on each document whose sections are all named, and no brief.
 * `withInfer` false (FR-6 round 3, --no-infer): no infer call in any run. */
export function plannedCalls(run: LiveRun, sets: EvalSets, only?: readonly string[], withInfer = true): PlannedCall[] {
  const sections = sectionsOf(sets);
  const extract = (list: EvalSection[]): PlannedCall[] =>
    list.map((s) => ({ kind: "grant_extract", key: s.key, size: sized("grant_extract", EXTRACT_SYSTEM, extractInput({ heading: s.heading, section_kind: s.kind as never, text: s.text }, s.doc)) }));
  const support = (list: EvalSection[]): PlannedCall[] =>
    list.flatMap((s) => {
      const input = supportOf(s.text, s.recorded);
      return input ? [{ kind: "grant_support" as const, key: s.key, size: sized("grant_support", SUPPORT_SYSTEM, input) }] : [];
    });
  const infer = (list: EvalSection[]): PlannedCall[] =>
    (withInfer ? inferDocs(list, sets) : []).map((d) => ({ kind: "grant_infer" as const, key: d.key, size: sized("grant_infer", INFER_SYSTEM, inferOf(d.items, d.patterns)) }));
  const briefs = (): PlannedCall[] =>
    briefInputsOf(sets).flatMap(({ key, inputs }) => {
      const codes = codeClaims(inputs);
      return ([0, 1, 2, 3] as const).map((call) => ({ kind: "grant_brief" as const, key: `${key}/${call}`, size: sized("grant_brief", BRIEF_SYSTEM, briefInput(call, inputs, codes)) }));
    });
  if (only) {
    const some = onlySections(sections, sets, only);
    return [...extract(some), ...support(some), ...infer(wholeDocSections(some, sections))];
  }
  switch (run) {
    case "L1": return [...extract(sections), ...support(sections), ...infer(sections), ...briefs()];
    case "L2": {
      const some = sections.filter((x) => x.set !== "e1");
      return [...extract(some), ...infer(some)];
    }
    case "L3": return support(sections);
    case "L4": {
      const chars = new Map<string, number>();
      for (const x of sections) if (x.set === "e3e4") chars.set(x.nofo, (chars.get(x.nofo) ?? 0) + x.text.length);
      const biggest = [...chars].sort((a, b) => b[1] - a[1])[0]?.[0];
      const some = sections.filter((x) => x.nofo === biggest);
      return [...extract(some), ...support(some), ...infer(some)];
    }
    case "L5":
      return [...e7Texts(sets.gold.e7, sets.recorded.e7)]
        .filter(([id]) => id.startsWith("E7-R"))
        .flatMap(([id, inputs]) => inputs.map((input, i) => ({ kind: "grant_brief" as const, key: `${id}/${i}`, size: sized("grant_brief", BRIEF_SYSTEM, input) })));
  }
}

/** The most a run can cost: each call at worstCaseMicrocents on its step's model, summed and rounded up to whole cents. */
export function planLiveRun(run: LiveRun, sets: unknown, only?: readonly string[], withInfer = true): { calls: number; estimateCents: number } {
  const calls = plannedCalls(run, sets as EvalSets, only, withInfer);
  const microcents = calls.reduce((sum, c) => sum + worstCaseMicrocents(c.size, AI_MODELS[c.kind]), 0);
  return { calls: calls.length, estimateCents: Math.ceil(microcents / 1_000_000) };
}
