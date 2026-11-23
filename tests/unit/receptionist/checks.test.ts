import { describe, expect, it } from "vitest";
import { vendorProblem } from "@/lib/funding/claims";
import {
  asksForPersonVoice,
  correctsAddress,
  DANGER_PHRASES,
  END_CALL_PHRASES,
  asksForVisit,
  identityQuestion,
  lifeSafety,
  lineAddress,
  moneyQuestion,
  notMe,
  pickedSlot,
  RECEPTIONIST_VENDORS,
  visitDay,
  saidYes,
  sentenceProblem,
  voiceTopic,
  wordProblem,
} from "@/lib/receptionist/checks";

// Task RXa-2 (spec rx-receptionist-spec.md §8.3, §8.5, §9.4, §10.1, §10.8; NI7, NI8, M1, M12; EN514 Q2, Q4): the receptionist's checks.

describe("wordProblem: what the receptionist may never say", () => {
  // C600 fix 2b: the funding flag (the fourth argument, fail closed when a caller leaves it out): a bare figure counts only on funding
  it("a 50k BTU unit is hvac talk, an amount only on funding; $5k and 5 grand are amounts for every client (C600 fix 2b)", () => {
    expect(wordProblem("We install a 50k BTU unit", "", false, false)).toBeNull();
    expect(wordProblem("We install a 50k BTU unit", "", false, true)).toBe("amount");
    expect(wordProblem("We install a 50k BTU unit")).toBe("amount"); // a caller that does not say: funding
    for (const text of ["About $5k for the job", "It ran 5 grand"]) {
      expect(wordProblem(text, "", false, false), text).toBe("amount");
      expect(wordProblem(text, "", false, true), text).toBe("amount");
    }
  });
  it("a promise or a tool word (claimProblems, TOOL_WORDS)", () => {
    for (const text of ["I'm an AI assistant.", "Our chatbot can help.", "We guarantee it.", "I use Claude.", "Ask ChatGPT."]) expect(wordProblem(text), text).toBe("claims");
  });
  it("a software vendor, and the receptionist's speech vendors", () => {
    expect(vendorProblem("We book through ServiceTitan.")).toBe(true);
    expect(vendorProblem("We book through our own team.")).toBe(false);
    expect(wordProblem("We book through Housecall Pro.")).toBe("vendor");
    expect(RECEPTIONIST_VENDORS).toEqual(["Deepgram", "Twilio", "Retell", "Polly"]);
    for (const text of ["Deepgram hears you.", "This line runs on twilio.", "Retell is our partner.", "I'm Polly."]) expect(wordProblem(text), text).toBe("vendor");
  });
  it('"bot" and "robot", never words that hold them', () => {
    for (const text of ["I'm a bot.", "Robots answer here.", "I'm not a robot."]) expect(wordProblem(text), text).toBe("bot");
    for (const text of ["We fix both units.", "The bottom panel is loose."]) expect(wordProblem(text), text).toBeNull();
  });
  it("an amount in digits or in words (M1)", () => {
    for (const text of ["It's $40.", "About 40 bucks.", "Fifty dollars.", "About two grand.", "Ninety-nine cents.", "Five cents a minute.", "A hundred and twenty dollars."])
      expect(wordProblem(text), text).toBe("amount");
    for (const text of ["We take dollars and cards.", "Two technicians can come.", "It takes a few minutes."]) expect(wordProblem(text), text).toBeNull();
  });
  it("a link, an email address or a phone number", () => {
    for (const text of ["See acmehvac.com.", "Email help@acme.com.", "Call 415-555-1234."]) expect(wordProblem(text), text).toBe("link");
  });
  it("the business's own name is not checked", () => {
    expect(wordProblem("Thanks for calling Gemini Hair Studio.")).toBe("claims");
    expect(wordProblem("Thanks for calling Gemini Hair Studio.", "Gemini Hair Studio")).toBeNull();
    expect(wordProblem("Thanks for calling gemini hair studio.", "Gemini Hair Studio")).toBeNull();
  });
});

describe("sentenceProblem: every model sentence before it is spoken (§8.3)", () => {
  const p = { business: "Harbor Air", thread: "How can I help?\nI have Tuesday at 9 AM, Tuesday at 2 PM, or Wednesday at 10 AM.", hours: "Open now, until 5:00 PM today.", services: ["Furnace tune-up", "Free estimate"] };
  it("a day or time the call, the hours or a tool result do not hold is unsure", () => {
    expect(sentenceProblem("See you Friday.", p)).toBe("unsure");
    expect(sentenceProblem("We can come at 3 PM.", p)).toBe("unsure");
    expect(sentenceProblem("Tuesday at 9 AM works.", p)).toBeNull();
    expect(sentenceProblem("We're open until 5:00 PM today.", p)).toBeNull();
  });
  it('VISIT never fails a sentence by itself (NI8): "Would you like to book a visit?" passes', () => {
    expect(sentenceProblem("Would you like to book a visit?", p)).toBeNull();
    expect(sentenceProblem("A technician can come and take a look.", p)).toBeNull();
  });
  it("money is a topic, except the words of the client's own service names (I1)", () => {
    expect(sentenceProblem("The free estimate takes an hour.", p)).toBeNull();
    expect(sentenceProblem("The free estimate takes an hour.", { ...p, services: [] })).toBe("topic");
    expect(sentenceProblem("You can pay at the visit.", p)).toBe("topic");
  });
  // Ruling EN584 (RXc-4 review C1): the shared money and offer terms are a topic too; only the words of the client's own active service names
  // are taken out (§8.5), no other exemption
  it("an offer, a percentage, APR, a discount or financing is a topic; a service named with one passes only as that service", () => {
    for (const text of ["We have a spring special on duct cleaning.", "Seniors get 10% off.", "We offer 0% APR on new systems.", "We work with lenders.", "It's complimentary.", "Ask about our discounts."])
      expect([text, sentenceProblem(text, p)]).toEqual([text, "topic"]);
    const own = { ...p, services: [...p.services, "Complimentary consult"] };
    expect(sentenceProblem("I can book your complimentary consult.", own)).toBeNull();
    expect(sentenceProblem("I can book your complimentary consult.", p)).toBe("topic");
    expect(sentenceProblem("We offer furnace tune-ups.", p)).toBeNull();
  });
  // Fix round 2 (Ruling EN588): B1's credit, funding and offer wording is a topic; B2's everyday words pass; "ninety bucks" is an amount;
  // R1: the business's own name is taken out first
  it("credit, funding and more offers are a topic; plain offer, special and Bucks County pass; the business's own name is not a term", () => {
    for (const text of ["No interest if paid in full within 12 months.", "Zero down on new systems.", "New heat pumps qualify for federal tax credits.", "We take deposits on large installs.",
      "Our spring sale is on.", "Get a great deal with every tune-up.", "We'll waive the service call."])
      expect([text, sentenceProblem(text, p)]).toEqual([text, "topic"]);
    for (const text of ["We don't offer roofing.", "Nothing special is needed before the visit.", "Yes, we serve all of Bucks County."]) expect([text, sentenceProblem(text, p)]).toEqual([text, null]);
    expect(sentenceProblem("That's about ninety bucks.", p)).toBe("amount");
    const named = { ...p, business: "Discount Plumbing" };
    expect(sentenceProblem("Thanks for calling Discount Plumbing.", named)).toBeNull();
    expect(sentenceProblem("Thanks for calling Discount Plumbing.", p)).toBe("topic");
  });
  // Fix round 3 (Ruling EN589): K1 a payment without "$" and the repayment period; K2 the business's name only as whole words (in wordProblem
  // too); K3 "a company that offers"; K4 "can you save me a spot"
  it("a monthly payment is a topic; a short name hides no word that holds it; that offers and save me a spot pass", () => {
    const plain = { ...p, services: ["Furnace repair", "Free estimate"] };
    for (const text of ["As low as 99 a month.", "Up to 60 months on new systems.", "Little down, low monthly.", "Rent to own is available.", "Get approved in minutes."])
      expect([text, sentenceProblem(text, plain)]).toEqual([text, "topic"]);
    expect(sentenceProblem("Yes, we offer financing.", { ...p, business: "Fin" })).toBe("topic");
    expect(sentenceProblem("Fin can help with that.", { ...p, business: "Fin" })).toBeNull();
    expect(wordProblem("We book through Jobber.", "Job")).toBe("vendor"); // the name "Job" never hides the vendor "Jobber"
    expect(wordProblem("Job Heating books every visit.", "Job Heating")).toBeNull();
    for (const text of ["We're a family-owned company that offers heating, cooling and plumbing.", "Can you save me a spot for Tuesday at 9 AM?"])
      expect([text, sentenceProblem(text, p)]).toEqual([text, null]);
  });
  // Ruling EN591 (fix round 3's finding): §8.5 takes out only service words of 3 or more letters, so a short word in a service name ("up" in
  // "tune-up", "on" in "add-on", "no" in "No-mess install") never hides a money phrase; "roof estimate" and "the free consultation" book normally
  it("a short word in a service name never hides a money phrase", () => {
    const topic = voiceTopic(["Furnace tune-up", "Filter add-on", "No-mess install"]);
    for (const text of ["Up to 60 months on new systems.", "Filters are on special this week.", "No interest for a year."]) expect(topic(text), text).toBe(true);
    expect(sentenceProblem("Up to 60 months on new systems.", p)).toBe("topic"); // p's services hold "Furnace tune-up"
    const own = voiceTopic(["Roof estimate", "Free consultation"]);
    expect([own("I need a roof estimate"), own("can I book the free consultation?")]).toEqual([false, false]);
    expect(voiceTopic(["Furnace tune-up"])("I need a furnace tune-up")).toBe(false);
  });
  it("the word checks come first", () => {
    expect(sentenceProblem("I'm a bot.", p)).toBe("bot");
    // m4: markup, a masked number or a tool written out is never spoken
    for (const text of ["Is your number [number]?", "Sure <input> done.", "Let me find_times for you.", "That's *great*.", "Here {name}."]) expect(sentenceProblem(text, p), text).toBe("markup");
    expect(sentenceProblem("It's $40 on Friday.", p)).toBe("amount");
  });
});

describe("what the caller says, read by code first", () => {
  // C392 (EN625 K9; fix round 1, EN626 m1): only a "but" that accepts the time after "later than I hoped" and ends the turn disputes nothing
  it("correctsAddress: 'later than I hoped but fine' is no correction; any other 'but', or a move, is one", () => {
    expect(correctsAddress("Yes, that's later than I hoped but fine")).toBe(false);
    for (const text of ["Yes, that's later but fine", "Yes, but it's 14 Elm", "Yes, I moved, that's later than I hoped but fine", "Yes, it's my new place now",
      "Yes, that's my old address", "Yes, we relocated", "Yes, I live somewhere else now"])
      expect(correctsAddress(text), text).toBe(true);
  });
  it("the voice topic test passes the words of active service names (I1)", () => {
    const topic = voiceTopic(["Roof estimate", "Free consultation"]);
    expect(topic("I need a roof estimate")).toBe(false);
    expect(topic("can I book the free consultation?")).toBe(false);
    expect(topic("how much is the estimate?")).toBe(true);
    expect(voiceTopic([])("I need a roof estimate")).toBe(true);
  });
  it('a request for a person, by voice: not "agent" or "call me" (M12)', () => {
    for (const text of ["I want a person", "can I speak to someone?", "get me a human", "put me through to a manager"]) expect(asksForPersonVoice(text), text).toBe(true);
    for (const text of ["my insurance agent said to call", "call me back tomorrow", "my furnace is loud"]) expect(asksForPersonVoice(text), text).toBe(false);
  });
  it('"Is this AI?" and "Are you a real person?" (EN514 Q4)', () => {
    for (const text of ["Is this AI?", "is this an A.I.?", "Are you a robot?", "Is this a recording?", "is it automated?", "Is this a real person or a robot?"])
      expect(identityQuestion(text), text).toBe("ai");
    for (const text of ["Are you a real person?", "Am I talking to a human?", "are you a person", "Is this someone real?", "is this an actual human, or what",
      // m-r1: a short tail after the word
      "Am I talking to a real person right now?", "Are you a human being?", "are you real?", "Are you a person or not?",
      // F-I5c: an AI word before the question is not the question's
      "My AI thermostat broke. Are you a real person?"])
      expect(identityQuestion(text), text).toBe("person");
    for (const text of ["Is this an automated system?", "is this a recording or something?", "Is this an automated voice?"]) expect(identityQuestion(text), text).toBe("ai");
    for (const text of ["I want a person", "Is this the right number?", "My AI thermostat broke"]) expect(identityQuestion(text), text).toBeNull();
    // I5: the asking words must be about what the caller is talking to, and end there
    for (const text of ["Are you able to send someone today?", "Is this where I can get someone out to fix my furnace?", "Is it a real emergency if my heat is out?",
      "Is that a computer controlled thermostat?", "is this a person who can come out today", "Are you open on Saturday?"])
      expect(identityQuestion(text), text).toBeNull();
  });
  it("money: a price question gets the price line; funding, credit, loans and payments hand over (EN514 Q2)", () => {
    const services = ["Install estimate"];
    for (const text of ["How much is a tune-up?", "what do you charge", "is it expensive?", "what are your rates"]) expect(moneyQuestion(text, services), text).toBe("price");
    for (const text of ["do you offer financing?", "can I get a loan for it", "can I pay by card?", "I want a refund", "how much credit do I need?"])
      expect(moneyQuestion(text, services), text).toBe("topic");
    expect(moneyQuestion("I'd like to book an install estimate", services)).toBeNull();
    // Ruling EN584 (C1): offers, discounts and financing terms hand over too; a service named with one books as that service
    for (const text of ["Do you have any specials right now?", "Are there discounts for seniors?", "Do you work with lenders?", "is there a payment plan?"])
      expect(moneyQuestion(text, services), text).toBe("topic");
    expect(moneyQuestion("I'd like the complimentary consult", ["Complimentary consult"])).toBeNull();
    // Fix round 2 (EN588 B1, B2, R1)
    for (const text of ["Can I get it funded?", "Do you do tax credits?", "Is there zero down?"]) expect(moneyQuestion(text, services), text).toBe("topic");
    for (const text of ["Do you guys offer duct cleaning?", "Is there anything special I need to do before you come?", "I'm in Bucks County, do you come out here?"])
      expect(moneyQuestion(text, services), text).toBeNull();
    expect(moneyQuestion("Is this Discount Plumbing?", services, "Discount Plumbing")).toBeNull();
    expect(moneyQuestion("Is this Discount Plumbing?", services)).toBe("topic");
    // Fix round 3 (EN589 K2, K3, K4)
    expect(moneyQuestion("Do you offer financing?", services, "Fin")).toBe("topic");
    for (const text of ["Can you save me a spot for Tuesday?", "Do you know a company that offers duct cleaning?"]) expect(moneyQuestion(text, services), text).toBeNull();
    expect(moneyQuestion("my furnace is loud", services)).toBeNull();
  });
  it("saidYes: a yes word and no negation", () => {
    for (const text of ["yes", "Yeah, go ahead.", "sure", "okay, book it", "that works"]) expect(saidYes(text), text).toBe(true);
    for (const text of ["no", "not yet", "yes, but wait", "don't", "can you repeat that?", "could you please repeat that?", "please hold on", "I’m not sure"])
      expect(saidYes(text), text).toBe(false);
  });
});

describe("life safety (§9.4, NI7): phrases, never single words", () => {
  const hvac = { gas: true, endCall: END_CALL_PHRASES, danger: DANGER_PHRASES };
  const lawFirm = { gas: false, endCall: END_CALL_PHRASES, danger: DANGER_PHRASES };
  it("end-call phrases end the call only on a gas template (HVAC, plumbing)", () => {
    for (const text of ["I smell gas", "it smells like gas in here", "there's a gas leak", "the carbon monoxide alarm is going off", "my CO alarm is beeping",
      "the furnace is on fire", "there's smoke coming from the vent", "Gas smell in the basement!",
      // I6: how callers say it
      "the carbon monoxide detector is going off", "my CO detector is going off", "the co detector going off again", "carbon monoxide detector going off", "gas is leaking",
      "I think there's gas leaking", "it's leaking gas", "the monoxide alarm keeps sounding"])
      expect(lifeSafety(text, hvac), text).toBe("end_call");
    expect(lifeSafety("I smell gas", lawFirm)).toBeNull();
  });
  it("danger phrases play the 911 line on every template, the law firm's included", () => {
    for (const text of ["my kitchen is on fire", "I can't breathe", "he can’t breathe", "she's not breathing", "someone is hurt", "someone's hurt", "he's bleeding", "my furnace caught fire"]) {
      expect(lifeSafety(text, lawFirm), text).toBe("danger");
      expect(lifeSafety(text, hvac), text).toBe("danger");
    }
  });
  it("each template's negatives are ordinary calls", () => {
    for (const text of ["my gas water heater is leaking water", "I need a gas furnace tune-up", "the smoke detector keeps chirping", "the fireplace won't light", "I was fired",
      "the gas bill was high", "smoke detector install", "the taco alarm on my phone went off", "I need a carbon monoxide detector installed", "do you sell co detectors"]) {
      expect(lifeSafety(text, hvac), text).toBeNull();
      expect(lifeSafety(text, lawFirm), text).toBeNull();
    }
  });
});

describe("§10.10: \"That's not me\" (RXb-3)", () => {
  it("the caller says the record caller ID found is not theirs, by phrase or by the name it holds", () => {
    for (const text of ["That's not me.", "that is not me", "it’s not me, it's my husband's phone", "Sorry, wrong person", "you have the wrong name", "I'm not Ana", "this isn't Ana, it's her sister"])
      expect(notMe(text, "Ana"), text).toBe(true);
    expect(notMe("No, I'm not Ana", null)).toBe(false); // no name was found, so a name is no sign
  });
  it("ordinary turns are not", () => {
    for (const text of ["Yes, this is Ana", "Ana here, not me who called yesterday though?", "is Ana there", "it's not working", "that's not my problem", "I'm not sure", "Hi, it's Anabel"])
      expect(notMe(text, "Ana"), text).toBe(false);
  });
  it("I1 (EN541): the common forms: isn't, an opening 'not me', a wrong number, not my name, I'm not her or him", () => {
    for (const text of ["That isn't me.", "this isn't me", "no, it isn't me", "thats not me", "that ain't me", "Not me.", "No, not me, Ana's my wife", "not me, my wife will call",
      "Sorry, wrong number", "That's not my name", "this isn't my phone, I'm borrowing it", "my name isn't Ana", "I'm not her.", "I'm not him, I'm his son", "i am not her"])
      expect(notMe(text, "Ana"), text).toBe(true);
    // without a name on the record the phrases still count
    expect(notMe("That isn't me", null)).toBe(true);
  });
  it("I1 (EN541): ordinary sentences that hold the same words are not", () => {
    for (const text of ["is this not the plumber?", "my son broke it, not me", "why not me?", "I'm not her husband, I just need a quote", "it wasn't me who called", "that's not my problem",
      "is it not my turn yet", "the wrong part was sent", "I'm not home until five"])
      expect(notMe(text, "Ana"), text).toBe(false);
  });
  it("n1 (EN543): a caller naming themselves by relation, 'wrong guy', and an opening 'not me' after a filler", () => {
    for (const text of ["Yeah no, not me.", "Nah, not me.", "Actually, not me.", "Hi, not me, my wife will call back.", "Hmm, not me.", "This isn't her, it's her husband.",
      "No, it's not her.", "That's not her, that's my wife's name.", "She's not here, this is her husband.", "Ana's my wife.", "Ana is my wife.", "I'm Ana's husband.",
      "This is Ana's husband.", "You're talking to her husband.", "No, I'm her son.", "This is her daughter.", "This is actually her husband, Mike.", "It's my wife's phone.",
      "I'm on my husband's phone.", "You've got the wrong guy.", "Wrong lady.", "No, this is her husband.", "That's my wife.", "She's my wife."])
      expect(notMe(text, "Ana"), text).toBe(true);
  });
  it("n1 (EN543): ordinary sentences with a relation, a 'not her' or a 'wrong' in them are not", () => {
    for (const text of ["is this not the plumber?", "my son broke it, not me", "why not me?", "I'm not her husband, I just need a quote", "it wasn't me who called",
      "that's not my problem", "is it not my turn yet", "the wrong part was sent", "I'm not home until five", "Yes, this is Ana", "Ana here, not me who called yesterday though?",
      "is Ana there", "it's not working", "I'm not sure", "Hi, it's Anabel", "Yes, it's me.", "That's me.", "It's her husband's car that needs the oil change.",
      "It's not her fault, the unit is old.", "My husband will be home, he can let the tech in.", "Can the tech call my husband when he's close?", "My wife booked last time.",
      "Is it him or the other tech coming?", "This is about my wife's car.", "My son is home after three.", "That's my wife's car in the driveway, park behind it.",
      "I'm calling about my mom's furnace.", "Hi, yes, I need a tune-up.", "Yeah, Tuesday works.", "Hi, this is Ana, I need a tune-up.", "the wrong man came last time",
      "Yes, this is her.", "This is him."]) // "this is her": the phone idiom for "speaking"
      expect(notMe(text, "Ana"), text).toBe(false);
  });
});

// DS-8 round 2 (EN829): the one offered time a caller's line names, read by code; never a guess
describe("pickedSlot and lineAddress (DS-8 round 2)", () => {
  // staging's offer, New York: Friday at 4 PM, Monday at 9 AM, Monday at 12 PM
  const OFFER = ["2026-11-13T21:00:00Z", "2026-11-16T14:00:00Z", "2026-11-16T17:00:00Z"];
  const ZONE = "America/New_York";
  const SERVICES = ["Diagnostic visit"];
  const NOW = new Date("2026-11-13T19:00:00Z"); // Friday 2 PM in New York, as on staging
  const pick = (text: string) => pickedSlot(text, OFFER, ZONE, SERVICES, NOW);

  it("a weekday with its hour, in any order and in words, or its place in the order read, names that one time", () => {
    for (const text of ["Monday at 9", "9 AM Monday", "monday 9am", "Monday at nine", "Monday at 9 works. I'm at 12 Orchard Lane in Alburtis.",
      "Yes, a diagnostic visit Monday at 9 AM please", "second", "The second one, please", "I'll take Monday at 9"]) expect(pick(text), text).toBe(2);
    for (const text of ["the first one", "Friday at 4 works", "Ok, the first one"]) expect(pick(text), text).toBe(1);
    for (const text of ["the last one", "Monday at noon", "Monday at 12 PM is good"]) expect(pick(text), text).toBe(3);
  });

  it("none, more than one, another day or time, a no or a change is no pick", () => {
    for (const text of [
      "Monday works", "Friday", "Monday at 10", "Tuesday at 9", "tomorrow at 9", "Monday at 9 PM", // none, or no weekday and hour
      "Monday at 9 or Tuesday?", "Monday at 9 or 12?", "the first one or the second", "Monday at 9, Friday at 4", "the first one, Monday at 9", // more
      "Not Monday at 9", "Monday at 9 doesn't work", "No, Monday at 9 is too early", "Monday at 9 can't work", // a no
      "Can we move it to Monday at 9 instead?", "Something later than Monday at 9", "Monday at 9 next week", "the weekend", // a change
      "Give me a second", "First, how much is it?", "This is my first time calling", "Hi, my water heater is banging",
      // EN832 I1: a question is never a pick
      "Is Monday at 9 still open?", "Monday at 9?", "the first one?",
      // EN832 C1: the review's table; every word but the time, the place and the address must be a yes or filler word or a service's
      "Monday at 9 is bad", "Monday at 9 is too early", "Monday at 9 is impossible", "Monday at 9 is a problem", "Monday at 9 sucks", "Monday at 9 sounds terrible",
      "I cant do Monday at 9", "I cannot do Monday at 9", "Monday at 9 wont work", "Monday at 9 doesnt work", "I'm busy Monday at 9", "I work Monday at 9",
      "Skip Monday at 9", "Forget Monday at 9", "Hold off on Monday at 9", "Anything before Monday at 9?", "Anything after Monday at 12", "Call me back Monday at 9",
      "I'll call you back Monday at 9", "Remind me Monday at 9", "Probably Monday at 9 but let me check with my wife", "Monday at 9 maybe",
      "Hmm, Monday at 9? Let me think about it", "the first one sounds terrible", "the first one is too soon", "Scratch the first one", "I said the first one is bad",
      "the last one is too late", "Monday at 9 Pacific", "Last Monday at 9 it started banging", "next Monday at 9", "after 9 works", "Monday at 9, he's still bleeding",
    ]) expect(pick(text), text).toBeNull();
    expect(pickedSlot("Monday at 9", [], ZONE, SERVICES, NOW)).toBeNull();
    // two offered times alike (two calendars): "Monday at 9" names both, so neither
    expect(pickedSlot("Monday at 9", [OFFER[1]!, OFFER[1]!], ZONE, SERVICES, NOW)).toBeNull();
  });

  it("round 3 (EN831), typed demo only (round 4, EN835 M1): an hour alone, or tomorrow, names the one offered time that has it; 'the first time works' is the first", () => {
    const loose = (text: string) => pickedSlot(text, OFFER, ZONE, SERVICES, NOW, true);
    for (const text of ["9 works", "the 9 o'clock", "9 AM is fine", "at 9.", "The 9 AM one works. I'm at 12 Orchard Lane in Alburtis."]) expect(loose(text), text).toBe(2);
    expect(loose("4 works for me")).toBe(1);
    expect(loose("The first time works for me")).toBe(1);
    // two offered times at 9: an hour alone names neither
    expect(pickedSlot("9 works", [OFFER[1]!, "2026-11-17T14:00:00Z"], ZONE, SERVICES, NOW, true)).toBeNull();
    // tomorrow is Saturday the 14th by date: a Saturday a week on is not tomorrow
    const SAT = ["2026-11-14T14:00:00Z", "2026-11-16T14:00:00Z", "2026-11-21T19:00:00Z"]; // Sat 14th 9 AM, Mon 9 AM, Sat 21st 2 PM
    expect(pickedSlot("tomorrow works", SAT, ZONE, SERVICES, NOW, true)).toBe(1);
    expect(pickedSlot("tomorrow at 9", SAT, ZONE, SERVICES, NOW, true)).toBe(1);
    expect(pickedSlot("tomorrow at 2", SAT, ZONE, SERVICES, NOW, true)).toBeNull();
    expect(pickedSlot("tomorrow", [SAT[0]!, "2026-11-14T19:00:00Z"], ZONE, SERVICES, NOW, true)).toBeNull(); // two tomorrow
    for (const text of ["tomorrow", "the last time you came out it broke", "my first time calling", "9 or 12", "the day after tomorrow", "9 is bad"])
      expect(loose(text), text).toBeNull();
    // voice (no codeTimes) keeps round 2's forms: a weekday and an hour, or a place with "one" or alone
    for (const text of ["9 works", "the 9 o'clock", "at 9.", "The first time works for me", "4 works for me"]) expect(pick(text), text).toBeNull();
    expect(pickedSlot("tomorrow works", SAT, ZONE, SERVICES, NOW)).toBeNull();
    expect(pickedSlot("tomorrow at 9", SAT, ZONE, SERVICES, NOW)).toBeNull();
    for (const text of ["Monday at 9", "the first one", "second"]) expect([pick(text), loose(text)], text).toEqual([pick(text), pick(text)]);
    expect(pick("the second one, 9 works")).toBe(2); // a place with its hour, as round 2 read it
  });

  it("lineAddress: a street address said in the pick line, its times set aside; none without a house number in digits and a road", () => {
    expect(lineAddress("Monday at 9 works. I'm at 12 Orchard Lane in Alburtis.")).toBe("12 Orchard Lane in Alburtis");
    expect(lineAddress("Monday at 9, 12 Oak Drive, Alburtis")).toBe("12 Oak Drive, Alburtis");
    expect(lineAddress("Yes, the first one, at 405 Elm St apt 2")).toBe("405 Elm St apt 2");
    for (const text of ["Monday at 9 works", "Monday at 9, call me at 610 555 0100", "Monday at 9, I'm on Orchard Lane", "the second one, twelve Oak Drive", "Monday at 9 please"])
      expect(lineAddress(text), text).toBeNull();
     // EN832 I2: never the tail of a card, phone or SSN number (no digits right before the house number), and nothing from a line holding a
    // card, an SSN or a card word (addressProblem on the whole line)
    for (const text of ["Monday at 9, 4242 4242 Main Street", "Monday at 9, my number is 610 555 0100 and I'm on Elm Street", "Monday at 9. My SSN is 123 45 6789 Main Street",
      "4242 4242 Main Street", "610 555 0100 and I'm on Elm Street", "Monday at 9, my visa ends 4242, 12 Oak Lane"]) expect(lineAddress(text), text).toBeNull();
    expect(lineAddress("1600 Pennsylvania Avenue")).toBe("1600 Pennsylvania Avenue");
    // EN832 M3: no split after a road or unit short form, or inside an email (whose link then refuses the address)
    expect(lineAddress("12 Main St. Apt 4")).toBe("12 Main St. Apt 4");
    expect(lineAddress("Monday at 9 works. I'm at 12 Main St. Apt 4.")).toBe("12 Main St. Apt 4");
    expect(lineAddress("Monday at 9, 12 Oak Ln, email me at a@b.com")).toBeNull();
  });
});

// DS-8 round 3 (EN831): a line asking for a visit, which the typed demo's code answers with find_times itself
describe("asksForVisit and visitDay (DS-8 round 3)", () => {
  it("a visit asked for: book, schedule, an appointment, someone to come, a visit, next week or a day", () => {
    for (const text of ["Hi, can someone come look at my water heater next week? It's making a banging noise.", "My furnace is making a loud noise, can someone come out?",
      "I'd like to book a visit", "Can I schedule a tune-up?", "I need an appointment", "Can you send someone Tuesday?", "No, just book a visit", "Is Monday possible?",
      "Can a tech come by tomorrow?", "How much is it? Can someone come out Monday?",
      // round 4 (EN835 I2): a day name with possible, available or work(s)
      "Does Monday work?", "Is Tuesday available?", "Do you have anything available tomorrow?", "My furnace is still making noise, can someone come out?",
    ]) expect(asksForVisit(text), text).toBe(true);
  });

  it("never a question about hours or prices alone, a no, or an appointment the caller already has", () => {
    for (const text of ["What are your hours on Monday?", "Are you open next week?", "Are you closed Friday?", "What's your schedule like?", "How much is a visit?",
      "What does a visit cost on Saturday?", "I don't need an appointment", "I need to cancel my appointment", "Can I reschedule?", "When is my appointment?",
      "I need a tune-up", "My furnace is making a noise", "Do you fix boilers?",
      // round 4 (EN835 I2): a no without its apostrophe, an appointment the caller has, a cancel, a working-hours question, a day in passing
      "I dont want an appointment", "Nah I dont need anyone today", "I have a visit booked for Monday", "I have an appointment Monday", "Is my tech still coming Monday?",
      "Can you confirm my Monday visit?", "I'd like a cancellation for Monday", "Please call off Monday", "Are you guys working Saturday?", "Is anyone working Saturday, is a visit possible?",
      "My tech came Monday and it's still broken", "Monday it started banging", "I'm busy Monday", "Tomorrow I have a meeting", "Thanks, have a good Friday",
    ]) expect(asksForVisit(text), text).toBe(false);
  });

  it("visitDay: the day asked for, from today (Friday 2026-11-13); next week is the coming Monday; none without a day", () => {
    const day = (text: string) => visitDay(text, "2026-11-13");
    expect(day("next week")).toBe("2026-11-16");
    expect(day("Can someone come Tuesday?")).toBe("2026-11-17");
    expect(day("Friday")).toBe("2026-11-13"); // today is the soonest Friday
    expect(day("tomorrow")).toBe("2026-11-14");
    expect(day("Tuesday next week")).toBe("2026-11-17");
    expect(day("next Friday")).toBe("2026-11-20");
    expect(day("Wednesday or Thursday")).toBe("2026-11-18");
    expect(visitDay("next week", "2026-11-15")).toBe("2026-11-16"); // a Sunday: tomorrow
    expect(visitDay("next week", "2026-11-16")).toBe("2026-11-23"); // a Monday: a week on
    for (const text of ["Can someone come out?", "today please"]) expect(day(text), text).toBeNull();
  });
});
