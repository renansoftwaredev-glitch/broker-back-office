// Task R6b-4 (Screen decisions 2, 4, 6; spec "The structured editor"; carries C215, C222, C228): the review screens' rules, pure. Which
// queue holds a draft; a draft's check state in words; the Fact check's reasons by line; when a save may reuse the last Fact check; a run's
// email mode under the account's ceiling; when Start win-back may start.
import { describe, expect, test } from "vitest";
import {
  cappedMode, checkState, duplicateDraft, inToReview, modeCeilingWords, PENDING_WORDS, reasonLines, reusableFact, runningWords, STATE_WORDS, winbackStart,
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

// Fix round 1 (EN467, B7): the key is a hash of exactly what the Fact check reads (the sheet as passed and the rendered draft)
describe("a save reuses the last Fact check only when the Fact check would read exactly the same (C215, B7)", () => {
  const before = { inputSha: "a".repeat(64), fact: "supported" as const, reasons: [] };
  test("the same input: reused, no new call", () => {
    expect(reusableFact(before, "a".repeat(64))).toEqual({ result: "supported", reasons: [] });
    expect(reusableFact({ ...before, fact: "unsupported", reasons: ["Sentence 2: no."] }, before.inputSha)).toEqual({ result: "unsupported", reasons: ["Sentence 2: no."] });
  });
  test("any other input (other words, other bound facts, another fact on the sheet): checked again", () => {
    expect(reusableFact(before, "b".repeat(64))).toBeNull();
  });
  test("a check that could not run, never ran, or has no input hash is run again (Check again)", () => {
    expect(reusableFact({ ...before, fact: "unavailable" }, before.inputSha)).toBeNull();
    expect(reusableFact({ ...before, fact: null }, before.inputSha)).toBeNull();
    expect(reusableFact({ ...before, inputSha: null }, before.inputSha)).toBeNull();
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
    // fix round 1 (EN467, B13): the screen offers other audiences, not a way to narrow one
    expect(winbackStart(10_001)).toEqual({ ok: false, why: "10,001 can be emailed. A win-back starts for 10,000 or fewer: pick another audience." });
    expect(winbackStart(0)).toEqual({ ok: false, why: "Nobody in this audience can be emailed, so there is nothing to start." });
  });
  // merge gate (EN469, N1): the day a running start began is the client's (EN70), worded on the server so both renders agree
  test("a running start's day is the client's", () => {
    expect(runningWords("2026-10-28T03:30:00Z", 1, "America/New_York")).toBe("Already running: started Oct 27, 2026 for 1 customer. Another can start when it finishes.");
    expect(runningWords("2026-10-28T03:30:00Z", 2_500, "UTC")).toBe("Already running: started Oct 28, 2026 for 2,500 customers. Another can start when it finishes.");
  });
});

// Fix round 1 (EN467, B6, Q2): Duplicate run copies a run's settings into a new draft
describe("Duplicate run", () => {
  const run = {
    id: 9, name: "Tampa HVAC", trades: ["hvac"], coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 1 }, sources: ["overture"],
    weekly_target: 40, min_strength: 4, email_mode: "automatic", daily_cap: 20, workflow_id: 3, calendar_id: 5, ends_on: "2026-12-31",
    reviewers: ["u1"], status: "running",
  };
  test("a new draft (no id) with the run's settings and reviewers, its name marked as a copy", () => {
    expect(duplicateDraft(run, "automatic", "2026-10-28")).toEqual({
      id: null, name: "Tampa HVAC (copy)", trades: ["hvac"], areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], sources: ["overture"], weeklyTarget: 40,
      minStrength: 4, emailMode: "automatic", dailyCap: 20, workflowId: 3, calendarId: 5, endsOn: "2026-12-31", reviewers: ["u1"],
    });
  });
  test("its mode never above the account's; an end day already past is not copied; a long name stays within 100", () => {
    expect(duplicateDraft(run, "by_hand", "2026-10-28").emailMode).toBe("by_hand");
    expect(duplicateDraft({ ...run, ends_on: "2026-10-28" }, "automatic", "2026-10-28").endsOn).toBeNull();
    expect(duplicateDraft({ ...run, name: "x".repeat(100) }, "automatic", "2026-10-28").name).toHaveLength(100);
  });
});
