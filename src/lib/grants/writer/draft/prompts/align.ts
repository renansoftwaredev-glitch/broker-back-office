// Grant writer Phase 4 Task 11 (spec §11): the align-with-criteria edit's prompt and answer, the section writer's rules (write.ts) and
// its own. The answer says which paragraph answers which of the section's criteria; it may add sentences from the sources (ruling T11-a),
// and a criterion no source answers gets a gap sentence. editAllowed (edits.ts) refuses an answer that changes or drops a fact of the
// current version or leaves a criterion unanswered. Pure.
import { z } from "zod";
import type { SectionBody } from "../body";
import type { CriterionAnswer } from "../edits";
import { editSystem, writeAnswerSchema } from "./write";

export const ALIGN_PROMPT_VERSION = "align-4"; // ruling T11-h: a new number whenever the text changes (final merge fix round 1: a hidden sentence is left out)
export const ALIGN_SYSTEM = editSystem([
  "Revise the current version so each of the section's criteria is answered: group and order its sentences in paragraphs by criterion, and add framing sentences that restate a criterion where that helps.",
  "Change no fact of the current version. Keep each of its fact and plan sentences as one sentence of the same kind, with the same sources and every word as it is except a, an, the, of, that, which, who, whom and whose: you may move it, reorder its words and add, drop or change only those nine words. Keep each gap sentence with its need, numbers, names and time words.",
  "When the current version does not answer a criterion, you may add sentences that answer it from the sources of the data, following the section writer's rules for each kind.",
  "Keep every gap sentence and the need it names. When no source answers a criterion, add a gap sentence for what is needed in that criterion's paragraph.",
  "In answers, give each paragraph that answers a criterion by its number (the first paragraph is 1), with the keys of the criteria it answers, copied exactly. List every criterion of the section, including one answered only by a gap.",
]);

// [A] 40 paragraphs, as the answer holds; 50 criteria a paragraph
export const alignAnswerSchema = writeAnswerSchema.extend({
  answers: z.array(z.strictObject({ paragraph: z.number().int(), criterionRefKeys: z.array(z.string()).max(50) })).max(40),
});
export type AlignAnswer = z.infer<typeof alignAnswerSchema>;

/** The answer's criteria by paragraph, as paragraphs of the body checked: `paragraphIds` (bodyOf) gives the ids each paragraph of the
 *  answer kept, so a paragraph the answer does not have, or one the check emptied, is no paragraph (-1). */
export function answersIn(answers: AlignAnswer["answers"], paragraphIds: number[][], kept: SectionBody): CriterionAnswer[] {
  return answers.map((a) => {
    const ids = paragraphIds[a.paragraph - 1] ?? [];
    return { paragraph: kept.paragraphs.findIndex((p) => p.sentences.some((s) => ids.includes(s.id))), criterionRefKeys: a.criterionRefKeys };
  });
}
