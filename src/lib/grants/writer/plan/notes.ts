// Grant writer Phase 4 Task 6 (spec §9.2): a section's plan notes and their check. The notes may rest on any ref of the input, patterns and
// analysis (basis_only) included, because a plan may; a key that is not a ref, a criterion that is not an item, a carried point that is not
// a brief claim, a gap that does not name exactly one need, and any text with a promise or odds word or an ID number are dropped and
// counted. private.grant_plan_notes_check (migration grants_writer_plan) checks the same form and keys again. Pure.
import { findSensitive } from "@/lib/funding/sensitive";
import { GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { REMOVED_MARKER } from "@/lib/grants/extract/quote-check";
import { FACT_CATALOGUE } from "@/lib/grants/facts";
import type { Ref } from "../contract/refs";
import { bannedIn } from "../draft/words";

export type PlanGap = { factKey?: string; docKind?: string; other?: string };
export type PlanNotes = { purpose: string; answers: string[]; evidence: string[]; carry: string[]; gaps: PlanGap[]; questions: string[] };

export const PURPOSE_MAX = 600; // characters, as the SQL check
export const NOTE_TEXT_MAX = 500; // a question, or a gap's other words
export const NOTES_LIST_MAX = 50;

// what private.grant_reject_sensitive refuses: an SSN or card number (findSensitive, the twin of private.sensitive_kind) or an EIN
const holdsId = (text: string) => findSensitive(text) !== null || /\b\d{2}[- ]\d{7}\b/.test(text);
// final merge (FR-5, as Phase 3's checks): a model's text that writes back the grant strip's "[removed]" is dropped, never saved
export const sayable = (text: string, max: number) =>
  text.trim() !== "" && text.length <= max && bannedIn(text) === null && !holdsId(text) && !REMOVED_MARKER.test(text);
const DOC_KINDS: readonly string[] = GRANT_DOC_KINDS;

// one need, of a known kind; a gap sentence of a section body (draft/check.ts rule 7) names its need the same way
export function gapOk(gap: PlanGap): boolean {
  const named = [gap.factKey, gap.docKind, gap.other].filter((v) => v !== undefined);
  if (named.length !== 1) return false;
  if (gap.factKey !== undefined) return Object.hasOwn(FACT_CATALOGUE, gap.factKey);
  if (gap.docKind !== undefined) return DOC_KINDS.includes(gap.docKind);
  return sayable(gap.other!, NOTE_TEXT_MAX);
}

export function checkNotes(notes: PlanNotes, refs: Ref[]): { kept: PlanNotes; dropped: number } {
  const byKey = new Map(refs.map((r) => [r.key, r]));
  let dropped = 0;
  const keep = <T>(list: T[], ok: (item: T) => boolean): T[] => {
    const kept = list.filter(ok).slice(0, NOTES_LIST_MAX);
    dropped += list.length - kept.length;
    return kept;
  };
  const refOf = (kind?: string) => (key: string) => {
    const ref = byKey.get(key);
    return ref !== undefined && (kind === undefined || ref.kind === kind);
  };
  const purposeOk = notes.purpose === "" || sayable(notes.purpose, PURPOSE_MAX);
  if (!purposeOk) dropped++;
  return {
    kept: {
      purpose: purposeOk ? notes.purpose : "",
      answers: keep(notes.answers, refOf("item")), // criteria are profile items
      evidence: keep(notes.evidence, refOf()),
      carry: keep(notes.carry, refOf("claim")), // the brief's claims
      gaps: keep(notes.gaps, gapOk),
      questions: keep(notes.questions, (q) => sayable(q, NOTE_TEXT_MAX)),
    },
    dropped,
  };
}
