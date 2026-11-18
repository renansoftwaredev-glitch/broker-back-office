// Grant writer Phase 4 Task 11 (spec §11): what a guided edit may change. The write_section job checks the answer with checkAnswer and
// then runs editAllowed on what is kept against the version the edit started from; a refusal saves nothing (edit_refused). Pure.
// Ruling T11-e: every fact, plan and gap sentence has a signature: its kind, its cite set, its typed number tokens with their qualifiers
// (the check's own reader, numbers.ts; the reader's qualifiers hold about, approximately, up to, at least, nearly, over, under, more
// than, less than and more), its names (the names rule's tokens, check.ts, compared case-insensitively), its negation and relation words
// and, for a gap, the need it names. Wording inside a sentence may change; its signature may not. Framing sentences are free (the sentence
// check still holds them to the framing rules).
// - Improve clarity: the answer's signed sentences match the current version's one to one (order may change). So a merge, a split, a
//   cite moved or swapped, a kind relabelled, a number or name moved to another sentence, a negation or relation changed all fail.
// - Strengthen evidence: every signed sentence of the current version reappears, one to one; what is added is fact sentences citing a
//   source the section did not cite.
// - Align with criteria (ruling T11-a): every signed sentence of the current version reappears, one to one; anything added passed the
//   sentence check; each of the section's criteria maps to a paragraph that holds a fact, plan or gap sentence.
// A refusal is given the reason its whole-body tokens show (a gap's need lost: gap_lost, a number or name lost: fact_changed, a cite:
// cite_lost, something added to a clarity edit: fact_added), and fact_changed when they show none (the tokens moved between sentences,
// or a negation or relation changed); strengthen evidence names the old sentence's loss (evidenceLoss).
// LIMIT: an old sentence is paired with the answer's sentence that shares the most other words with it, so a swap between two sentences
// (of a name, a number or a cite) is seen only when their other words tell them apart (Hope Church runs the pantry / Grace Church runs
// the kitchen); a swap between sentences of identical other words, and a paraphrase closer to another sentence than to its own (refused,
// so safe), are the limits. The independent reviewer and staff own the rest (numbers.ts LIMITS).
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

// the signed sentences: those that state a fact, a plan or a need
const signed = (b: SectionBody) => sentencesOf(b).filter((s) => s.kind !== "framing");
const numberKey = (n: { type: string; value: number | string; qualifier: string | null }) =>
  `${n.type}|${typeof n.value === "number" ? Number(n.value.toPrecision(12)) : n.value}|${n.qualifier ?? ""}`;
const occurrences = (folded: string[], name: string) => {
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "gu");
  return folded.reduce((n, t) => n + (t.match(pattern)?.length ?? 0), 0);
};
// Names are counted in the folded text: a capital that only opens a sentence ("Families in ..." against "In ..., families") is then no
// name gained or lost, while a name changed, dropped or added still is.
const sameNames = (a: { folded: string; names: string[] }, b: { folded: string; names: string[] }) =>
  [...new Set([...a.names, ...b.names])].every((n) => occurrences([a.folded], n) === occurrences([b.folded], n));
const RELATIONS = /\b(?:not|no|never|none|neither|nor|without|cannot|before|after|since|until|by|from|through|during|prior\s+to|following|as\s+of)\b|n['’]t\b/giu;

type Signed = { s: Sentence; key: string; names: string[]; folded: string; words: Set<string> };
function signOf(s: Sentence): Signed {
  const { nums, rest } = readNumbers(s.text, [], false);
  const names = namesIn(rest).map(fold);
  const relations = (s.text.match(RELATIONS) ?? []).map((w) => fold(w).replace(/’/g, "'")).sort();
  const nameWords = new Set(names.flatMap((n) => n.split(" ")));
  return {
    s, names, folded: fold(s.text),
    key: JSON.stringify([s.kind, [...s.cites].sort(), nums.map(numberKey).sort(), relations, s.kind === "gap" ? gapKey(s) : ""]),
    words: new Set((fold(rest).match(/\p{L}+/gu) ?? []).filter((w) => !nameWords.has(w))), // the other words, which tell same-signature sentences apart
  };
}

// One to one. Each old signed sentence pairs with the answer's sentence that resembles it most (the most other words in common; on a
// tie, the same signature, then the same names, then the nearest place), and the pair is a match only when their signatures and names
// are the same. A sentence whose closest counterpart changed a cite, a number, a name or a relation is so caught even when another
// sentence of the answer now carries that signature (a cite or a number swapped between sentences). Neither side of a pair is re-paired.
function match(before: SectionBody, after: SectionBody): { lost: Sentence[]; added: Sentence[] } {
  const b = signed(before).map(signOf);
  const a = signed(after).map(signOf);
  const pairs = b.flatMap((x, i) => a.map((y, j) => ({ i, j, shared: [...x.words].filter((w) => y.words.has(w)).length, same: x.key === y.key, named: sameNames(x, y) })))
    .sort((p, q) => q.shared - p.shared || Number(q.same) - Number(p.same) || Number(q.named) - Number(p.named) || Math.abs(p.i - p.j) - Math.abs(q.i - q.j));
  const taken = { b: new Set<number>(), a: new Set<number>() };
  const lost = new Set(b.keys());
  const added = new Set(a.keys());
  for (const p of pairs) {
    if (taken.b.has(p.i) || taken.a.has(p.j)) continue;
    taken.b.add(p.i);
    taken.a.add(p.j);
    if (!p.same || !p.named) continue; // its closest counterpart changed it: that one stays added, and this one lost
    lost.delete(p.i);
    added.delete(p.j);
  }
  return { lost: [...lost].map((i) => b[i]!.s), added: [...added].map((j) => a[j]!.s) };
}

// The reason a refusal shows, from the whole-body tokens of the signed sentences.
function reasonOf(action: EditAction, before: SectionBody, after: SectionBody): EditRefusal {
  const tokens = (b: SectionBody) => signed(b).flatMap((s) => readNumbers(s.text, [], false).nums.map(numberKey));
  const names = [...new Set([...signed(before), ...signed(after)].flatMap((s) => namesIn(readNumbers(s.text, [], false).rest).map(fold)))];
  const folded = (b: SectionBody) => signed(b).map((s) => fold(s.text));
  const nameBag = (b: SectionBody) => new Map(names.map((n) => [n, occurrences(folded(b), n)]));
  const gaps = (b: SectionBody) => signed(b).filter((s) => s.kind === "gap").map(gapKey);
  const cites = (b: SectionBody) => signed(b).flatMap((s) => s.cites);
  const numbersCmp = compare(bag(tokens(before)), bag(tokens(after)));
  const namesCmp = compare(nameBag(before), nameBag(after));
  const citesCmp = compare(bag(cites(before)), bag(cites(after)));
  const gapsCmp = compare(bag(gaps(before)), bag(gaps(after)));
  if (gapsCmp.lost) return "gap_lost"; // first: a gap's own words count too, and "Information" reads as a name
  if (numbersCmp.lost || namesCmp.lost) return "fact_changed";
  if (citesCmp.lost) return "cite_lost";
  if (action === "improve_clarity" && (numbersCmp.added || namesCmp.added || citesCmp.added || gapsCmp.added)) return "fact_added";
  return "fact_changed";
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

// Strengthen evidence names what an old sentence lost: a sentence still in the answer word for word lost a cite (cite_lost) or gained one
// (fact_added); a gap lost its need (gap_lost); any other sentence is gone or rewritten (sentence_lost).
function evidenceLoss(lost: Sentence, after: SectionBody): EditRefusal {
  if (lost.kind === "gap") return "gap_lost";
  const same = signed(after).find((t) => t.kind === lost.kind && t.text.trim() === lost.text.trim());
  return same === undefined ? "sentence_lost" : lost.cites.some((c) => !same.cites.includes(c)) ? "cite_lost" : "fact_added";
}

/** Spec §11, ruling T11-e: whether a guided edit's checked answer `after` may be saved on top of `before`. Align passes the section's
 *  criteria and the answer's paragraphs for them (answersIn). */
export function editAllowed(action: EditAction, before: SectionBody, after: SectionBody,
                            criteria?: { criterionRefKeys: string[]; answers: CriterionAnswer[] }): EditCheck {
  const { lost, added } = match(before, after);
  if (lost.length > 0) return no(action === "strengthen_evidence" ? evidenceLoss(lost[0]!, after) : reasonOf(action, before, after));
  if (action === "improve_clarity") return added.length > 0 ? no(reasonOf(action, before, after)) : OK;
  if (action === "strengthen_evidence") {
    const used = new Set(sentencesOf(before).flatMap((s) => s.cites));
    return added.every((t) => t.kind === "fact" && t.cites.some((c) => !used.has(c))) ? OK : no("fact_added");
  }
  const answered = (key: string) => (criteria?.answers ?? []).some((a) => a.criterionRefKeys.includes(key) &&
    (after.paragraphs[a.paragraph]?.sentences.some((s) => s.kind !== "framing") ?? false));
  return (criteria?.criterionRefKeys ?? []).every(answered) ? OK : no("criterion_unanswered");
}
