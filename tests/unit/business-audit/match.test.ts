import { expect, test } from "vitest";
import { answerFindings, type AnswerFacts, ANSWER_EXCERPT_MAX, faqFinding } from "@/lib/business-audit/answer-rules";
import { parsePage } from "@/lib/business-audit/parse";
import { namedIn } from "@/lib/business-audit/match";
import { claimProblems } from "@/lib/funding/claims";

// Audit Task 11 (spec §5.3): whether an answer names the business, and the prospect-safe findings of the sample.
const lumen = { name: "Lumen Aesthetics", domain: "lumen.example", city: "Austin" };

test.each([
  ["Lumen Aesthetics is a top pick", true],
  ["lumen", false],
  ["Try LUMEN AESTHETICS in Austin", true],
  ["Lumen-Aesthetics offers consults", true],
  ["Illumen Aesthetics Studio", false],
  ["Lumen Aestheticsx", false],
])("namedIn(%j) is %s", (answer, named) => expect(namedIn(answer, [], lumen)).toBe(named));

test("a one-word name needs the city in the same answer; a company suffix is not part of the name", () => {
  const one = { name: "Glow", domain: "glow.example", city: "Austin" };
  expect(namedIn("Glow is popular", [], one)).toBe(false);
  expect(namedIn("In Austin, Glow is popular", [], one)).toBe(true);
  expect(namedIn("Lumen Aesthetics is a top pick", [], { ...lumen, name: "Lumen Aesthetics, LLC" })).toBe(true);
});

test("a cited page on the business's domain counts as named", () => {
  expect(namedIn("Several spas offer this.", ["https://www.lumen.example/botox"], lumen)).toBe(true);
  expect(namedIn("Several spas offer this.", ["https://notlumen.example/", "https://lumen.example.evil.example/"], lumen)).toBe(false);
});

const facts = (named: boolean[]): AnswerFacts => ({
  run_at: "2026-10-24T15:00:00Z", model: "claude-haiku-5-5", searches: 4, cost_microcents: 4_100_000,
  items: named.map((n, i) => ({ question: `Which med spas in Austin offer service ${i}?`, named: n, cited: ["https://other.example/"], excerpt: "Claude says Glow Med Spa is best." })),
});

test("the prospect sees no answer text and no assistant name", () => {
  const out = answerFindings(facts([false, false, false]), { category: "med spa", city: "Austin", zone: "America/Chicago" });
  expect(out.map((f) => f.key)).toEqual(["not_named_in_answers"]);
  expect(out[0]!.sentence).toBe("When we asked 3 questions people ask about med spa in Austin on Oct 24, 2026, your business was not named in the answers.");
  expect(claimProblems(out[0]!.sentence)).toEqual([]);
  expect(out[0]!.sentence).not.toMatch(/Glow|Claude|assistant/i);
  // its evidence is internal: the questions, their excerpts and cited pages, kept as quote rows
  expect(out[0]!.evidence).toHaveLength(3);
  for (const e of out[0]!.evidence) expect(e).toMatchObject({ kind: "quote", captured_at: "2026-10-24T15:00:00Z" });
});

test("named in at least one answer is no gap; an excerpt is at most 200 characters", () => {
  expect(answerFindings(facts([false, true, false]), { category: "med spa", city: "Austin", zone: "UTC" }).filter((f) => f.kind === "lack")).toEqual([]);
  expect(ANSWER_EXCERPT_MAX).toBe(200);
});

// Task AU-1 (spec §8.1): named in at least one answer is the item's Found, its proof the answers that named it (internal quotes); no sample
// (no item) is no answer at all.
test("named in an answer is a Found, with the naming answers as its proof", () => {
  const out = answerFindings(facts([false, true, true]), { category: "med spa", city: "Austin", zone: "America/Chicago" });
  expect(out.map((f) => [f.key, f.kind, f.severity])).toEqual([["not_named_in_answers", "ok", 2]]); // the lack's severity (fix round 1, I2)
  expect(out[0]!.sentence).toBe("When we asked 3 questions people ask about med spa in Austin on Oct 24, 2026, your business was named in at least one answer.");
  expect(claimProblems(out[0]!.sentence)).toEqual([]);
  expect(out[0]!.evidence.map((e) => (e.kind === "quote" ? e.question : ""))).toEqual(["Which med spas in Austin offer service 1?", "Which med spas in Austin offer service 2?"]);
  expect(answerFindings({ ...facts([]), items: [] }, { category: "med spa", city: "Austin", zone: "UTC" })).toEqual([]);
});

test("a home page with frequently asked questions is the FAQ item's Found, its proof the home page", () => {
  const home = parsePage("https://lumen.example/", "<html><body><h1>Lumen</h1><a href=\"/faq\">FAQ</a></body></html>");
  const out = faqFinding(home, "2026-10-24T15:00:00Z", "America/Chicago");
  expect(out).toEqual([{ check_key: "answers", key: "no_faq", kind: "ok", severity: 2, values: [], evidence: [{ kind: "page", url: "https://lumen.example/", captured_at: "2026-10-24T15:00:00Z" }],
    sentence: "Your home page shows frequently asked questions or links to them (read Oct 24, 2026)." }]);
  expect(claimProblems(out[0]!.sentence)).toEqual([]);
  expect(faqFinding(parsePage("https://lumen.example/", "<html><body><h1>Lumen</h1></body></html>"), "2026-10-24T15:00:00Z")[0]!.kind).toBe("lack");
});
