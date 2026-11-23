// C600 fix round 2 (ruling EN1002, item 4): the one shape set for a figure of money. The AI text check (AI_AMOUNT in step.ts, and the
// receptionist's and Auto-pilot's word checks) finds an amount wherever private.mask_amounts (supabase/migrations/20261123020000_c600_fix_2.sql)
// masks one: NFKC first, the hidden characters dropped, the joiners only where they touch a figure. Both run the one case table in
// supabase/tests/amount_shapes.test.sql (pgTAP there, tests/unit/ai/amount-shapes.test.ts here), so a shape changed in one is changed in the
// other. The stated limits are the migration's (a bare 2M, a spaced 5 K, number words with no currency word, other currencies' words).
const HIDDEN = /[­͏᠎​‎‏‪-‮⁠-⁤⁦-⁩︀-︍﻿\u{E0000}-\u{E007F}]/gu;
const JOINER = /(?<=[0-9$€£¥.,])[‌‍︎️]+|[‌‍︎️]+(?=[0-9$€£¥.,])/gu;

const NUM = String.raw`(?:[0-9]+(?:[ ,.][0-9]{3})*(?:[.,][0-9]+)?|[.,][0-9]+)`;
const SYM = "[$€£¥]";
const RANGE = String.raw`(?:\s*(?:-|–|—|to)\s*${SYM}?\s*${NUM})?`;
const CODE = "(?:usd|cad|aud|mxn|eur|gbp)";
const CUR = String.raw`(?:(?:us|u\.s\.?|american|canadian)\s*)?(?:dollars?|bucks|usd|cad|aud|mxn|eur|euros?|gbp|pesos?)`;
const MW = "(?:thousand|million|mil|billion|bn)";
const STREET = "(?:ave|avenue|st|street|blvd|boulevard|rd|road|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|highway)";
const NW =
  "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)";
// the migration's shapes in their order; \m and \M (a word's start and end) read as \b
const SHAPES = new RegExp(
  [
    String.raw`${SYM}\s*${NUM}${RANGE}(?:(?:mm|bn|[kmb])\b|\s+${MW}\b|\s+grand\b)?(?:[\s-]*${CUR}\b)?`,
    String.raw`\b${NUM}${RANGE}\s*${SYM}`,
    String.raw`\b${CODE}\s*${SYM}?\s*${NUM}${RANGE}(?:(?:mm|bn|[kmb])\b|\s+${MW}\b)?`,
    String.raw`\b${NUM}${RANGE}(?:(?:k|mm|bn)\b|\s*${MW}\b)(?:[\s-]*${CUR}\b)?`,
    String.raw`\b${NUM}${RANGE}\s*grand\b(?!\s+${STREET}\b)`,
    String.raw`\b${NUM}${RANGE}(?:[kmb]|mm|bn|\s*hundred)?[\s-]*${CUR}\b`,
    String.raw`\b[0-9]+\.[0-9]+(?:[mb]|\s*mm)\b`,
    String.raw`\b[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?\b`,
    String.raw`\b(?:a[\s-]+)?${NW}(?:[\s-]+(?:and[\s-]+)?${NW})*[\s-]+(?:${CUR}\b|grand\b(?!\s+${STREET}\b))`,
  ].join("|"),
  "iu",
);

/** Whether the text holds a figure of money in any shape private.mask_amounts masks. */
export function hasAmount(text: string): boolean {
  return SHAPES.test(text.normalize("NFKC").replace(HIDDEN, "").replace(JOINER, ""));
}
