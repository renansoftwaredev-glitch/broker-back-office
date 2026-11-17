// Grant writer Phase 4 Task 8 (spec §10.1): a body's words and characters. private.grant_writer_counts (Task 9) is the SQL twin, tested on
// the counts of tests/fixtures/grants/writer/check-cases.json. Pure.
import type { SectionBody } from "./body";

// a word is a run of letters or digits; digits joined by a point or comma stay one word (3.5, 1,200)
const WORD = /[\p{L}\p{N}]+(?:[.,]\p{N}+)*/gu;

/** The exported text's counts: a paragraph's sentences joined by one space, paragraphs by one newline; characters are code points. */
export function counts(body: SectionBody): { words: number; characters: number } {
  const text = body.paragraphs.map((p) => p.sentences.map((s) => s.text).join(" ")).join("\n");
  return { words: text.match(WORD)?.length ?? 0, characters: Array.from(text).length };
}
