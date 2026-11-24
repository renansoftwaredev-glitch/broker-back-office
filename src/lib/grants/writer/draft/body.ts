// Grant writer Phase 4 Task 8 (spec §10.1): a section body, sentence by sentence, so every sentence keeps its sources through edits. The
// schema is the form only; what a sentence may say and cite is checkDraft's (draft/check.ts), so one bad model sentence is dropped rather
// than the whole answer refused. Pure.
import { z } from "zod";
import { NOTE_TEXT_MAX } from "../plan/notes";

export const SENTENCE_MAX_CHARS = 1_200;
export const PARAGRAPHS_MAX = 200; // [A]
export const PARAGRAPH_SENTENCES_MAX = 100; // [A]
export const BODY_SENTENCES_MAX = 1_000; // [A] about 25,000 words; keeps the history compare's table small
const CITES_MAX = 30; // [A]

const noNul = (s: string) => !s.includes("\u0000"); // jsonb cannot store it
// a ref key of the input (<kind>:<id>, contract §5) or a line of the proposal's budget (budget:<id>)
const Cite = z.string().regex(/^[a-z]+:-?\d{1,19}$/);

export const SentenceSchema = z.strictObject({
  id: z.int().min(1), // unique within the version
  text: z.string().max(SENTENCE_MAX_CHARS).regex(/\S/).refine(noNul),
  kind: z.enum(["fact", "plan", "framing", "gap"]),
  cites: z.array(Cite).max(CITES_MAX).refine((c) => new Set(c).size === c.length, "A sentence cites a source once"),
  // kind "gap" only, naming exactly one need (rule 7 of the check)
  gap: z.strictObject({
    factKey: z.string().regex(/^[a-z_]{1,100}$/).optional(),
    docKind: z.string().regex(/^[a-z_]{1,100}$/).optional(),
    other: z.string().min(1).max(NOTE_TEXT_MAX).refine(noNul).optional(),
  }).optional(),
});
export type Sentence = z.infer<typeof SentenceSchema>;

export const SectionBodySchema = z.strictObject({
  paragraphs: z.array(z.strictObject({ sentences: z.array(SentenceSchema).min(1).max(PARAGRAPH_SENTENCES_MAX) })).max(PARAGRAPHS_MAX),
}).refine((b) => b.paragraphs.reduce((n, p) => n + p.sentences.length, 0) <= BODY_SENTENCES_MAX, "Too many sentences")
  .refine((b) => {
    const ids = b.paragraphs.flatMap((p) => p.sentences.map((s) => s.id));
    return new Set(ids).size === ids.length;
  }, "Sentence ids are unique");
export type SectionBody = z.infer<typeof SectionBodySchema>;
