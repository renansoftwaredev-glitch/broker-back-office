// The assistant-answer check's findings (Audit Task 11; spec §5.3). Pure. The prospect reads only that the business was not named in the
// answers to N questions on a date: never the answer text, the cited pages or the assistant's name (those stay on the internal page as
// quote evidence). And whether the site has a page of frequently asked questions, from its home page and the links on it.
import { dayIn } from "@/lib/format";
import { type DraftEvidence, type DraftFinding, draft, draftAs } from "./checks";
import type { ParsedPage } from "./parse";

export const ANSWER_EXCERPT_MAX = 200; // the evidence table's quote limit (spec §4.4)
export const CITED_MAX = 15; // the evidence table's pages limit

export type AnswerItem = { question: string; named: boolean; cited: string[]; excerpt: string };
export type AnswerFacts = { run_at: string; model: string; items: AnswerItem[]; searches: number; cost_microcents: number };


/**
 * not_named_in_answers when no answer of the sample named the business (named in 0 of N); its evidence is each question's quote row. Task
 * AU-1: named in at least one answer is its Found, with the naming answers' quote rows as its proof.
 */
export function answerFindings(facts: AnswerFacts, ctx: { category: string; city: string; zone: string }): DraftFinding[] {
  if (facts.items.length === 0) return [];
  const named = facts.items.filter((i) => i.named);
  const evidence: DraftEvidence[] = (named.length > 0 ? named : facts.items).map((i) => ({
    kind: "quote", question: i.question, excerpt: i.excerpt.slice(0, ANSWER_EXCERPT_MAX), cited: i.cited.slice(0, CITED_MAX), captured_at: facts.run_at,
  }));
  const n = facts.items.length;
  const asked = `When we asked ${n} ${n === 1 ? "question" : "questions"} people ask about ${ctx.category} in ${ctx.city} on ${dayIn(facts.run_at, ctx.zone)}`;
  return [named.length > 0
    ? draftAs("ok", "not_named_in_answers", `${asked}, your business was named in at least one answer.`, evidence)
    : draft("not_named_in_answers", `${asked}, your business was not named in the answers.`, evidence)];
}

const FAQ = /(?<![\p{L}\p{N}])(?:faqs?|frequently asked questions?|common questions|questions and answers)(?![\p{L}\p{N}])/iu;

/** no_faq when the home page shows no FAQ (no FAQPage data, no FAQ heading or words, no link to one), with the home page as its proof; else its Found (AU-1). */
export function faqFinding(home: ParsedPage, capturedAt: string, zone = "UTC"): DraftFinding[] {
  const found = home.json_ld_types.includes("FAQPage") || home.h1.some((h) => FAQ.test(h)) || FAQ.test(home.text)
    || home.links.some((l) => FAQ.test(l.text) || /(?:^|[/_-])faqs?(?:$|[/._-])/i.test(URL.canParse(l.href) ? new URL(l.href).pathname : ""));
  const on = dayIn(capturedAt, zone);
  const page: DraftEvidence[] = [{ kind: "page", url: home.url, captured_at: capturedAt }];
  return [found
    ? draftAs("ok", "no_faq", `Your home page shows frequently asked questions or links to them (read ${on}).`, page)
    : draft("no_faq", `We did not find a page of frequently asked questions on your home page or linked from it (read ${on}).`, page)];
}
