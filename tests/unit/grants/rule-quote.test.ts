import { expect, test } from "vitest";
import { pastedQuote, quoteSection } from "@/lib/grants/research/rule-quote";
import { fold, normalizeText } from "@/lib/grants/research/split";

// Phase 3 Task 16 (task-16-carries.md item 2): the AI rule actions run a pasted quote through normalizeText, as the document's stored text
// was, so curly quotes, NBSP and line breaks copied from a PDF still match.
const STORED = normalizeText(["Use of AI. Each applicant’s narrative must disclose any use of AI tools, and “AI-written” sections are not accepted."]).text;

test("a quote pasted with curly quotes, an NBSP and line breaks matches the stored text once normalized", () => {
  const pasted = "Each applicant’s narrative\r\nmust disclose any use of AI tools, and “AI-written”\nsections are not accepted.";
  expect(fold(STORED).includes(fold(pasted))).toBe(false); // as pasted, the curly marks do not match
  expect(pastedQuote(pasted)).toBe("Each applicant's narrative must disclose any use of AI tools, and \"AI-written\" sections are not accepted.");
  expect(fold(STORED).includes(fold(pastedQuote(pasted)))).toBe(true);
  expect(pastedQuote("co­operative  agreement")).toBe("cooperative agreement"); // a soft hyphen goes
});

test("quoteSection picks the first section holding the quote word for word, never one that holds it inside a word", () => {
  const sections = [
    { id: 1, text: "Unacceptable uses of AI tools include drafting any section of the application." },
    { id: 2, text: STORED },
    { id: 3, text: "Acceptable uses of AI tools include drafting any section of the application. (Notice 2)" },
  ];
  expect(quoteSection(sections, "Each applicant’s narrative must disclose any use of AI tools")).toBe(2);
  expect(quoteSection(sections, "acceptable uses of AI tools include drafting any section")).toBe(3); // not section 1's "Unacceptable"
  expect(quoteSection(sections, "uses of AI tools include drafting every section")).toBeNull();
  expect(quoteSection(sections, "(Notice 2)")).toBe(3); // the quote's own marks are matched as written
  expect(quoteSection(sections, "   ")).toBeNull();
});
