import { expect, test } from "vitest";
import { claimProblems, TOOL_WORDS } from "@/lib/funding/claims";

test.each([["Approval guaranteed in 24 hours"], ["You are pre-approved"], ["No upfront fees"], ["It is too late to cancel"], ["An SBA-approved partner"],
  ["a government program"], ["We remove accurate negative items"]])("%s is refused", (t) => expect(claimProblems(t)).not.toEqual([]));

test("context allows what the facts support", () => {
  expect(claimProblems("You are pre-approved", { lenderDocument: true })).toEqual([]);
  expect(claimProblems("No upfront fees", { noUpfrontPolicy: true })).toEqual([]);
  expect(claimProblems("Your new line of credit")).toEqual([]);
  expect(claimProblems("Your new line of credit", { cardProduct: true })).not.toEqual([]);
  expect(claimProblems("We will raise your score")).not.toEqual([]);
});

test("a score promise is refused in every context", () =>
  expect(claimProblems("This will boost your credit score", { cardProduct: true, lenderDocument: true, noUpfrontPolicy: true })).not.toEqual([]));

// "A​I": a zero-width space between the letters; "ＡＩ": fullwidth "AI".
test.each(["Our AI reviews your file", "Powered by Supabase", "your CRM portal", "our chatbot", "GPT", "HighLevel", "A​I checks it", "ＡＩ"])
  ("tool word in %j is refused", (t) => expect(claimProblems(t)).not.toEqual([]));

test.each(TOOL_WORDS)("%s is refused", (word) => expect(claimProblems(`We use ${word} here`)).not.toEqual([]));

test.each(["said", "maintain", "paid", "Aidan", "SBA 7(a) loan", "Use SmartCredit to download your report", "Collect a government ID for every owner", "a copy of my government-issued ID"])
  ("no false hit on %j", (t) => expect(claimProblems(t)).toEqual([]));

test("each problem is one plain message naming the phrase", () => {
  const problems = claimProblems("Guaranteed approval from our AI");
  expect(problems).toHaveLength(2);
  expect(problems[0]).toContain('"guaranteed"');
  expect(problems[1]).toContain('"AI"');
});
