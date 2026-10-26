// Task R6b-1 (spec "Structured writing" 3; Rulings EN418, EN421; EN428 C25): the code-owned phrase library. Fixed sentences with named slots;
// a phrase that says anything about Trifecta is offered only when its company fact exists, an offer only with the finding whose need it
// answers. The spec's texts are word for word; greet_team, greet_name, close_reply, followup_colleague and the two subjects are ours (the
// spec names them without words) and make no claim about Trifecta. Pure.
import type { Trade } from "./sources/overture";
import type { CompanyFact } from "./company-facts";
import type { FactSheet } from "./fact-sheet";

export type Phrase = {
  text: string;
  /** the company fact this claim about Trifecta needs, for this lead (null: none can back it) */
  company?: (sheet: FactSheet) => string | null;
  /** an offer: the finding keys whose need it answers */
  answers?: readonly string[];
  /** speaks for us only about our own recorded actions: the sent message (followup), the findings on the sheet (ask_send) */
  ours?: true;
  /** follow-up phrasing: only after an earlier step was really sent */
  later?: true;
  greeting?: true;
  closing?: true;
};

const tradeArea = (sheet: FactSheet) => (sheet.trade && sheet.area ? `serves_trade_area:${sheet.trade.key}:${sheet.area.key}` : null);
const offer = (capability: string, text: string, answers: readonly string[]): Phrase => ({ text, company: () => `offers:${capability}`, answers });
const ANSWERED = ["call_not_answered", "no_callback", "after_hours_not_answered"];

const LIBRARY = {
  intro: { text: "I'm {sender_first_name} at {company_name}.", company: () => "company_name" },
  intro_local: { text: "We work with {trade} businesses around {area}.", company: tradeArea },
  greet_team: { text: "Hi {business_name} team,", greeting: true },
  greet_name: { text: "Hi {first_name},", greeting: true },
  ask_send: { text: "Would it be useful if I sent the {n} things we found?", ours: true },
  close_reply: { text: "If it would help, just reply to this email.", closing: true },
  followup: { text: "I wrote on {previous_send_day} about {finding_topic}.", ours: true, later: true },
  followup_colleague: { text: "My colleague {colleague_first_name} wrote on {previous_send_day} about {finding_topic}.", ours: true, later: true },
  // counsel-reviewed (lawyer packet item 5): no numbers, no promises
  offer_answering: offer("answering", "We help {trade} businesses answer or return every call, including after hours.", ANSWERED),
  offer_booking: offer("booking", "We set up online booking that works any hour.", ["no_online_booking"]),
  offer_messages: offer("messages", "We add a simple way for customers to message you from your site.", ["no_chat_or_text", "no_web_form"]),
  offer_reviews: offer("reviews", "We help businesses ask every customer for a review and reply to each one.", ["reviews_unreplied", "reviews_stale"]),
} satisfies Record<string, Phrase>;

export type PhraseId = keyof typeof LIBRARY;
export const PHRASES: Readonly<Record<PhraseId, Phrase>> = LIBRARY;

export const SUBJECTS = {
  subject_question: { text: "A question for {business_name}" },
  subject_site: { text: "About the {business_name} website" },
} satisfies Record<string, { text: string }>;

export type SubjectId = keyof typeof SUBJECTS;

export const phraseOf = (id: string): Phrase | null => (Object.hasOwn(PHRASES, id) ? PHRASES[id as PhraseId] : null);
export const subjectOf = (id: string): { text: string } | null => (Object.hasOwn(SUBJECTS, id) ? SUBJECTS[id as SubjectId] : null);
export const slotsOf = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);

// The trades' words: {trade} is the name, and every word is on the Rules check's allowlist for that lead.
export const TRADE_WORDS: Record<Trade, { name: string; words: string[] }> = {
  hvac: { name: "HVAC", words: ["HVAC", "heating", "cooling", "air conditioning", "AC"] },
  plumbing: { name: "plumbing", words: ["plumbing", "plumber", "plumbers"] },
  roofing: { name: "roofing", words: ["roofing", "roofer", "roofers", "roof", "roofs"] },
  electrical: { name: "electrical", words: ["electrical", "electrician", "electricians"] },
  law: { name: "law", words: ["law", "legal", "lawyer", "lawyers", "attorney", "attorneys"] },
};

const findings = (sheet: FactSheet) => sheet.facts.filter((f) => f.kind === "finding");

/** Whether the writer may use the phrase for this lead: its company fact exists, an offer's finding is on the sheet, its slots have values. */
export function phraseAvailable(id: PhraseId, facts: readonly CompanyFact[], sheet: FactSheet): boolean {
  const phrase = phraseOf(id);
  if (!phrase) return false;
  if (phrase.company) {
    const needed = phrase.company(sheet);
    if (!needed || !facts.some((f) => f.id === needed)) return false;
  }
  if (phrase.answers && !findings(sheet).some((f) => phrase.answers!.includes(f.key))) return false;
  const slots = slotsOf(phrase.text);
  if (slots.includes("trade") && !sheet.trade) return false;
  if (slots.includes("first_name") && !sheet.contactFirstName) return false;
  if (slots.includes("business_name") && !sheet.business.name.trim()) return false;
  if (slots.includes("finding_topic") && findings(sheet).length === 0) return false;
  if (slots.includes("n") && findings(sheet).length < 2) return false; // "the 1 things" is not a sentence
  return true;
}
