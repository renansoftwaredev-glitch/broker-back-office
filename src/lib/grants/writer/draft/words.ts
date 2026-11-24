// Grant writer Phase 4 (P3 spec §6.4): the words no writer text may hold. Sync S2 (rulings S2-a, S2-f, S2-g): one list. The promise, odds,
// rate and award words are Phase 3's bannedWords (src/lib/grants/research/claims.ts), with no copy here; Phase 4 adds only what that list
// does not hold. private.grant_writer_banned (20261124100530) is the SQL twin. Pure.
import { bannedWords } from "@/lib/grants/research/claims";

// Phase 4: the AI tools, vendors and models no text may name (global constraints), and (S2-f, S2-g) until Phase 3 adopts them: plural
// probabilities, and a share ("%", "percent", "per cent") within 40 characters of "success" or any "approv" word. Sync S3b: a single
// winner left this list, as Phase 3's award wording (final review M-2) now refuses it
export const BANNED_WORDS: readonly RegExp[] = [
  // shortcut: a list, so a tool not on it passes; add a name when one comes up
  /\b(?:claude|anthropic|openai|chatgpt|gpt|gemini|co-?pilot)\b/i,
  /\bAI[- ](?:generated|written)\b/i,
  /\b(?:written|generated) by (?:an )?AI\b/i,
  /\bprobabilit(?:y|ies)\b/i,
  /(?:%|\bper ?cent\b).{0,40}\b(?:success|approv)\w*|\b(?:success|approv)\w*.{0,40}(?:%|\bper ?cent\b)/i,
];

const WORD = /[A-Za-z0-9_]/; // a character \b reads as part of a word
/** The shortest stretch of the text bannedWords refuses (the one ending first). A cut never splits a word, so it adds no word edge the
 * text lacks, and the stretch is refused only for words the text holds. */
function refusedStretch(text: string): string {
  const cuts = [...Array(text.length + 1).keys()].filter((i) => !(WORD.test(text[i - 1] ?? "") && WORD.test(text[i] ?? "")));
  const end = cuts.find((e) => bannedWords(text.slice(0, e)) !== null)!;
  const start = cuts.findLast((s) => s < end && bannedWords(text.slice(s, end)) !== null)!;
  return text.slice(start, end);
}

/** The first banned words in the text: Phase 3's promise, odds, rate or award words, else an AI tool, vendor or model; null for none. */
export function bannedIn(text: string): string | null {
  if (bannedWords(text) !== null) return refusedStretch(text);
  for (const word of BANNED_WORDS) {
    const hit = word.exec(text);
    if (hit) return hit[0];
  }
  return null;
}
