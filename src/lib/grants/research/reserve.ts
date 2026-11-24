// Phase 3 Task 20 (spec §6.3, §6.7): the most a batch of research calls can cost, checked against the monthly AI limit once, before any job
// of the batch is queued. A section found in the cache makes no call and is left out of the batch. Pure.
import { aiCostMicrocents } from "@/lib/ai/prices";

export type CallSize = { systemChars: number; inputChars: number; maxTokens: number };

// shortcut: characters stand in for input tokens, several times the real count for English text (that margin covers the wrapper tags, the
// "<" escapes and the answer schema the call adds); text mostly in a non-Latin script can take more tokens than characters, so count
// tokens with the API before such sources are added
/** One call's worst case: every character of the system prompt and the input counted as an input token, every max token as output. */
export const worstCaseMicrocents = (call: CallSize, model: string): number =>
  aiCostMicrocents(model, { input: call.systemChars + call.inputChars, output: call.maxTokens });

export const batchReserve = (calls: readonly CallSize[], model: string): number => calls.reduce((sum, call) => sum + worstCaseMicrocents(call, model), 0);

/** Whether the batch may start: what is used this month plus the batch's reserve stays within the cap (as statementReaderBlocked counts it).
 *  A null cap is none (Ruling EN970: a client of our own agency has no monthly cap). */
export const capAllows = (usedMicrocents: number, capCents: number | null, reserveMicrocents: number): boolean =>
  capCents === null || usedMicrocents + reserveMicrocents <= capCents * 1_000_000;

/** ai_step_facts' cap_cents as statement-server.ts reads it: null is no cap (EN970), a cap the read did not return is $0 (fail closed). */
export const capCentsOf = (facts: { cap_cents?: number | null } | null): number | null => (facts?.cap_cents === undefined ? 0 : facts.cap_cents);

/** Task 26 fix round 1 (I-3): the calls of one Research this funder run, by step, and the model each step runs on. */
export type RunCalls = { extract: readonly CallSize[]; support: readonly CallSize[]; infer: readonly CallSize[] };
/** The worst case of a whole run: every batch's calls not in the cache and the final analysis call, each at its own model's price. */
export const runReserve = (calls: RunCalls, models: { extract: string; support: string; infer: string }): number =>
  batchReserve(calls.extract, models.extract) + batchReserve(calls.support, models.support) + batchReserve(calls.infer, models.infer);
