// Phase 3 Task 20 (spec §6.3, §6.7): a batch's worst case, checked against the monthly limit once. Pure.
import { describe, expect, it } from "vitest";
import { GRANT_RESEARCH_MAX_TOKENS, GRANT_RESEARCH_TIMEOUT_MS } from "@/lib/ai/step";
import { spendWords } from "@/components/grants/ai-limit-notice";
import { unreadDocumentCalls } from "@/lib/grants/jobs/extract-section";
import { analysisCall } from "@/lib/grants/jobs/infer-profile";
import { inferInput } from "@/lib/grants/research/prompts/infer";
import { batchReserve, capAllows, capCentsOf, runReserve, worstCaseMicrocents } from "@/lib/grants/research/reserve";
import { OFFICIAL_LIMITS } from "@/lib/grants/extract/text";
import { SECTION_MAX_CHARS, split, WINDOW_CHARS } from "@/lib/grants/research/split";

const CENT = 1_000_000; // microcents
const OPUS = "claude-opus-5-5"; // $4 in, $20 out per million tokens
// FR-4 (L1, LIVE CHECK 15): a whole section is at most 20,000 characters, read at 16,000 max tokens and 240 s (fix round 1, I-1)
const section = { systemChars: 0, inputChars: SECTION_MAX_CHARS, maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_extract };

describe("worstCaseMicrocents", () => {
  it("counts every character, the system prompt's included, as an input token and every max token as output", () => {
    expect([SECTION_MAX_CHARS, GRANT_RESEARCH_MAX_TOKENS.grant_extract, GRANT_RESEARCH_TIMEOUT_MS.grant_extract]).toEqual([20_000, 16_000, 240_000]);
    expect(worstCaseMicrocents(section, OPUS)).toBe(40 * CENT); // 20,000 × $4/M = 8¢, 16,000 × $20/M = 32¢
    expect(worstCaseMicrocents({ systemChars: 1_000, inputChars: 0, maxTokens: 0 }, OPUS)).toBe(400_000);
    expect(worstCaseMicrocents({ systemChars: 0, inputChars: 0, maxTokens: 1 }, OPUS)).toBe(2_000);
  });
});

describe("batchReserve", () => {
  it("is exactly 240 cents for six 20,000-character sections at 16,000 max tokens", () => {
    expect(batchReserve(Array.from({ length: 6 }, () => section), OPUS)).toBe(240 * CENT);
  });
  it("reserves 0 for a batch that is fully cached (no calls)", () => {
    expect(batchReserve([], OPUS)).toBe(0);
  });
  it("adds each call's system prompt", () => {
    expect(batchReserve([section, { ...section, systemChars: 5_000 }], OPUS)).toBe(80 * CENT + 5_000 * 400);
  });
});

describe("capAllows", () => {
  it("allows a batch whose used plus reserve reaches the cap exactly", () => {
    expect(capAllows(10 * CENT, 250, 240 * CENT)).toBe(true);
  });
  it("refuses a batch whose used plus reserve passes the cap", () => {
    expect(capAllows(10 * CENT + 1, 250, 240 * CENT)).toBe(false);
    expect(capAllows(0, 239, 240 * CENT)).toBe(false);
  });
  it("allows a fully cached batch under the cap", () => {
    expect(capAllows(100 * CENT, 250, batchReserve([], OPUS))).toBe(true);
  });
  // the merge with origin/main's Ruling EN970: our own agency's clients have no monthly cap (ai_step_facts' cap_cents null)
  it("has no cap for a null cap, and reads a cap the facts did not return as $0", () => {
    expect(capAllows(1_000_000 * CENT, null, 1_000_000 * CENT)).toBe(true);
    expect(capCentsOf({ cap_cents: null })).toBeNull();
    expect(capCentsOf({ cap_cents: 250 })).toBe(250);
    expect(capCentsOf({})).toBe(0);
    expect(capCentsOf(null)).toBe(0);
    expect(capAllows(0, capCentsOf(null), 1)).toBe(false);
  });
});

// Task 26 fix round 1 (I-3, ruling T26-b): one yes to Research this funder runs every later batch on its own and then the final analysis, so
// the figure an owner reads is the whole run's worst case: every call not in the cache, of every batch, and the analysis call.
describe("runReserve", () => {
  const models = { extract: OPUS, support: OPUS, infer: OPUS };
  const none = { extract: [], support: [], infer: [] };
  it("adds every batch's calls and the analysis call, each at its own worst case", () => {
    const calls = { extract: [section, section], support: [section], infer: [{ systemChars: 0, inputChars: 0, maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_infer }] };
    expect(runReserve(calls, models)).toBe(3 * 40 * CENT + 24 * CENT); // three 20,000-character calls at 16,000 max tokens, and 12,000 output tokens
  });
  it("is zero, and the words say it uses none, only when every call of the run is cached, the analysis included", () => {
    expect(runReserve(none, models)).toBe(0);
    expect(spendWords("owner", 0)).toBe("Nothing new to read in the documents as we last stored them. If the funder has changed a document, reading it uses part of this month's allowance.");
    const analysisOnly = runReserve({ ...none, infer: [analysisCall(8)] }, models);
    expect(analysisOnly).toBeGreaterThan(0);
    expect(spendWords("owner", Math.ceil(analysisOnly / CENT))).toMatch(/^Up to \$\d+\.\d\d to read the documents as we last stored them\. /);
  });
  it("counts a document not read yet as a whole document at the official limit read in windows, each with its support check", () => {
    const unread = unreadDocumentCalls();
    expect(unread.extract).toHaveLength(81); // 1,500,000 characters in windows of 20,000 that overlap by 1,500
    expect(unread.support).toHaveLength(81);
    expect(unread.extract.every((c) => c.inputChars >= WINDOW_CHARS && c.maxTokens === GRANT_RESEARCH_MAX_TOKENS.grant_extract)).toBe(true);
    expect(unread.extract).toHaveLength(split("x".repeat(OFFICIAL_LIMITS.maxChars), [0]).length); // fix round 1 (M-6): the count is split's own
  });
  it("sizes the analysis call by the statements every section can give, so more sections never cost less", () => {
    expect(analysisCall(8).maxTokens).toBe(GRANT_RESEARCH_MAX_TOKENS.grant_infer);
    // fix round 2 (N-2): room for 15 pattern lines (7 recipient classes, the amount range, 5 states, fiscal years, repeat recipients)
    expect(analysisCall(0).inputChars).toBe(inferInput([], []).length + 15 * 640);
    expect(analysisCall(1).inputChars - analysisCall(0).inputChars).toBe(60 * 640); // 60 statements of 640 characters a section
    expect(analysisCall(9).inputChars).toBeGreaterThan(analysisCall(8).inputChars);
    // fix round 1 (M-4): no call takes more than the model's 1,000,000-token context, so the counted input stops there, less the answer's room
    const most = analysisCall(81);
    expect(most.systemChars + most.inputChars + most.maxTokens).toBe(1_000_000);
    expect(analysisCall(500)).toEqual(most);
  });
});
