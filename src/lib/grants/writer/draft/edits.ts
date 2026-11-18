// Grant writer Phase 4 Task 11 (spec §11): what a guided edit may change. The write_section job checks the answer with checkAnswer and
// then runs editAllowed on what is kept against the version the edit started from; a refusal saves nothing (edit_refused). Pure.
// - Improve clarity keeps every cite, every number, date, amount and name, every qualifier next to a number (the reader's qualifier,
//   which holds about, approximately, up to, at least, nearly, over, under, more than, less than and more) and every gap, each as a
//   multiset, and adds none. Numbers are read by the check's own reader (numbers.ts), names are the names rule's tokens (check.ts).
// - Strengthen evidence keeps every sentence of the current version word for word with its kind, gap and cites, and adds only fact
//   sentences that cite a source the section did not cite.
// - Align with criteria (ruling T11-a) keeps every one of those tokens and every gap as clarity does, but may add: new sentences passed
//   the sentence check, and gaps for what it cannot answer. Each of the section's criteria maps to a paragraph that holds a fact, plan or
//   gap sentence.
// LIMIT: the multisets are of the whole body, so two numbers that the same cites hold, swapped between sentences, are not seen (checkDraft
// already refuses a number its sentence's cites do not hold); the independent reviewer and staff own that (numbers.ts LIMITS).
import { fold } from "@/lib/grants/research/split";
import type { Ref } from "../contract/refs";
import type { SectionBody, Sentence } from "./body";
import { type CheckContext, checkDraft, type Flag, namesIn } from "./check";
import { readNumbers } from "./numbers";

export type EditAction = "improve_clarity" | "strengthen_evidence" | "align_criteria";
export const EDIT_REFUSALS = ["cite_lost", "fact_changed", "fact_added", "gap_lost", "sentence_lost", "criterion_unanswered"] as const;
export type EditRefusal = (typeof EDIT_REFUSALS)[number];
/** Which criteria a paragraph answers: `paragraph` is an index into the body checked (-1 for none). */
export type CriterionAnswer = { paragraph: number; criterionRefKeys: string[] };
type EditCheck = { ok: true } | { ok: false; reason: EditRefusal };

const OK = { ok: true } as const;
const no = (reason: EditRefusal): EditCheck => ({ ok: false, reason });
const sentencesOf = (b: SectionBody) => b.paragraphs.flatMap((p) => p.sentences);
const gapKey = (s: Sentence) => `${s.gap?.factKey ?? ""}|${s.gap?.docKind ?? ""}|${s.gap?.other?.trim() ?? ""}`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Bag = Map<string, number>;
const bag = (keys: string[]): Bag => keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>());
// lost: `before` holds something more often than `after`; added: the other way round
const compare = (before: Bag, after: Bag) => ({
  lost: [...before].some(([k, n]) => n > (after.get(k) ?? 0)),
  added: [...after].some(([k, n]) => n > (before.get(k) ?? 0)),
});

// the sentences that state something: a gap sentence states a need, compared by the need it names
const stated = (b: SectionBody) => sentencesOf(b).filter((s) => s.kind !== "gap");
const numbersOf = (b: SectionBody) => stated(b).flatMap((s) => readNumbers(s.text, [], false).nums)
  .map((n) => `${n.type}|${typeof n.value === "number" ? Number(n.value.toPrecision(12)) : n.value}|${n.qualifier ?? ""}`);
// Each name either body holds, counted in each body's folded text: a capital that only opens a sentence ("Families in ..." against "In
// ..., families") is then no name gained or lost, while a name changed, dropped or added still is.
function nameBags(before: SectionBody, after: SectionBody): [Bag, Bag] {
  const texts = [stated(before).map((s) => fold(s.text)), stated(after).map((s) => fold(s.text))];
  const names = new Set([...stated(before), ...stated(after)].flatMap((s) => namesIn(readNumbers(s.text, [], false).rest).map(fold)));
  const count = (side: string[], name: string) => {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "gu");
    return side.reduce((n, t) => n + (t.match(pattern)?.length ?? 0), 0);
  };
  return [new Map([...names].map((n) => [n, count(texts[0]!, n)])), new Map([...names].map((n) => [n, count(texts[1]!, n)]))];
}

/**
 * The sentence check of a model answer (checkDraft in model mode: a sentence that fails a rule is dropped and counted). For an edit
 * (ruling T11-d), a sentence that repeats one of `before` word for word (text, kind, cites and need; each sentence of `before` matched
 * once) is kept whatever it fails, and its number and name flags (`trace`) go with it to the save, so a flagged staff sentence the model
 * left alone stays flagged and still blocks approval. Only new or changed sentences can be dropped.
 */
export function checkAnswer(answer: SectionBody, before: SectionBody | null, refs: Ref[], ctx: Omit<CheckContext, "mode">): { kept: SectionBody; dropped: number; trace: Flag[] } {
  const key = (s: Sentence) => JSON.stringify([s.text.trim(), s.kind, [...s.cites].sort(), gapKey(s)]);
  const left = before === null ? [] : sentencesOf(before).map(key);
  const unchanged = new Set<number>();
  for (const s of sentencesOf(answer)) {
    const at = left.indexOf(key(s));
    if (at < 0) continue;
    unchanged.add(s.id);
    left.splice(at, 1);
  }
  const { flags } = checkDraft(answer, refs, { ...ctx, mode: "staff" });
  const failed = new Set(flags.map((f) => f.sentenceId));
  const keep = (s: Sentence) => unchanged.has(s.id) || !failed.has(s.id);
  return {
    kept: { paragraphs: answer.paragraphs.map((p) => ({ sentences: p.sentences.filter(keep) })).filter((p) => p.sentences.length > 0) },
    dropped: sentencesOf(answer).filter((s) => !keep(s)).length,
    trace: flags.filter((f) => unchanged.has(f.sentenceId) && (f.rule === "number_untraced" || f.rule === "name_untraced")),
  };
}

function evidenceKept(before: SectionBody, after: SectionBody): EditCheck {
  const left = sentencesOf(after);
  for (const s of sentencesOf(before)) {
    const same = (t: Sentence) => t.kind === s.kind && t.text.trim() === s.text.trim() && gapKey(t) === gapKey(s);
    const at = left.findIndex((t) => same(t) && s.cites.every((c) => t.cites.includes(c)));
    if (at < 0) return no(left.some(same) ? "cite_lost" : "sentence_lost");
    left.splice(at, 1);
  }
  const used = new Set(sentencesOf(before).flatMap((s) => s.cites));
  return left.every((t) => t.kind === "fact" && t.cites.some((c) => !used.has(c))) ? OK : no("fact_added");
}

/** Spec §11: whether a guided edit's checked answer `after` may be saved on top of `before`. Align passes the section's criteria and the
 *  answer's paragraphs for them (answersIn). */
export function editAllowed(action: EditAction, before: SectionBody, after: SectionBody,
                            criteria?: { criterionRefKeys: string[]; answers: CriterionAnswer[] }): EditCheck {
  if (action === "strengthen_evidence") return evidenceKept(before, after);
  const numbers = compare(bag(numbersOf(before)), bag(numbersOf(after)));
  const names = compare(...nameBags(before, after));
  const cites = compare(bag(stated(before).flatMap((s) => s.cites)), bag(stated(after).flatMap((s) => s.cites)));
  const gaps = compare(bag(sentencesOf(before).filter((s) => s.kind === "gap").map(gapKey)), bag(sentencesOf(after).filter((s) => s.kind === "gap").map(gapKey)));
  if (numbers.lost || names.lost) return no("fact_changed");
  if (cites.lost) return no("cite_lost");
  if (gaps.lost) return no("gap_lost");
  if (action === "improve_clarity") return numbers.added || names.added || cites.added || gaps.added ? no("fact_added") : OK;
  const answered = (key: string) => (criteria?.answers ?? []).some((a) => a.criterionRefKeys.includes(key) &&
    (after.paragraphs[a.paragraph]?.sentences.some((s) => s.kind !== "framing") ?? false));
  return (criteria?.criterionRefKeys ?? []).every(answered) ? OK : no("criterion_unanswered");
}
