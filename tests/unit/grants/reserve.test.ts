// Phase 3 Task 20 (spec §6.3, §6.7): a batch's worst case, checked against the monthly limit once. Pure.
import { describe, expect, it } from "vitest";
import { GRANT_RESEARCH_MAX_TOKENS } from "@/lib/ai/step";
import { batchReserve, capAllows, worstCaseMicrocents } from "@/lib/grants/research/reserve";

const CENT = 1_000_000; // microcents
const OPUS = "claude-opus-5-5"; // $4 in, $20 out per million tokens
const section = { systemChars: 0, inputChars: 60_000, maxTokens: GRANT_RESEARCH_MAX_TOKENS.grant_extract };

describe("worstCaseMicrocents", () => {
  it("counts every character, the system prompt's included, as an input token and every max token as output", () => {
    expect(worstCaseMicrocents(section, OPUS)).toBe(40 * CENT); // 60,000 × $4/M = 24¢, 8,000 × $20/M = 16¢
    expect(worstCaseMicrocents({ systemChars: 1_000, inputChars: 0, maxTokens: 0 }, OPUS)).toBe(400_000);
    expect(worstCaseMicrocents({ systemChars: 0, inputChars: 0, maxTokens: 1 }, OPUS)).toBe(2_000);
  });
});

describe("batchReserve", () => {
  it("is exactly 240 cents for six 60,000-character sections at 8,000 max tokens", () => {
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
});
