// Grant writer Phase 4 Task 11 (spec §11): the improve-clarity edit's prompt, the section writer's rules (write.ts) and its own. The
// current version goes in the input's draft block; editAllowed (edits.ts) refuses, whole, an answer that changes or adds a fact. Pure.
import { editSystem } from "./write";

export const CLARITY_PROMPT_VERSION = "clarity-1";
export const CLARITY_SYSTEM = editSystem([
  "Rewrite the current version for plain, direct reading: shorter sentences, plain words, the active voice.",
  "Change no fact. Keep every number, date, amount and name exactly as the current version states it, and keep every word that qualifies a number next to it (about, approximately, up to, at least, nearly, over, under, more than, less than).",
  "Keep every negation (not, no, never, none, without, cannot, n't) and every word that ties a fact to a time or a source (before, after, since, until, by, from, through, during, prior to, following, as of) in the sentence it is in.",
  "Rewrite each fact, plan and gap sentence in place, with the same kind and the same cites: do not merge, split or drop such sentences, do not move a number or a name to another sentence, and add no source.",
  "Keep every gap sentence and the need it names, and add no gap.",
  "Add no fact, number, date, amount or name. When a sentence cannot be made clearer without changing a fact, keep it as it is.",
]);
