// What an AI call costs on Trifecta's Anthropic key, in millionths of a cent per token ($1 per million tokens = 100).
// Verified 2026-10-14 at https://platform.claude.com/docs/en/about-claude/pricing (base input and output prices, USD per million tokens):
// Claude Haiku 5.5 $0.10 / $0.50 for prompts up to 100,000 tokens and $0.50 / $2.50 over that; Claude Sonnet 5.5 $2 / $10; Claude Opus 5.5
// $4 / $20; Claude Fable 5.1 $10 / $50. The steps send no cache_control and no batch, so only base prices apply. Re-check at each release.
export const AI_PRICES_MICROCENTS_PER_TOKEN: Readonly<Record<string, { input: number; output: number; long?: { over: number; input: number; output: number } }>> = {
  "claude-haiku-5-5": { input: 10, output: 50, long: { over: 100_000, input: 50, output: 250 } },
  "claude-sonnet-5-5": { input: 200, output: 1_000 },
  "claude-opus-5-5": { input: 400, output: 2_000 },
  "claude-fable-5-1": { input: 1_000, output: 5_000 },
};

// Anthropic's web search tool: $10 per 1,000 searches, plus the tokens (the pricing page, read for the audit plan refresh 2026-10-22, V16):
// one cent a search. Audit Task 11's assistant-answer sample counts usage.server_tool_use.web_search_requests at this price.
export const WEB_SEARCH_MICROCENTS = 1_000_000;

// A model missing from the table (a server-side fallback may answer with another model) is counted at the dearest row, so the monthly
// cap is never under-counted.
const DEAREST = Object.values(AI_PRICES_MICROCENTS_PER_TOKEN).reduce((a, b) => (b.output > a.output ? b : a));

export function aiCostMicrocents(model: string, tokens: { input: number; output: number }): number {
  const row = AI_PRICES_MICROCENTS_PER_TOKEN[model] ?? DEAREST;
  const price = row.long && tokens.input > row.long.over ? row.long : row;
  return tokens.input * price.input + tokens.output * price.output;
}
