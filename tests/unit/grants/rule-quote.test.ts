import { expect, test } from "vitest";
import { citableAs, pastedQuote, quoteSection } from "@/lib/grants/research/rule-quote";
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

// Fix round 1 (review M1): the AI rule form offers only documents a rule can cite, by the licence rule the writer applies (carry 5).
test("citableAs: stored text whose license allows quoting, a link-only document by its attested quote, nothing else", () => {
  const item = { licence_status: "public_domain_us_gov", licence_scope: null, licence_expires_on: null, revoked_at: null, superseded_by: null, doc_type: "nofo",
    evidence_label: "verified", text_stored: true };
  const today = "2026-11-17";
  expect(citableAs(item, today)).toBe("text");
  expect(citableAs({ ...item, text_stored: false }, today)).toBeNull(); // not read yet
  expect(citableAs({ ...item, licence_status: "licensed", licence_scope: ["store"], licence_expires_on: "2099-01-01" }, today)).toBeNull(); // stored, not quotable
  expect(citableAs({ ...item, licence_status: "licensed", licence_scope: ["store", "quote"], licence_expires_on: "2099-01-01" }, today)).toBe("text");
  expect(citableAs({ ...item, licence_status: "licensed", licence_scope: ["store", "quote"], licence_expires_on: "2026-11-16" }, today)).toBeNull(); // ended
  expect(citableAs({ ...item, licence_status: "link_only", text_stored: false }, today)).toBe("link_only");
  for (const gone of [{ revoked_at: "2026-11-01T00:00:00Z" }, { superseded_by: 9 }, { doc_type: "sample_application" }, { evidence_label: "reported" }, { licence_status: "excluded" }]) {
    expect(citableAs({ ...item, ...gone }, today)).toBeNull();
  }
});
