// Text is folded before it is matched, so a lookalike cannot slip through: NFKC (non-breaking and fullwidth hyphens become plain ones),
// then every default-ignorable code point is deleted (soft hyphen, combining grapheme joiner, Mongolian vowel separator, zero-width and
// directional marks, bidi embeddings, overrides and isolates, the Arabic letter mark, invisible operators, variation selectors, byte order
// mark, Hangul fillers, tag characters), then every dash is read as "-". All written as escapes, so none is hidden in this source.
// Import-free (Task F1-2f, C449), so the application's browser code (intake.ts) takes it without proposals/modules.ts' registry, which
// re-exports it with normalise (fold, then lower case).
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;
const DASHES = /[֊־‐-―−⸺⸻〜゠﹘﹣－]/g;
export const fold = (text: string): string => text.normalize("NFKC").replace(INVISIBLE, "").replace(DASHES, "-");
