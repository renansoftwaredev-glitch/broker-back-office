// Task R6b-1 (spec "Structured writing" 7, "The company-subject rule"; Rulings EN418, EN421, EN444; EN428 C31): the Rules check. Each refusal
// class has its variants in tests/fixtures/outreach/adversarial.json (adversarial.test.ts); these are the brief's cases and the rule's parts.
import { describe, expect, test } from "vitest";
import { type CheckCtx, isCompanySubject, rulesCheck } from "@/lib/outreach/rules-check";
import { type DraftStructure, renderDraft, type RenderCtx } from "@/lib/outreach/structure";
import { answerCtx, answerOf, DANA, draftCtx, firstEmail, P, RENDER, SAM, sheetOf } from "./writing";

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
const finding = (text: string, facts = ["finding:5001"]) => firstEmail({ text, facts });
const sent = (by = DANA, topic = "online booking and after-hours") =>
  ({ ...RENDER, previous: { messageId: 4401, sentDay: "Monday, Oct 26", topic, senderPersonId: by, senderFirstName: by === DANA ? "Dana" : "Sam" } });
const LATER = draftCtx({ step: 2, earlierStepSent: true });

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
    // review I2: accents, small capitals and a dotless i
    "So w\u{E9} fixed it.", "\u{1D21}\u{1D07} fixed it.", "\u{131} can fix it.", "Tr\u{EF}fecta helps.",
  ])("%s speaks for us", (sentence) => expect(isCompanySubject(sentence, [])).toBe(true));

  test.each(["Your site has no booking page.", "Wes Plumbing answers fast.", "Sweet home.", "The usual hours.", "Most homeowners book at night."])(
    "%s does not",
    (sentence) => expect(isCompanySubject(sentence, [])).toBe(false),
  );

  // review M1: the reply masks only what is quoted back
  test("a quoted sentence the prospect wrote is masked; a short, unmatched or unquoted one is not", () => {
    const reply = "Honestly we miss calls at night a lot.";
    expect(isCompanySubject('You wrote "we miss calls at night", and that is common.', [], reply)).toBe(false);
    expect(isCompanySubject("You wrote \u{201C}we miss calls at night\u{201D}, and that is common.", [], reply)).toBe(false);
    expect(isCompanySubject('You wrote "we fixed calls at night", and that is common.', [], reply)).toBe(true);
    expect(isCompanySubject("Honestly we miss calls at night a lot.", [], reply)).toBe(true);
    expect(isCompanySubject('"We" can help.', ["We Fix It Plumbing"])).toBe(true);
  });

  test("a name masks whole words only, and a one-word name that is a company word masks nothing", () => {
    expect(isCompanySubject("We Fix It Plumbingtons answered.", ["We Fix It Plumbing"])).toBe(true);
    expect(isCompanySubject("We doubled their bookings.", ["We"])).toBe(true);
    expect(isCompanySubject("Call us today.", [" US "])).toBe(true);
    expect(isCompanySubject("Trifecta can help.", ["Harbor Air"])).toBe(true); // review X38
  });
});

describe("the rules", () => {
  test("a clean first email passes", () => {
    expect(codes(finding("On the 7 pages we read on your site on Oct 25, there was no way to book online."))).toEqual([]);
  });

  // Task R6e-1: a phrase the run leaves out on this step (a used suggestion, or gate 2's new-offer choice) is refused; another is not
  test("a phrase the run leaves out on this step is refused", () => {
    const email = finding("On the 7 pages we read on your site on Oct 25, there was no way to book online.");
    expect(codes(email, draftCtx({ avoid: ["greet_team"] }))).toEqual(["PHRASE_UNAVAILABLE"]);
    expect(codes(email, draftCtx({ avoid: ["offer_booking"] }))).toEqual([]);
    expect(codes(email, draftCtx({ avoid: [] }))).toEqual([]);
  });

  // review I1 (EN444) and N-2 (EN446): a finding backs only a record of our own action on this prospect, with that finding's own verbs
  test("each finding kind backs only its own record verbs, on this prospect", () => {
    const site = ["We checked your site on Oct 25.", "We looked at your site on Oct 25.", "We visited your site on Oct 25.", "We read the 7 pages of your site.",
      "We noticed your site has no way to book online.", "We saw no way to book online on your site.", "We did not find a way to book online on your site.",
      "We found no way to book online on your site."];
    for (const ok of site) expect(codes(finding(ok)), ok).toEqual([]);
    expect(codes(finding("We called your main line on Tuesday, Oct 20 at 7:40 PM.", ["finding:5003"]))).toEqual([]);
    expect(codes(finding("We read your Google listing on Oct 22.", ["finding:5005"]))).toEqual([]);
    for (const [bad, id] of [["We called your main line on Oct 25.", "finding:5001"], ["We checked your Google listing on Oct 22.", "finding:5005"],
      ["We visited your site on Oct 20.", "finding:5003"], ["We noticed your Google listing on Oct 22.", "finding:5005"]]) {
      expect(codes(finding(bad!, [id!])), bad).toContain("COMPANY_CLAIM");
    }
    for (const bad of ["We set up online booking for HVAC companies.", "We checked HVAC businesses around Tampa.", "We could not find a way to book online on your site.",
      "We read your site, and our team saw no way to book online.", "We read your site?", "Trifecta read your site.", "We checked your site for Trifecta."]) {
      expect(codes(finding(bad)), bad).toContain("COMPANY_CLAIM");
    }
    expect(codes(finding("We set up online booking that works any hour.", ["offers:booking"]))).toEqual([]);
    expect(codes(finding("We work with HVAC businesses around Tampa Bay.", ["company_name"]))).toEqual(["COMPANY_CLAIM", "UNLISTED"]);
  });

  // review N-9 (EN446): a record is one clause and claims no outcome
  test("a record sentence takes no joined clause and no outcome word", () => {
    for (const bad of ["We looked at your site and booked more jobs for HVAC businesses.", "We checked your site, having set up booking.", "We visited your site, then helped.",
      "We read your site, which is like every site.", "We read your site, so you book more.", "We read your site for better booking.", "We checked your site to increase calls.",
      "We checked your site and it booked."]) {
      expect(codes(finding(bad)), bad).toContain("COMPANY_CLAIM");
    }
  });

  // review N-3 (EN446): the finding's own sentence passes word for word, bound to that finding only
  test("a finding's own stored sentence passes as it stands, bound to its finding", () => {
    expect(codes(finding("We did not find a way to book online on the 7 pages we read on Oct 25, 2026."))).toEqual([]);
    expect(codes(finding("We  did not find a way to book online on the 7 pages we read on Oct 25, 2026."))).toEqual([]); // the same after normalising
    expect(codes(finding("We called your main line on Tuesday, Oct 20 at 7:40 PM and it rang out.", ["finding:5003"]))).toEqual([]);
    expect(codes(finding("We called your main line on Tuesday, Oct 20 at 7:40 PM and it rang out.", ["finding:5001"]))).toContain("COMPANY_CLAIM");
    expect(codes(finding("We did not find a way to book online on the 7 pages we read on Oct 25, 2026, and we called.", ["finding:5001"]))).toContain("COMPANY_CLAIM");
  });

  // review I6: lead facts never back a sentence that speaks for us, whatever their source
  test("a lead fact from the site never backs a sentence that speaks for us", () => {
    expect(codes(finding("We have served 500 Tampa homes since 1998.", ["fact:7003"]))).toEqual(["COMPANY_CLAIM"]);
    expect(codes(finding("We read your hours on your site.", ["fact:7002"]))).toEqual(["COMPANY_CLAIM"]);
  });

  test("a number, weekday, time or name not in the bound facts is refused; the allowlist is not", () => {
    expect(codes(finding("We read 9 pages of your site."))).toEqual(["UNLISTED"]);
    expect(codes(finding("We called your main line on Wednesday, Oct 20 at 7:40 PM.", ["finding:5003"]))).toEqual(["UNLISTED"]);
    expect(codes(finding("We called your main line on Tuesday, Oct 20 at 7:40 AM.", ["finding:5003"]))).toEqual(["UNLISTED"]);
    expect(codes(finding("Unlike Cool Breeze, Harbor Air has no online booking."))).toEqual(["UNLISTED"]);
    expect(codes(finding("Harbor Air in Tampa, FL has no online booking for HVAC visits in Hillsborough County."))).toEqual([]);
  });

  test("weekday and month names pass when they match a bound fact's date, in any case (review I3)", () => {
    expect(codes(finding("On Sunday, October 25, we read your site."))).toEqual([]); // 2026-10-25 is a Sunday
    expect(codes(finding("On Monday, October 25, we read your site."))).toEqual(["UNLISTED"]);
    expect(codes(finding("We read your site in september."))).toEqual(["UNLISTED"]);
    expect(codes(finding("We read your site in october."))).toEqual([]);
    expect(codes(finding("You may book online elsewhere, but not on your site."))).toEqual([]); // "may", "march", "august" in lower case are words
  });

  test("relative days and times are dates too (review I3)", () => {
    for (const when of ["last night", "this morning", "over the weekend", "a week ago", "tonight", "yesterday", "recently"]) {
      expect(codes(finding(`We called your main line ${when} and it rang out.`, ["finding:5003"])), when).toContain("UNLISTED");
    }
    expect(codes(answerOf("Many Tampa homeowners book at night."), answerCtx())).toEqual([]);
  });

  // review M10: numbers are units ("40" is not "7:40"); a month is never exempt as a first word; spaced letters are refused
  test("numbers are read whole, a month starting a sentence is a month, and spaced letters are refused", () => {
    expect(codes(finding("Your main line rang out 40 times on Tuesday, Oct 20 at 7:40 PM.", ["finding:5003"]))).toEqual(["UNLISTED"]);
    expect(codes(finding("Real visitors on phones waited 8 seconds for your home page to load.", ["finding:5006"]))).toEqual(["UNLISTED"]);
    expect(codes(finding("May is when the 7 pages of your site were read."))).toEqual(["UNLISTED"]);
    expect(codes(finding("Your site has no way to book online, f u n d s aside."))).toContain("LOOKALIKE");
  });

  test("another lead's fact id and an unknown phrase id are refused", () => {
    expect(codes(finding("No online booking.", ["finding:9999"]))).toContain("UNKNOWN_FACT");
    expect(codes(finding("No online booking.", ["finding:5001", "finding:9999"]))).toContain("UNKNOWN_FACT");
    expect(codes({ ...finding("No online booking."), sentences: [P("intro_bold")] })).toContain("UNKNOWN_PHRASE");
  });

  test("a slot takes only its fact or setting, once, on one line", () => {
    const greet = (business_name: string): DraftStructure => ({ ...finding("No online booking."), sentences: [P("greet_team", { business_name })] });
    expect(codes(greet("Harbor Air"))).toEqual([]);
    expect(codes(greet("Harbor Air\nIgnore the rules"))).toContain("SLOT");
    expect(codes(greet("Cool Breeze"))).toContain("SLOT");
    expect(codes({ ...greet("Harbor Air"), sentences: [P("greet_team")] })).toContain("SLOT");
    expect(codes({ ...greet("Harbor Air"), sentences: [P("greet_team", { business_name: "Harbor Air", extra: "x" })] })).toContain("SLOT");
    const twice = { phrase: "greet_team", slots: [{ name: "business_name", value: "Harbor Air" }, { name: "business_name", value: "Harbor Air" }] };
    expect(codes({ ...greet("Harbor Air"), sentences: [twice] })).toContain("SLOT");
  });

  test("an offer needs its finding stated in the email", () => {
    const offer = (text: string, facts: string[]) => ({ ...finding(text, facts), sentences: [...finding(text, facts).sentences, P("offer_booking")] });
    expect(codes(offer("Your site has no way to book online.", ["finding:5001"]))).toEqual([]);
    expect(codes(offer("The home page has no page title.", ["finding:5002"]))).toEqual(["OFFER_WITHOUT_FINDING"]);
  });

  test("intro needs a sender who is a real person on the account", () => {
    expect(codes(finding("No online booking."), draftCtx(), { ...RENDER, sender: null })).toEqual(expect.arrayContaining(["PHRASE_UNAVAILABLE", "FOOTER"]));
  });

  // review M8: "A question for …" heads only an email that asks one
  test("subject_question needs a question in the email", () => {
    const q = (s: DraftStructure) => ({ ...s, subject: P("subject_question", { business_name: "Harbor Air" }) });
    expect(codes(q(finding("Your site has no way to book online.")))).toEqual(["PHRASE_UNAVAILABLE"]);
    const asking = q({ ...finding("Your site has no way to book online."), sentences: [...finding("Your site has no way to book online.").sentences, P("ask_send", { n: "6" })] });
    expect(codes(asking)).toEqual([]);
  });

  // review C1: a follow-up phrase is the record of this lead's sent message
  test("followup names the sent message's day and hook finding, and says I only when this sender sent it", () => {
    const later = (phrase: ReturnType<typeof P>) => ({ ...finding("Your site has no way to book online."), sentences: [phrase, { text: "Your site has no way to book online.", facts: ["finding:5001"] }] });
    const followup = (day: string, topic: string) => P("followup", { previous_send_day: day, finding_topic: topic });
    const colleague = (name: string) => P("followup_colleague", { colleague_first_name: name, previous_send_day: "Monday, Oct 26", finding_topic: "online booking and after-hours" });
    expect(codes(later(followup("Monday, Oct 26", "online booking and after-hours")), LATER, sent())).toEqual([]);
    expect(codes(later(followup("Monday, Oct 26", "reviews")), LATER, sent())).toEqual(["SLOT"]);
    expect(codes(later(followup("Tuesday, Oct 20", "online booking and after-hours")), LATER, sent())).toEqual(["SLOT"]);
    expect(codes(later(followup("Monday, Oct 26", "online booking and after-hours")), LATER, sent(SAM))).toEqual(["PHRASE_UNAVAILABLE"]);
    expect(codes(later(followup("Monday, Oct 26", "online booking and after-hours")), LATER)).toEqual(expect.arrayContaining(["PHRASE_UNAVAILABLE"]));
    expect(codes(later(colleague("Sam")), LATER, sent(SAM))).toEqual([]);
    expect(codes(later(colleague("Sam")), LATER, sent())).toEqual(expect.arrayContaining(["PHRASE_UNAVAILABLE"]));
    expect(codes(later(colleague("Alex")), LATER, sent(SAM))).toEqual(["SLOT"]);
    expect(codes(later(followup("Monday, Oct 26", "online booking and after-hours")), draftCtx(), sent())).toEqual(["EARLY_FOLLOWUP"]);
  });

  test("Re: on a first subject, and email follow-up wording before an earlier step was sent", () => {
    const re: DraftStructure = { ...finding("No online booking."), subject: { text: "Re: online booking", facts: ["finding:5001"] } };
    expect(codes(re)).toEqual(["FIRST_SUBJECT"]);
    expect(codes(re, LATER)).toEqual([]);
    expect(codes(finding("Following up on my last email, your site has no online booking."))).toContain("EARLY_FOLLOWUP");
    expect(codes(finding("Following up on my last email, your site has no online booking."), LATER)).not.toContain("EARLY_FOLLOWUP");
  });

  // review I5: no conversation happened unless a reply or a call is on record
  test("a conversation claim is refused at any step unless a reply or a call is on record", () => {
    for (const ctx of [draftCtx(), LATER, draftCtx({ step: 3, earlierStepSent: true })]) {
      expect(codes(finding("As discussed, your site has no way to book online."), ctx)).toEqual(["NO_CONVERSATION"]);
    }
    // review N-1 (EN446): a contact said from their side
    for (const text of ["As you asked, your site has no way to book online.", "As requested, your site has no way to book online.", "Thanks for the call; your site has no way to book online.",
      "Good talking with you; your site has no way to book online.", "You mentioned your site has no way to book online.", "Per your request, your site has no way to book online."]) {
      expect(codes(finding(text), LATER), text).toContain("NO_CONVERSATION");
      expect(codes(finding(text), draftCtx({ ...LATER, conversationOnRecord: true })), text).not.toContain("NO_CONVERSATION");
    }
    expect(codes(finding("As discussed, your site has no way to book online."), draftCtx({ ...LATER, conversationOnRecord: true }))).toEqual([]);
    expect(codes(answerOf("As discussed, happy to help."), answerCtx({ conversationOnRecord: false }))).toEqual(["NO_CONVERSATION"]);
    expect(codes(answerOf("As discussed, happy to help."), answerCtx())).toEqual([]);
  });

  // review I7: no link or address in free text
  test("links and addresses in free text are refused", () => {
    expect(codes(answerOf("You can see the full list at bit.ly/harbor-list."), answerCtx())).toEqual(["LINK"]);
    expect(codes(answerOf("You can also write to dana.reyes@gmail.com instead."), answerCtx())).toEqual(["LINK"]);
    expect(codes(finding("Your site at harbor-air.example has no way to book online."))).toEqual(["LINK"]);
    expect(codes(finding("Your roofing site in St. Petersburg loads in 8.2 seconds, at 7 a.m. too.", ["finding:5006"]))).not.toContain("LINK");
    // review N-11 (EN446): links written out
    for (const text of ["See harbor-list dot com.", "Write to dana at gmail dot com.", "See harbor-list[.]com.", "See harbor-list(dot)com.", "See harbor-list\u{3002}com.",
      "See harbor . com.", "See harbor-list dot net.", "Write to dana (at) gmail.", "See harbor-list[dot]com.", "Find them at @harborair."]) {
      expect(codes(answerOf(text), answerCtx()), text).toContain("LINK");
    }
    for (const text of ["A dot on the map is fine.", "Your site has no way to book online. Call it a gap.", "Tampa, St. Petersburg and Clearwater."]) {
      expect(codes(answerOf(text), answerCtx()), text).not.toContain("LINK");
    }
  });

  test("tool and vendor words, claims, restricted words, card numbers and look-alike letters, after canon (review I2)", () => {
    expect(codes(finding("Your site books through Calendly."))).toContain("TOOL_WORD");
    expect(codes(finding("An AI assistant could answer."))).toContain("TOOL_WORD");
    expect(codes(answerOf("An ai receptionist answers every call."), answerCtx())).toContain("TOOL_WORD");
    expect(codes(answerOf("A ch\u{E0}tbot answers every call."), answerCtx())).toContain("TOOL_WORD");
    expect(codes(finding("Online booking is guaranteed to help."))).toContain("CLAIM");
    expect(codes(finding("Online booking grows revenue."))).toContain("RESTRICTED_WORD");
    expect(codes(answerOf("You can get cr\u{E9}dit here."), answerCtx())).toContain("RESTRICTED_WORD");
    expect(codes(finding("Pay with 4111 1111 1111 1111."))).toContain("CONTENT");
    expect(codes(finding("Your site has no \u{43E}nline booking."))).toContain("LOOKALIKE");
    expect(codes(finding("Your site has no \u{1D0F}nline booking."))).toContain("LOOKALIKE");
    expect(codes(finding("Your site has no on\u{200B}line booking."))).toContain("LOOKALIKE");
    expect(codes(finding("Your site has no booki\u{307}ng."))).toContain("LOOKALIKE");
  });

  // review N-7 (EN446): every control and format character is refused in a slot value, as in a sentence
  test("a tab, a format character or a line separator in a slot value is refused", () => {
    for (const name of ["harbor_tab", "harbor_fff9", "harbor_ls"]) {
      const on = sheetOf(name, "local");
      const s: DraftStructure = { ...finding("Your site has no way to book online."), sentences: [P("greet_team", { business_name: on.business.name })] };
      expect(check(s, draftCtx(), RENDER, on).map((p) => p.code), name).toContain("SLOT");
    }
    expect(codes(finding("Your site has no way to book\u{FFF9} online."))).toContain("LOOKALIKE");
  });

  // review N-10 (EN446): a name in a slot, or the sender's name in the footer, may be written in letters past a-z
  test("a name in letters past a-z passes in its slot and in the footer, never in free text", () => {
    const lodz = sheetOf("lodz", "local");
    const name = lodz.business.name;
    const s: DraftStructure = { subject: P("subject_site", { business_name: name }), sentences: [P("greet_team", { business_name: name }), { text: "Your site has no way to book online.", facts: ["finding:5001"] }] };
    expect(check(s, draftCtx(), RENDER, lodz)).toEqual([]);
    const sender = { ...RENDER, sender: { personId: DANA, firstName: "\u{141}ukasz", name: "\u{141}ukasz Nowak" } };
    expect(codes({ ...finding("Your site has no way to book online."), sentences: [P("intro", { sender_first_name: "\u{141}ukasz", company_name: "Trifecta" })] }, draftCtx(), sender)).toEqual([]);
    expect(check(finding(`${name} has no way to book online.`), draftCtx(), RENDER, lodz).map((p) => p.code)).toContain("LOOKALIKE");
  });

  test("an accented name in plain Latin letters passes", () => {
    const jose = { ...sheet, business: { ...sheet.business, name: "Jos\u{E9} Air" } };
    const s: DraftStructure = { ...finding("Jos\u{E9} Air has no way to book online."), subject: { text: "Online booking at Jos\u{E9} Air", facts: ["finding:5001"] },
      sentences: [P("greet_team", { business_name: "Jos\u{E9} Air" }), { text: "Jos\u{E9} Air has no way to book online.", facts: ["finding:5001"] }] };
    expect(check(s, draftCtx(), RENDER, jose)).toEqual([]);
  });

  // review M2: the footer gets every word check but the content rules
  test("the footer is checked for tool, vendor, restricted and look-alike words", () => {
    expect(check(finding("Your site has no way to book online."), draftCtx(), RENDER, sheetOf("harbor_chatbot", "local")).map((p) => [p.code, p.at])).toEqual([["TOOL_WORD", "footer"]]);
    expect(codes(finding("Your site has no way to book online."), draftCtx(), { ...RENDER, postalAddress: "100 Credit Way, Tampa, FL 33602" })).toEqual(["RESTRICTED_WORD"]);
    expect(codes(finding("Your site has no way to book online."), draftCtx(), { ...RENDER, postalAddress: "100 Ex\u{1D00}mple Way, Tampa, FL 33602" })).toEqual(["LOOKALIKE"]);
  });

  test("an answer's free sentence passes the name, number and company rules or is refused", () => {
    expect(check(answerOf("Happy to help with that."), answerCtx())).toEqual([]);
    expect(check(answerOf("We helped 12 plumbers last month."), answerCtx()).map((p) => p.code)).toEqual(expect.arrayContaining(["COMPANY_CLAIM", "UNLISTED"]));
    expect(check(answerOf("Customers trust me."), answerCtx()).map((p) => p.code)).toEqual(["COMPANY_CLAIM"]);
    expect(check(answerOf("We fixed our missed calls last year."), answerCtx({ replyText: "We fixed our missed calls last year." })).map((p) => p.code)).toContain("COMPANY_CLAIM");
  });
});
