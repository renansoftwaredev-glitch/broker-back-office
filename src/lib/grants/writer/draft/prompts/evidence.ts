// Grant writer Phase 4 Task 11 (spec §11): the strengthen-evidence edit's prompt, the section writer's rules (write.ts) and its own. The
// current version goes in the input's draft block; editAllowed (edits.ts) refuses an answer that loses or changes a sentence of it. Pure.
import { editSystem } from "./write";

export const EVIDENCE_PROMPT_VERSION = "evidence-2"; // final merge: the section writer's rules changed (ruling T11-h)
export const EVIDENCE_SYSTEM = editSystem([
  "Keep every sentence of the current version word for word, with its kind, its cites and its gap.",
  "Add fact sentences only, each stating something a source of the data gives and citing at least one source the current version does not cite yet. Place each next to the text it supports.",
  "Add no plan, framing or gap sentence, and change no sentence of the current version.",
  "When no source the current version does not cite supports the section, return the current version as it is.",
]);
