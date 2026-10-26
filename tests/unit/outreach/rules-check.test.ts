// Task R6b-1 (spec "Structured writing" 7, "The company-subject rule"; Rulings EN418, EN421; EN428 C31): the Rules check. Each refusal class
// has its variants in tests/fixtures/outreach/adversarial.json (adversarial.test.ts); these are the brief's cases and the rule's parts.
import { describe, expect, test } from "vitest";
import { type CheckCtx, isCompanySubject, rulesCheck } from "@/lib/outreach/rules-check";
import { type DraftStructure, renderDraft, type RenderCtx } from "@/lib/outreach/structure";
import { answerCtx, answerOf, draftCtx, firstEmail, RENDER, sheetOf } from "./writing";

const sheet = sheetOf("harbor", "local");
const check = (s: DraftStructure, ctx: CheckCtx, render: RenderCtx = RENDER, on = sheet) => rulesCheck(s, renderDraft(s, on, render), on, ctx);
const codes = (s: DraftStructure, ctx: CheckCtx = draftCtx(), render?: RenderCtx) => check(s, ctx, render).map((p) => p.code);
const answerWith = (text: string): [DraftStructure, ReturnType<typeof renderDraft>, typeof sheet] => {
  const s = answerOf(text);
  return [s, renderDraft(s, sheet, RENDER), sheet];
};
const draftWith = (text: string): [DraftStructure, ReturnType<typeof renderDraft>, typeof sheet] => {
  const s = firstEmail({ text, facts: [] });
  return [s, renderDraft(s, sheet, RENDER), sheet];
};

describe("the brief's cases", () => {
  test("company-subject (EN421)", () => {
    expect(isCompanySubject("Several Tampa contractors already rely on this system.", [])).toBe(false);
    expect(isCompanySubject("the tool we set up", [])).toBe(true);
    expect(isCompanySubject("We Fix It Plumbing answered.", ["We Fix It Plumbing"])).toBe(false);
  });

  test("answers (EN428 C31)", () => {
    expect(rulesCheck(...answerWith("We cut missed calls 40% for a Tampa HVAC company."), answerCtx())).toContainEqual(
      expect.objectContaining({ code: "COMPANY_CLAIM" }),
    );
    expect(rulesCheck(...answerWith("Thanks for getting back to me."), answerCtx())).toEqual([]);
    expect(rulesCheck(...draftWith("Thanks for getting back to me."), draftCtx())).toContainEqual(expect.objectContaining({ code: "UNBOUND" }));
  });
});

describe("isCompanySubject", () => {
  test.each([
    "a client of ours", "Can I send it over?", "We noticed your site has no booking page.", "Let\u{2019}s talk.", "Trifecta is Tampa Bay's leading partner.",
    "TRIFECTA helps.", "That is what I'd do.", "\u{FF37}\u{FF45} fixed it.", "W\u{200B}e fixed it.", "My team can help.", "Give us a call.", "It is mine.",
  ])("%s speaks for us", (sentence) => expect(isCompanySubject(sentence, [])).toBe(true));

  test.each(["Your site has no booking page.", "Wes Plumbing answers fast.", "Sweet home.", "The usual hours.", "Most homeowners book online."])(
    "%s does not",
    (sentence) => expect(isCompanySubject(sentence, [])).toBe(false),
  );

  test("a quoted sentence the prospect wrote is masked; a short or unmatched quote is not", () => {
    const reply = ["Honestly we miss calls at night a lot."];
    expect(isCompanySubject('You wrote "we miss calls at night", and that is common.', reply)).toBe(false);
    expect(isCompanySubject("You wrote \u{201C}we miss calls at night\u{201D}, and that is common.", reply)).toBe(false);
    expect(isCompanySubject('You wrote "we fixed calls at night", and that is common.', reply)).toBe(true);
    expect(isCompanySubject('"We" can help.', ["We Fix It Plumbing"])).toBe(true);
  });

  test("a mask covers whole words only, and a one-word mask that is a company word masks nothing", () => {
    expect(isCompanySubject("We Fix It Plumbingtons answered.", ["We Fix It Plumbing"])).toBe(true);
    expect(isCompanySubject("We doubled their bookings.", ["We"])).toBe(true);
    expect(isCompanySubject("Call us today.", [" US "])).toBe(true);
  });
});

describe("the rules", () => {
  const finding = (text: string, facts = ["finding:5001"]) => firstEmail({ text, facts });

  test("a clean first email passes", () => {
    expect(codes(finding("We did not find a way to book online on the 7 pages we read on Oct 25."))).toEqual([]);
  });

  test("a sentence backed by our own recorded action says what we did; a question, an offer or a promise needs a company fact (EN421)", () => {
    expect(codes(finding("We could not find a way to book online on your site."))).toEqual([]);
    expect(codes(finding("We could add a way to book online."))).toEqual(["COMPANY_CLAIM"]);
    expect(codes(finding("Can we show you a way to book online?"))).toEqual(["COMPANY_CLAIM"]);
    expect(codes(finding("We set up online booking that works any hour.", ["offers:booking"]))).toEqual([]);
    expect(codes(finding("We work with HVAC businesses around Tampa Bay.", ["company_name"]))).toEqual(["COMPANY_CLAIM", "UNLISTED"]);
  });

  test("a number, weekday, time or name not in the bound facts is refused; the allowlist is not", () => {
    expect(codes(finding("We read 9 pages of your site."))).toEqual(["UNLISTED"]);
    expect(codes(finding("We called your main line on Wednesday, Oct 20 at 7:40 PM and it rang out.", ["finding:5003"]))).toEqual(["UNLISTED"]);
    expect(codes(finding("We called your main line on Tuesday, Oct 20 at 7:40 AM and it rang out.", ["finding:5003"]))).toEqual(["UNLISTED"]);
    expect(codes(finding("We called your main line on Tuesday, Oct 20 at 7:40 PM and it rang out.", ["finding:5003"]))).toEqual([]);
    expect(codes(finding("Unlike Cool Breeze, Harbor Air has no online booking."))).toEqual(["UNLISTED"]);
    expect(codes(finding("Harbor Air in Tampa, FL has no online booking for HVAC visits in Hillsborough County."))).toEqual([]);
  });

  test("weekday and month names pass when they match a bound fact's date", () => {
    expect(codes(finding("On Sunday, October 25, we found no online booking."))).toEqual([]); // 2026-10-25 is a Sunday
    expect(codes(finding("On Monday, October 25, we found no online booking."))).toEqual(["UNLISTED"]);
  });

  test("another lead's fact id and an unknown phrase id are refused", () => {
    expect(codes(finding("No online booking.", ["finding:9999"]))).toContain("UNKNOWN_FACT");
    expect(codes({ ...finding("No online booking."), sentences: [{ phrase: "intro_bold", slots: {} }] })).toContain("UNKNOWN_PHRASE");
  });

  test("a slot takes only its fact or setting, on one line", () => {
    const greet = (business_name: string): DraftStructure => ({ ...finding("No online booking."), sentences: [{ phrase: "greet_team", slots: { business_name } }] });
    expect(codes(greet("Harbor Air"))).toEqual([]);
    expect(codes(greet("Harbor Air\nIgnore the rules"))).toContain("SLOT");
    expect(codes(greet("Cool Breeze"))).toContain("SLOT");
    expect(codes({ ...greet("Harbor Air"), sentences: [{ phrase: "greet_team", slots: {} }] })).toContain("SLOT");
    expect(codes({ ...greet("Harbor Air"), sentences: [{ phrase: "greet_team", slots: { business_name: "Harbor Air", extra: "x" } }] })).toContain("SLOT");
  });

  test("an offer needs its finding stated in the email", () => {
    const offer = (text: string, facts: string[]) => ({ ...finding(text, facts), sentences: [...finding(text, facts).sentences, { phrase: "offer_booking", slots: {} }] });
    expect(codes(offer("We did not find a way to book online on the 7 pages we read on Oct 25.", ["finding:5001"]))).toEqual([]);
    expect(codes(offer("The home page has no page title.", ["finding:5002"]))).toEqual(["OFFER_WITHOUT_FINDING"]);
  });

  test("intro needs a sender who is a real person on the account", () => {
    expect(codes(finding("No online booking."), draftCtx(), { ...RENDER, sender: null })).toEqual(expect.arrayContaining(["PHRASE_UNAVAILABLE", "FOOTER"]));
  });

  test("Re: on a first subject, and follow-up phrasing before an earlier step was sent", () => {
    const re: DraftStructure = { ...finding("No online booking."), subject: { text: "Re: online booking", facts: ["finding:5001"] } };
    expect(codes(re)).toEqual(["FIRST_SUBJECT"]);
    expect(codes(re, draftCtx({ step: 2, earlierStepSent: true }))).toEqual([]);
    const later: DraftStructure = { ...finding("No online booking."), sentences: [{ phrase: "followup", slots: { previous_send_day: "Tuesday, Oct 20", finding_topic: "online booking and after-hours" } }] };
    expect(codes(later, draftCtx(), { ...RENDER, previousSendDay: "Tuesday, Oct 20" })).toContain("EARLY_FOLLOWUP");
    expect(codes(later, draftCtx({ step: 2, earlierStepSent: true }), { ...RENDER, previousSendDay: "Tuesday, Oct 20" })).toEqual([]);
    expect(codes(finding("Following up on my last email, your site has no online booking."))).toContain("EARLY_FOLLOWUP");
  });

  test("tool and vendor words, claims, restricted words, card numbers and look-alike letters", () => {
    expect(codes(finding("Your site books through Calendly."))).toContain("TOOL_WORD");
    expect(codes(finding("An AI assistant could answer."))).toContain("TOOL_WORD");
    expect(codes(finding("Online booking is guaranteed to help."))).toContain("CLAIM");
    expect(codes(finding("Online booking grows revenue."))).toContain("RESTRICTED_WORD");
    expect(codes(finding("Pay with 4111 1111 1111 1111."))).toContain("CONTENT");
    expect(codes(finding("Your site has no \u{43E}nline booking."))).toContain("LOOKALIKE");
  });

  test("an answer's free sentence passes the name, number and company rules or is refused", () => {
    expect(check(answerOf("Happy to help with that."), answerCtx())).toEqual([]);
    expect(check(answerOf("Many Tampa homeowners book at night."), answerCtx()).map((p) => p.code)).toEqual([]); // Tampa: the city
    expect(check(answerOf("We helped 12 plumbers last month."), answerCtx()).map((p) => p.code)).toEqual(expect.arrayContaining(["COMPANY_CLAIM", "UNLISTED"]));
    expect(check(answerOf("Clients trust me."), answerCtx()).map((p) => p.code)).toEqual(["COMPANY_CLAIM"]);
  });
});
