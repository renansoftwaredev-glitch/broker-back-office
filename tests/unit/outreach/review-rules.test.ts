// Task R6b-4 (Screen decisions 2, 4, 6; spec "The structured editor"; carries C215, C222, C228): the review screens' rules, pure. Which
// queue holds a draft; a draft's check state in words; the Fact check's reasons by line; when a save may reuse the last Fact check; a run's
// email mode under the account's ceiling; when Start win-back may start.
import { describe, expect, test } from "vitest";
import {
  cappedMode, checkState, inToReview, modeCeilingWords, PENDING_WORDS, reasonLines, reusableFact, STATE_WORDS, winbackStart,
} from "@/lib/outreach/review-rules";

const check = (over: Partial<Parameters<typeof inToReview>[0]> = {}) => ({ step: 1, passed: true, editedBy: null, ...over });

describe("which queue holds a draft (Screen decision 2)", () => {
  test("a first email that passed and nobody edited is approved with its lead in Leads", () => {
    expect(inToReview(check())).toBe(false);
  });
  test("a first email a check flagged, or a person edited, is in To review", () => {
    expect(inToReview(check({ passed: false }))).toBe(true);
    expect(inToReview(check({ editedBy: "u1" }))).toBe(true);
  });
  test("every follow-up is in To review, passed or not", () => {
    expect(inToReview(check({ step: null }))).toBe(true);
    expect(inToReview(check({ step: 2 }))).toBe(true);
    expect(inToReview(check({ step: 3, passed: false }))).toBe(true);
  });
});

describe("a draft's check state", () => {
  test("in words, each one its own", () => {
    expect(checkState({ rules: "refused", fact: null, passed: false })).toBe("rules");
    expect(checkState({ rules: "passed", fact: "unsupported", passed: false })).toBe("unsupported");
    expect(checkState({ rules: "passed", fact: null, passed: false })).toBe("pending");
    expect(checkState({ rules: "passed", fact: "unavailable", passed: false })).toBe("pending");
    expect(checkState({ rules: "passed", fact: "supported", passed: true })).toBe("passed");
    expect(new Set(Object.values(STATE_WORDS)).size).toBe(4);
    expect(PENDING_WORDS).toBe("Can't approve yet: second check pending.");
  });
  test("passed only when the database says so", () => {
    expect(checkState({ rules: "passed", fact: "supported", passed: false })).toBe("pending");
  });
});

test("the Fact check's reasons, by line", () => {
  const lines = reasonLines(["Subject: It names a day.", "Sentence 2: Nothing says that.", "Sentence 2: Also the time.", "The email as a whole: It implies lost jobs.", "Odd"]);
  expect(lines.subject).toEqual(["It names a day."]);
  expect(lines.sentences.get(1)).toEqual(["Nothing says that.", "Also the time."]);
  expect(lines.sentences.has(0)).toBe(false);
  expect(lines.email).toEqual(["The email as a whole: It implies lost jobs.", "Odd"]);
});

describe("a save reuses the last Fact check only for the same words and the same bound facts (C215)", () => {
  const before = { sha: "a".repeat(64), bindings: [null, ["finding:1"], null], fact: "supported" as const, reasons: [] };
  test("unchanged: reused, no new call", () => {
    expect(reusableFact(before, "a".repeat(64), [null, ["finding:1"], null])).toEqual({ result: "supported", reasons: [] });
    expect(reusableFact({ ...before, fact: "unsupported", reasons: ["Sentence 2: no."] }, before.sha, before.bindings)).toEqual({ result: "unsupported", reasons: ["Sentence 2: no."] });
  });
  test("other words, or other bound facts: checked again", () => {
    expect(reusableFact(before, "b".repeat(64), before.bindings)).toBeNull();
    expect(reusableFact(before, before.sha, [null, ["finding:2"], null])).toBeNull();
    expect(reusableFact(before, before.sha, [null, ["finding:1", "fact:3"], null])).toBeNull();
  });
  test("a check that could not run, or never ran, is run again (Check again)", () => {
    expect(reusableFact({ ...before, fact: "unavailable" }, before.sha, before.bindings)).toBeNull();
    expect(reusableFact({ ...before, fact: null }, before.sha, before.bindings)).toBeNull();
  });
});

describe("a run's email mode under the account's (Screen decision 6, C228)", () => {
  test("never above the account's", () => {
    expect(cappedMode("by_hand", "automatic")).toBe("by_hand");
    expect(cappedMode("off", "by_hand")).toBe("off");
    expect(cappedMode("automatic", "automatic")).toBe("automatic");
    expect(cappedMode("automatic", "off")).toBe("off");
  });
  test("the ceiling in words", () => {
    expect(modeCeilingWords("by_hand")).toBe("This account's prospecting email is set to by hand in Settings, Sending, so a run can be by hand or off.");
    expect(modeCeilingWords("off")).toBe("This account's prospecting email is off in Settings, Sending, so every run's email is off.");
    expect(modeCeilingWords("automatic")).toBeNull();
  });
});

describe("Start win-back (C222)", () => {
  test("at most 10,000 emailable, at least 1", () => {
    expect(winbackStart(10_000)).toEqual({ ok: true, why: null });
    expect(winbackStart(10_001)).toEqual({ ok: false, why: "10,001 can be emailed: a win-back starts for 10,000 or fewer. Pick a narrower audience." });
    expect(winbackStart(0)).toEqual({ ok: false, why: "Nobody in this audience can be emailed, so there is nothing to start." });
  });
});
