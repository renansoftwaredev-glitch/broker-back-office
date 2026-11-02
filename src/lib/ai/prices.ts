// What an AI call costs on Trifecta's Anthropic key, in millionths of a cent per token ($1 per million tokens = 100).
// Verified 2026-10-14 at https://platform.claude.com/docs/en/about-claude/pricing (base input and output prices, USD per million tokens):
// Claude Haiku 5.5 $0.10 / $0.50 for prompts up to 100,000 tokens and $0.50 / $2.50 over that; Claude Sonnet 5.5 $2 / $10; Claude Opus 5.5
// $4 / $20; Claude Fable 5.1 $10 / $50. No step sends a batch. Re-check at each release.
// Task RXa-2 (spec rx-receptionist-spec.md §7.4): the receptionist's call caches its fixed part. Prompt caching is priced from the input
// price of the prompt's own step (fresh input, cache writes and cache reads count toward Haiku's 100,000 tokens together): a 5-minute
// write 1.25 times, a 1-hour write 2 times, a read 0.1 times (verified 2026-11-01 for Haiku 5.5: $0.125, $0.20, $0.01 per million up to
// 100,000 tokens; $0.625, $1, $0.05 over). ponytail: one multiplier row for every model; a model with a cheaper read is over-counted,
// never under. Rates in hundredths, so the sum stays in whole numbers until the one rounding up.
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

export const CACHE_RATES_HUNDREDTHS = { write: 125, write1h: 200, read: 10 } as const;

export type TokenCounts = { input: number; output: number; cacheWrite?: number; cacheWrite1h?: number; cacheRead?: number };

export function aiCostMicrocents(model: string, tokens: TokenCounts): number {
  const row = AI_PRICES_MICROCENTS_PER_TOKEN[model] ?? DEAREST;
  const { cacheWrite = 0, cacheWrite1h = 0, cacheRead = 0 } = tokens;
  const price = row.long && tokens.input + cacheWrite + cacheWrite1h + cacheRead > row.long.over ? row.long : row;
  const cached = cacheWrite * CACHE_RATES_HUNDREDTHS.write + cacheWrite1h * CACHE_RATES_HUNDREDTHS.write1h + cacheRead * CACHE_RATES_HUNDREDTHS.read;
  return tokens.input * price.input + tokens.output * price.output + Math.ceil((cached * price.input) / 100);
}
