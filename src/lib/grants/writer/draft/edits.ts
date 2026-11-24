// Grant writer Phase 4 Task 11 (spec §11): what a guided edit may change. The write_section job puts the stored text back into the answer
// (asStored: the model read it through the grant strip), checks it with checkAnswer and then runs editAllowed on what is kept against the
// version the edit started from; a refusal saves nothing (edit_refused). Pure.
// Rulings T11-e and T11-f: every fact and plan sentence has a key: its kind, its cite set, its negation and relation words, and its
// content words: every word (case-folded, punctuation and possessive 's stripped, numbers in their typed form from the check's own
// reader, numbers.ts, with their qualifiers) except FUNCTION_WORDS. A gap sentence's key is its kind, cites, typed numbers, relation
// words, names and the need it names, so a gap may be reworded. Framing sentences have none (the sentence check still holds them to the
// framing rules).
// - Improve clarity: the answer's fact, plan and gap sentences are the current version's, key for key (a multiset: order may change).
//   Inside a fact or plan sentence only a, an, the, of, that, which, who, whom and whose may change, and words may be reordered.
// - Align with criteria (ruling T11-a): every fact, plan and gap sentence of the current version is in the answer, key for key; what is
//   added passed the sentence check; each of the section's criteria maps to a paragraph that holds a fact, plan or gap sentence.
// - Strengthen evidence (ruling T11-f, spec §11): every sentence of the current version comes back word for word (text with its spaces
//   made single, kind, cites, need); what is added is fact sentences citing a source the section did not cite.
// A refusal is given the reason the whole-body tokens show (a gap's need lost: gap_lost; an old fact or plan sentence with no new one
// left to have become: sentence_lost; a number or name lost: fact_changed; a cite lost: cite_lost; something added to a clarity edit:
// fact_added), else fact_changed (a word changed, or a token moved between sentences); strengthen evidence names the old sentence's loss.
// LIMIT: clarity cannot reword a fact or plan sentence beyond its articles, "of" and relativizers (a person edits the rest by hand); word
// order inside a sentence is free, so a sentence whose words trade places ("dental care instead of eye care" against "eye care instead of
// dental care") keeps its key. The independent reviewer and staff own that and the numbers.ts LIMITS.
import { fundingFold, grantSafe } from "@/lib/ai/funding-input";
import { REMOVED_MARKER } from "@/lib/grants/extract/quote-check";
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
const spaced = (text: string) => text.replace(/\s+/g, " ").trim();
// a sentence word for word: its text with its spaces made single, kind, cites and need
const verbatim = (s: Sentence) => JSON.stringify([spaced(s.text), s.kind, [...s.cites].sort(), gapKey(s)]);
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
const RELATIONS = /\b(?:not|no|never|none|neither|nor|without|cannot|before|after|since|until|by|from|through|during|prior\s+to|following|as\s+of)\b|n['’]t\b/giu;
// Ruling T11-g's function words, exactly: the articles, "of" and the relativizers, which cannot flip a claim. Every other word is a
// content word: a preposition (for/against, up/down, within/beyond), a pronoun (who acts), be, have and do (the tense), "so" or "than"
// can each change what a sentence says, and a false refusal saves nothing, so it is safe.
const FUNCTION_WORDS = new Set(["a", "an", "the", "of", "that", "which", "who", "whom", "whose"]);

// A sentence's key (see the head of this file). A fact or plan sentence's content words hold its names, folded, so a capital that only
// opens a sentence ("Families in ..." against "In ..., families") changes nothing.
function keyOf(s: Sentence): string {
  const { nums, rest } = readNumbers(s.text, [], false);
  const relations = (s.text.match(RELATIONS) ?? []).map((w) => fold(w).replace(/’/g, "'")).sort();
  const cites = [...s.cites].sort();
  if (s.kind === "gap") return JSON.stringify([s.kind, cites, nums.map(numberKey).sort(), relations, namesIn(rest).map(fold).sort(), gapKey(s)]);
  const words = fold(rest).replace(/\bin order to\b/g, " to ").replace(/['’]s\b/g, "").replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  return JSON.stringify([s.kind, cites, relations, [...nums.map(numberKey), ...words.filter((w) => !FUNCTION_WORDS.has(w))].sort()]);
}

// Key for key, as multisets: what of `before` the answer does not hold (lost), and what of the answer `before` does not hold (added).
// An exact match is the only match, so no pairing can let a changed sentence through.
function match(before: SectionBody, after: SectionBody): { lost: Sentence[]; added: Sentence[] } {
  const left = signed(after).map((s) => ({ s, key: keyOf(s) }));
  const lost: Sentence[] = [];
  for (const s of signed(before)) {
    const key = keyOf(s);
    const at = left.findIndex((x) => x.key === key);
    if (at < 0) lost.push(s);
    else left.splice(at, 1);
  }
  return { lost, added: left.map((x) => x.s) };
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
 * An edit's answer with the stored text put back (final merge fix round 1, ruling M-f). The model read the stored version through the grant
 * strip, which folds dashes, ellipses and fractions and hides numbers as "[removed]". A sentence the answer repeats as it was shown (its text
 * and need through the strip's fold only, its kind and cites) is the stored one. A stored sentence the strip hides is never lost: it takes
 * the place of an answer's sentence that holds the marker with its kind, cites and need, else it goes back beside the stored sentences of its
 * paragraph that the answer kept (after the nearest earlier one, else before the first later one), else at its own number in the paragraph
 * of its number, else as a paragraph of its own there. It is put back whole, so a stored number and "[removed]" are never compared.
 */
export function asStored(answer: SectionBody, before: SectionBody): SectionBody {
  const shape = (s: Sentence) => JSON.stringify([s.kind, [...s.cites].sort(), fundingFold(gapKey(s))]);
  const seen = (s: Sentence) => spaced(fundingFold(s.text));
  const stored = before.paragraphs.flatMap((p, para) => p.sentences.map((s, place) => ({
    s, para, place, shape: shape(s), seen: seen(s), hidden: [s.text, s.gap?.other ?? ""].some((text) => REMOVED_MARKER.test(grantSafe(text))), id: null as number | null,
  })));
  const paragraphs = answer.paragraphs.map((p) => ({ sentences: p.sentences.map((s) => {
    const [form, text] = [shape(s), seen(s)];
    const free = stored.filter((x) => x.id === null && x.shape === form);
    const was = free.find((x) => x.seen === text) ?? (REMOVED_MARKER.test(s.text) ? free.find((x) => x.hidden) : undefined);
    if (was === undefined) return s;
    was.id = s.id;
    return { ...was.s, id: s.id };
  }) }));
  let last = Math.max(0, ...sentencesOf(answer).map((s) => s.id));
  for (const x of stored.filter((y) => y.hidden && y.id === null)) {
    const mates = stored.filter((y) => y.para === x.para && y.id !== null);
    const near = mates.findLast((y) => y.place < x.place) ?? mates[0];
    const row = { ...x.s, id: (x.id = ++last) };
    const beside = paragraphs.find((p) => p.sentences.some((s) => s.id === near?.id))?.sentences;
    if (near && beside) beside.splice(beside.findIndex((s) => s.id === near.id) + (near.place < x.place ? 1 : 0), 0, row);
    else if (answer.paragraphs.length === before.paragraphs.length) paragraphs[x.para]!.sentences.splice(x.place, 0, row);
    else paragraphs.splice(x.para, 0, { sentences: [row] });
  }
  return { paragraphs };
}

/**
 * The sentence check of a model answer (checkDraft in model mode: a sentence that fails a rule is dropped and counted). For an edit
 * (ruling T11-d), a sentence that repeats one of `before` word for word (verbatim: text with single spaces, kind, cites and need; each
 * sentence of `before` matched once) is kept whatever it fails, and its number and name flags (`trace`) go with it to the save, so a flagged staff sentence the model
 * left alone stays flagged and still blocks approval. Only new or changed sentences can be dropped.
 */
export function checkAnswer(answer: SectionBody, before: SectionBody | null, refs: Ref[], ctx: Omit<CheckContext, "mode">): { kept: SectionBody; dropped: number; trace: Flag[] } {
  const left = before === null ? [] : sentencesOf(before).map(verbatim);
  const unchanged = new Set<number>();
  for (const s of sentencesOf(answer)) {
    const at = left.indexOf(verbatim(s));
    if (at < 0) continue;
    unchanged.add(s.id);
    left.splice(at, 1);
  }
  const { flags } = checkDraft(answer, refs, { ...ctx, mode: "staff" });
  const failed = new Set(flags.map((f) => f.sentenceId));
  // final merge (FR-5): a new or changed sentence that writes back the grant strip's "[removed]" is dropped, never saved (a gap's words
  // too: gapOk refuses them, draft/check.ts rule 7)
  const keep = (s: Sentence) => unchanged.has(s.id) || (!failed.has(s.id) && !REMOVED_MARKER.test(s.text));
  return {
    kept: { paragraphs: answer.paragraphs.map((p) => ({ sentences: p.sentences.filter(keep) })).filter((p) => p.sentences.length > 0) },
    dropped: sentencesOf(answer).filter((s) => !keep(s)).length,
    trace: flags.filter((f) => unchanged.has(f.sentenceId) && (f.rule === "number_untraced" || f.rule === "name_untraced")),
  };
}

// Strengthen evidence (ruling T11-f): every old sentence word for word, each matched once; what is left of the answer is added, and may
// only be fact sentences citing a source the section did not cite. An old sentence missing is a gap's need lost (gap_lost), one whose
// text and kind are still there with a cite lost (cite_lost) or gained (fact_added), or gone or rewritten (sentence_lost).
function evidenceKept(before: SectionBody, after: SectionBody): EditCheck {
  const left = sentencesOf(after);
  for (const s of sentencesOf(before)) {
    const at = left.findIndex((t) => verbatim(t) === verbatim(s));
    if (at >= 0) {
      left.splice(at, 1);
      continue;
    }
    if (s.kind === "gap") return no("gap_lost");
    const same = left.find((t) => t.kind === s.kind && spaced(t.text) === spaced(s.text));
    return no(same === undefined ? "sentence_lost" : s.cites.some((c) => !same.cites.includes(c)) ? "cite_lost" : "fact_added");
  }
  const used = new Set(sentencesOf(before).flatMap((s) => s.cites));
  return left.every((t) => t.kind === "fact" && t.cites.some((c) => !used.has(c))) ? OK : no("fact_added");
}

/** Spec §11, rulings T11-e and T11-f: whether a guided edit's checked answer `after` may be saved on top of `before`. Align passes the
 *  section's criteria and the answer's paragraphs for them (answersIn). */
export function editAllowed(action: EditAction, before: SectionBody, after: SectionBody,
                            criteria?: { criterionRefKeys: string[]; answers: CriterionAnswer[] }): EditCheck {
  if (action === "strengthen_evidence") return evidenceKept(before, after);
  const { lost, added } = match(before, after);
  if (lost.length > 0) {
    const reason = reasonOf(action, before, after);
    // an old fact or plan sentence with no new one left to have become is lost, not changed
    const unpaired = reason !== "gap_lost" && lost.some((s) => s.kind !== "gap") && !added.some((s) => s.kind !== "gap");
    return no(unpaired ? "sentence_lost" : reason);
  }
  if (action === "improve_clarity") return added.length > 0 ? no(reasonOf(action, before, after)) : OK;
  const answered = (key: string) => (criteria?.answers ?? []).some((a) => a.criterionRefKeys.includes(key) &&
    (after.paragraphs[a.paragraph]?.sentences.some((s) => s.kind !== "framing") ?? false));
  return (criteria?.criterionRefKeys ?? []).every(answered) ? OK : no("criterion_unanswered");
}
