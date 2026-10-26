// Task R6b-1 (spec "Structured writing" 3; Rulings EN418, EN421; EN428 C25): the code-owned phrase library.
import { expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { type CompanyFact } from "@/lib/outreach/company-facts";
import type { FactSheet } from "@/lib/outreach/fact-sheet";
import { PHRASES, type PhraseId, phraseAvailable, SUBJECTS } from "@/lib/outreach/phrases";
import { isCompanySubject } from "@/lib/outreach/rules-check";
import { bannedWordIn } from "@/lib/outreach/words";
import { sheetOf } from "./writing";

const sheet = sheetOf("harbor", "local");
const factsWithout = (id: string): CompanyFact[] => sheet.company.filter((f) => f.id !== id);
const withFindings = (s: FactSheet, keys: string[]): FactSheet => ({ ...s, facts: s.facts.filter((f) => f.kind !== "finding" || keys.includes(f.key)) });

test("the spec's texts, word for word", () => {
  expect(PHRASES.intro.text).toBe("I'm {sender_first_name} at {company_name}.");
  expect(PHRASES.intro_local.text).toBe("We work with {trade} businesses around {area}.");
  expect(PHRASES.ask_send.text).toBe("Would it be useful if I sent the {n} things we found?");
  expect(PHRASES.followup.text).toBe("I wrote on {previous_send_day} about {finding_topic}.");
  expect(PHRASES.offer_answering.text).toBe("We help {trade} businesses answer or return every call, including after hours.");
  expect(PHRASES.offer_booking.text).toBe("We set up online booking that works any hour.");
  expect(PHRASES.offer_messages.text).toBe("We add a simple way for customers to message you from your site.");
  expect(PHRASES.offer_reviews.text).toBe("We help businesses ask every customer for a review and reply to each one.");
});

test("the library is the spec's list: no greet_plain (EN428 C25)", () => {
  expect(Object.keys(PHRASES).sort()).toEqual(
    ["ask_send", "close_reply", "followup", "followup_colleague", "greet_name", "greet_team", "intro", "intro_local", "offer_answering", "offer_booking",
      "offer_messages", "offer_reviews"],
  );
});

test("intro_local is offered only with serves_trade_area for the lead's exact trade and area (EN418)", () => {
  expect(phraseAvailable("intro_local", sheet.company, sheet)).toBe(true);
  expect(phraseAvailable("intro_local", factsWithout("serves_trade_area:hvac:tampa-bay"), sheet)).toBe(false);
  expect(phraseAvailable("intro_local", sheet.company, { ...sheet, area: { key: "orlando", name: "Orlando" } })).toBe(false);
  expect(phraseAvailable("intro_local", sheet.company, { ...sheet, trade: { key: "plumbing", name: "plumbing", words: ["plumbing"] } })).toBe(false);
  expect(phraseAvailable("intro_local", sheet.company, { ...sheet, area: null })).toBe(false);
});

test("intro needs company_name (EN424)", () => {
  expect(phraseAvailable("intro", sheet.company, sheet)).toBe(true);
  expect(phraseAvailable("intro", factsWithout("company_name"), sheet)).toBe(false);
});

test("an offer needs its offers fact and a finding whose need it answers", () => {
  expect(phraseAvailable("offer_booking", sheet.company, sheet)).toBe(true);
  expect(phraseAvailable("offer_booking", factsWithout("offers:booking"), sheet)).toBe(false);
  expect(phraseAvailable("offer_booking", sheet.company, withFindings(sheet, ["no_title"]))).toBe(false);
  expect(phraseAvailable("offer_answering", sheet.company, withFindings(sheet, ["call_not_answered"]))).toBe(true);
  expect(phraseAvailable("offer_answering", sheet.company, withFindings(sheet, ["no_online_booking"]))).toBe(false);
  expect(phraseAvailable("offer_messages", sheet.company, withFindings(sheet, ["no_chat_or_text"]))).toBe(true);
  expect(phraseAvailable("offer_reviews", sheet.company, withFindings(sheet, ["reviews_unreplied"]))).toBe(true);
  expect(phraseAvailable("offer_reviews", factsWithout("offers:reviews"), withFindings(sheet, ["reviews_unreplied"]))).toBe(false);
});

test("the phrases with no claim about Trifecta need only the values their slots take", () => {
  expect(phraseAvailable("greet_team", sheet.company, sheet)).toBe(true);
  expect(phraseAvailable("greet_name", sheet.company, sheet)).toBe(true);
  expect(phraseAvailable("greet_name", sheet.company, { ...sheet, contactFirstName: null })).toBe(false);
  expect(phraseAvailable("close_reply", [], sheet)).toBe(true);
  expect(phraseAvailable("ask_send", [], sheet)).toBe(true);
  expect(phraseAvailable("ask_send", [], withFindings(sheet, ["no_title"]))).toBe(false); // "the 1 things": two findings or more
  expect(phraseAvailable("followup", [], sheet)).toBe(true);
  expect(phraseAvailable("followup", [], withFindings(sheet, []))).toBe(false); // no finding, no topic
});

test("every phrase that speaks for Trifecta needs a company fact or refers only to our own recorded actions (EN421)", () => {
  for (const [id, phrase] of Object.entries(PHRASES)) {
    if (isCompanySubject(phrase.text, [])) expect(phrase.company !== undefined || phrase.ours === true, id).toBe(true);
  }
  expect(Object.entries(PHRASES).filter(([, p]) => p.ours).map(([id]) => id).sort()).toEqual(["ask_send", "followup", "followup_colleague"]);
});

test("no phrase or subject holds a restricted word, a tool word or a claim", () => {
  for (const { text } of [...Object.values(PHRASES), ...Object.values(SUBJECTS)]) {
    expect(bannedWordIn(text), text).toBeNull();
    expect(claimProblems(text), text).toEqual([]);
  }
});

test("an unknown id is never available", () => {
  expect(phraseAvailable("intro_bold" as PhraseId, sheet.company, sheet)).toBe(false);
});
