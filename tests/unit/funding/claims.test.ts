import { expect, test } from "vitest";
import { claimProblems, outsideSourceNamesTool, TOOL_WORDS, VENDOR_WORDS } from "@/lib/funding/claims";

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

// FR12, FR15: a personal guarantee is a lender's requirement and a guarantee fee is a fee's name; any other guarantee is a promise.
test.each(["personal guarantee", "personal guaranty", "personal guarantees", "personal-guarantee", "SBA guarantee fee", "guaranty fee", "SBA guarantee fees"])
  ("%j passes", (t) => expect(claimProblems(t)).toEqual([]));
// FR15b: the fee's name passes in a plain sentence; after a subject pronoun it is the verb, a promise.
test.each([["We guarantee fees will be lower", false], ["I guarantee fee reduction", false], ["the SBA guarantee fee is 3.5%", true], ["guaranty fees are listed", true],
  ["SBA guarantee fees are lower this year", true], ["They guarantee fees drop", false]])("%j passes: %s", (t, passes) =>
  expect(claimProblems(t).length === 0).toBe(passes));
// FR16: a lender's name passes.
test.each(["Guaranty Bank", "Apply with Guaranty Business Credit"])("lender name %j passes", (t) => expect(claimProblems(t)).toEqual([]));
test.each(["guaranteed", "a guaranty of approval", "personally guaranteed", "guaranteed fee", "We guarantee fees will be lower", "I guarantee fee reduction",
  "an impersonal guarantee", "personal guaranteed approval", "Guaranty Bank guarantees approval"])("%j is refused", (t) => expect(claimProblems(t)).not.toEqual([]));

test.each(["Your pre-approval is in", "preapproval letter", "Two pre-approvals came back"])("%j is refused unless a lender's document says so", (t) => {
  expect(claimProblems(t)).not.toEqual([]);
  expect(claimProblems(t, { lenderDocument: true })).toEqual([]);
});

test.each(["We will raise your business's credit score", "We will raise your business\u2019s credit score"])("%j promises a score change", (t) =>
  expect(claimProblems(t)).not.toEqual([]));

// "A\u200BI": a zero-width space between the letters; "\uFF21\uFF29": fullwidth "AI".
test.each(["Our AI reviews your file", "Powered by Supabase", "your CRM portal", "our chatbot", "GPT", "HighLevel", "A\u200BI checks it", "\uFF21\uFF29"])
  ("tool word in %j is refused", (t) => expect(claimProblems(t)).not.toEqual([]));

// FR13: spellings and plurals.
test.each(["ChatGPT", "GPT4o", "OpenAI", "chatbots", "a chat bot", "artificial-intelligence", "A.I.", "A-I", "AIs"])("tool word in %j is refused", (t) =>
  expect(claimProblems(t)).not.toEqual([]));

// Default-ignorable characters between the letters: isolate, Arabic letter mark, tag space, Hangul filler.
test.each(["A\u2066I", "A\u061CI", "A\u{E0020}I", "A\u3164I"])("hidden %j is still AI", (t) => expect(claimProblems(t)).not.toEqual([]));

test.each(TOOL_WORDS)("%s is refused", (word) => expect(claimProblems(`We use ${word} here`)).not.toEqual([]));

test.each(["said", "maintain", "paid", "Aidan", "avid", "amid", "SBA 7(a) loan", "Use SmartCredit to download your report", "Collect a government ID for every owner",
  "a copy of my government-issued ID", "a co-pilot", "a high level of service"])
  ("no false hit on %j", (t) => expect(claimProblems(t)).toEqual([]));

test("each problem is one plain message naming the phrase", () => {
  const problems = claimProblems("Guaranteed approval from our AI");
  expect(problems).toHaveLength(2);
  expect(problems[0]).toContain('"guaranteed"');
  expect(problems[1]).toContain('"AI"');
});

// Ruling EN405 (Audit D review I-1): one check for every outside source a prospect reads. claimProblems alone passes the first four.
test.each([
  ["Zenoti med spa trends 2026 (vendor)", "https://zenoti.com/thecheckin/medspa-trends-2026"],
  ["KeepMe (vendor)", "https://www.keepme.ai/case-studies/research-the-state-us-fitness-operator-lead-conversion"],
  ["Invoca 2026", "https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026"],
  ["A fitness lead study", "https://www.example.ai/study"], // the address alone: "AI" read in capitals
  ["ChatGPT growth survey", null],
])("an outside source naming a tool or vendor is refused: %s", (name, url) => expect(outsideSourceNamesTool({ name, url })).toBe(true));

test.each([
  ["HomeAdvisor cost guide (vendor, lead marketplace)", "https://www.homeadvisor.com/cost/heating-and-cooling"], // a marketplace, not software
  ["AmSpa 2024 Medical Spa State of the Industry report (association)", "https://www.americanmedspa.org/blog/2024-medical-spa-state-of-the-industry-executive-report-recap"],
  ["2024 State of the Solo Survey, Law Week Colorado (independent)", "https://www.lawweekcolorado.com/article/2024-state-of-the-solo-survey-findings/"],
  ["Hennessey 2025 (agency)", "https://www.hennessey.com/2025-lead-form-response-time-study/"],
  ["Vendor quoted in Contracting Business, Sept 2026 (vendor-biased)", "https://www.contractingbusiness.com/contracting-business-success/article/55397404/beyond-the-tune-up-rethinking-the-hvac-maintenance-agreement"],
  ["Our missed-call test", null],
])("an outside source naming no tool passes: %s", (name, url) => expect(outsideSourceNamesTool({ name, url })).toBe(false));

test.each(VENDOR_WORDS)("%s is a vendor in any case, in a name or an address", (word) => {
  expect(outsideSourceNamesTool({ name: `${word.toUpperCase()} 2026 report`, url: null })).toBe(true);
  expect(outsideSourceNamesTool({ name: "A report", url: `https://example.com/${word.toLowerCase().replace(/ /g, "-")}-report` })).toBe(true);
});
