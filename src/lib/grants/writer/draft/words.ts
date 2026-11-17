// Grant writer Phase 4 (P3 spec §6.4): the promise and odds words no writer text may hold, Phase 3's list copied once. Task 6 made it for
// the plan notes; Task 8's checkDraft uses the same list, and Task 26 switches to Phase 3's export when it exists. Task 8 adds the AI
// tools, vendors and models no text may name (global constraints). Pure.
export const BANNED_WORDS: readonly RegExp[] = [
  /\bguarantee/i, // guarantee, guaranteed, guarantees
  /\bwill win\b/i,
  /\blikely to win\b/i,
  /\bchances?\b/i,
  /\bodds\b/i,
  /\bprobabilit(?:y|ies)\b/i,
  /\bwinning applications?\b/i,
  /\bsuccessful proposals?\b/i,
  /\bwinners?\b/i,
  // shortcut: a list, so a tool not on it passes; add a name when one comes up
  /\b(?:claude|anthropic|openai|chatgpt|gpt|gemini|co-?pilot)\b/i,
  /\bAI[- ](?:generated|written)\b/i,
  /\b(?:written|generated) by (?:an )?AI\b/i,
];
// "%" (or "percent") next to "success" or "approval": both in the same text
const SHARE = /%|\bper ?cent\b/i;
const OUTCOME = /\b(?:success|approv)/i;

/** The first promise or odds word in the text, or null. */
export function bannedIn(text: string): string | null {
  for (const word of BANNED_WORDS) {
    const hit = word.exec(text);
    if (hit) return hit[0];
  }
  return SHARE.test(text) && OUTCOME.test(text) ? (SHARE.exec(text)?.[0] ?? null) : null;
}
