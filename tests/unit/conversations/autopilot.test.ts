import { describe, expect, it } from "vitest";
import {
  AUTO_PER_DAY,
  asksForPerson,
  beforeCall,
  HANDOVER_WORDS,
  moneyTerms,
  pauseOf,
  pausedWords,
  replyProblem,
  sourceWords,
  SETTLE_SECONDS,
  STAFF_PAUSE_MS,
  touchesTopic,
  UNLOCK_AT,
  unlockWords,
  VISIT,
  withoutName,
} from "@/lib/conversations/autopilot-rules";
import { autoRequestId } from "@/lib/conversations/autopilot";

// Task R4c-2 (EN354): when Auto-pilot hands a conversation to a person instead of answering, when it is paused there, and the unlock words.

describe("the numbers [A]", () => {
  it("are EN354's", () => {
    expect({ AUTO_PER_DAY, SETTLE_SECONDS, STAFF_PAUSE_MS, UNLOCK_AT }).toEqual({ AUTO_PER_DAY: 3, SETTLE_SECONDS: 60, STAFF_PAUSE_MS: 24 * 3_600_000, UNLOCK_AT: 20 });
  });
});

describe("asksForPerson", () => {
  it("hears a person, a human, an agent, a manager, a call", () => {
    for (const text of ["Can I talk to a real person?", "HUMAN please", "I want an agent", "let me speak to the manager", "Just call me", "can someone call me back", "Is there a representative?", "talk to someone"])
      expect(asksForPerson(text), text).toBe(true);
  });
  it("not ordinary questions", () => {
    for (const text of ["Thursday works", "Should I clear space around the unit?", "personal question: is the unit loud?", "calling it a day, thanks"]) expect(asksForPerson(text), text).toBe(false);
  });
});

describe("touchesTopic", () => {
  it("money, prices, payments, funding and credit hand over", () => {
    for (const text of ["How much is it?", "what's the price", "Any fees?", "Can I pay by card", "I need a refund", "$50 ok?", "Do you offer financing", "my credit score", "a loan", "funding for my business", "the invoice", "what does it cost", "give me a quote", "an estimate please"])
      expect(touchesTopic(text), text).toBe(true);
  });
  it("other words do not", () => {
    for (const text of ["Thursday works", "Should I clear space?", "Thanks so much", "the unit is loud"]) expect(touchesTopic(text), text).toBe(false);
  });
  // review m4: the common money phrasings, and a reply's "free" price claims
  it("the common ways money comes up hand over too", () => {
    for (const text of ["Is it expensive?", "Is there a cheaper option?", "I can't afford a new unit", "Is it affordable?", "What are your rates?", "How many dollars?", "My budget is tight", "Can I pay cash?"])
      expect(touchesTopic(text), text).toBe(true);
    for (const text of ["The first visit is free.", "We do it for free.", "The check is free of charge.", "There is no charge for that.", "We can look at no cost."])
      expect(touchesTopic(text), text).toBe(true);
  });
  it("but feel free, accurate and separate do not", () => {
    for (const text of ["Feel free to text us anytime.", "The reading was accurate.", "Two separate units.", "We are free to come Thursday."]) expect(touchesTopic(text), text).toBe(false);
    // re-review r1-8 (R13): a reply that says "feel free to" is no price claim
    expect(replyProblem("Feel free to text us a photo of the unit.", "Contact: Hi")).toBeNull();
  });
});

// Ruling EN584 (RXc-4 review C1): the one money and offer test every check shares (Auto-pilot's burst and replies, the receptionist's
// sentences and caller turns through voiceTopic, what the knowledge keeps)
describe("moneyTerms: money and offer terms, shared by every check", () => {
  it("percent and % off, APR, discounts, specials, offers, deals, complimentary, financing, lenders, payment plans, in their usual forms", () => {
    for (const text of [
      "15% off duct cleaning", "0% for a year", "Save 10 percent", "a percentage of the bill", "ten per cent", "0% APR for 18 months", "what's the apr?",
      "Half off your second unit", "half-off Fridays", "senior discounts", "Any discount?", "discounted visits", "Spring special", "Any specials going on?",
      "a limited-time offer", "Any offers this month?", "The offer ends soon.", "great deals", "Is there a deal?", "Your first inspection is complimentary.",
      "Can the job be financed?", "We finance new systems.", "financial help", "our lending partners",
      "Do you work with lenders?", "a lender", "Ask about payment plans.", "a payment plan", "Use the coupon.", "a promo code", "our spring promotion", "mail-in rebates",
    ])
      expect(moneyTerms(text), text).toBe(true);
  });
  // Fix round 2 (Ruling EN588, re-check 1 B1): credit and funding wording, and more offers
  it("interest, installments, zero down, tax credits, funds, deposits, BOGO, save and savings, sale, waive, bonus, gift cards, cashback", () => {
    for (const text of [
      "No interest if paid in full within 12 months.", "Deferred interest for 12 months on new systems.", "Monthly installments are available.", "Zero down on new systems.",
      "Nothing down on new systems.", "New heat pumps qualify for federal tax credits.", "We help get your project funded.", "Funds are available for new systems.",
      "We take deposits on large installs.", "BOGO tune-ups this spring.", "Two for one tune-ups all spring.", "Save 50 on a tune-up.", "Members save on every repair.",
      "Join our club for big savings.", "Our spring sale is on.", "Get 20 off your first visit.", "We'll waive the service call.", "Get a bonus filter with every tune-up.",
      "Get a gift card with every install.", "Ask about cashback on installs.", "Get a great deal with every tune-up.", "Can I get it funded?", "Do you do tax credits?",
      "Do you have any sales?", "Ask about this month's offers.", "Is it on special?", "special financing", "our offers",
      // each alternative's own case (mutants B1g, B1k, B2c, B2f)
      "Interest-free for a year.", "What are your interest rates?", "You save when you join.", "Customers save all year.", "Offer valid through May.", "Offers end Friday.",
      "Get a special price today.", "We have special rates for seniors.",
    ])
      expect(moneyTerms(text), text).toBe(true);
  });
  // Fix round 2 (EN588 B2): "offer" counts only as a noun, "special" only in its offer senses, and "bucks" or "cents" only as an amount (AMOUNT
  // and SPOKEN_AMOUNT hold "ninety bucks" and "50 cents")
  it("not the verb offer, plain special, Bucks County, deal with after its subject, interest, install, save you a trip, mineral deposits, or other words", () => {
    for (const text of [
      "We offer boiler repair.", "Do you offer gutter cleaning?", "We also offer duct cleaning.", "They offered to come back.", "We are proud to offer same-day visits.",
      "Do you guys offer duct cleaning?", "Does your company offer drain cleaning?", "Is drain cleaning offered?", "We don't offer roofing.",
      "Knows Heating offers boiler repair and AC tune-ups across Tampa.", "Our company offers 24/7 emergency service.", "Our team offers same-day service.", "our service offerings",
      "Is there anything special I need to do before you come?", "Nothing special is needed, just clear the area around the unit.", "No special tools are needed before a visit.",
      "a special request", "We serve Bucks County.", "I'm in Bucks County, do you come out here?",
      "We deal with every brand.", "Thanks for your interest!", "We install new systems.", "That will save you a trip.", "Flushing removes mineral deposits.",
      "Should I clear space around the unit?", "Our specialist will call.", "We specialize in boilers.", "April showers", "The apron is in the van.",
      "Vincent will be there.", "a decent unit", "Thanks so much",
    ])
      expect(moneyTerms(text), text).toBe(false);
  });
  it("accepted on the safe side: Apr as April, % anywhere, deal outside deal with", () => {
    for (const text of ["Open Apr 5", "I'm 100% sure it's the compressor.", "no big deal"]) expect(moneyTerms(text), text).toBe(true);
  });
  // Fix round 2 (EN588 R1): the business's own name is taken out first, as wordProblem does
  it("the business's own name is not a money term", () => {
    expect(moneyTerms("Thanks for texting Discount Plumbing!", "Discount Plumbing")).toBe(false);
    expect(moneyTerms("Thanks for texting Discount Plumbing!")).toBe(true);
    expect(touchesTopic("Is this Special Touch Cleaning's number?", "Special Touch Cleaning")).toBe(false);
    expect(touchesTopic("Special Touch Cleaning has spring specials.", "Special Touch Cleaning")).toBe(true);
    expect(beforeCall({ burst: ["Is this Discount Plumbing?"], autoToday: 0, business: "Discount Plumbing" })).toBeNull();
    expect(beforeCall({ burst: ["Is this Discount Plumbing?"], autoToday: 0 })).toBe("topic");
  });
  // Fix round 3 (Ruling EN589, re-check 2 K2): the name is taken out only as whole words, so a short name never hides a word that holds it
  it("a short business name never hides a money word that holds it", () => {
    for (const [business, text] of [["Fin", "Yes, we offer financing."], ["Fin", "Do you offer financing?"], ["Edit", "We take all credit cards."], ["Lo", "A loan can cover it."],
      ["Pro", "Any promotions?"], ["Count", "Any discounts?"], ["Rest", "No interest for a year?"]] as const)
      expect([business, text, touchesTopic(text, business)]).toEqual([business, text, true]);
    expect(withoutName("Fin can help with financing.", "Fin")).toBe("  can help with financing.");
    expect(touchesTopic("Fin can help with that.", "Fin")).toBe(false);
    expect(beforeCall({ burst: ["Do you offer financing?"], autoToday: 0, business: "Easy Financing HVAC" })).toBe("topic");
    expect(beforeCall({ burst: ["Hi Easy Financing HVAC, do you take deposits?"], autoToday: 0, business: "Easy Financing HVAC" })).toBe("topic");
    expect(beforeCall({ burst: ["Is this Easy Financing HVAC?"], autoToday: 0, business: "Easy Financing HVAC" })).toBeNull();
  });
  // Fix round 3 (EN589 K1, K3, K4, C372): a payment without "$", the repayment period, down-payment slang, lease and approval wording
  it("a monthly payment, the repayment period, little down, rent or lease to own, monthly terms, get approved, pre-approved", () => {
    for (const text of ["As low as 99 a month.", "Only 49 per month.", "Plans from 49 a month.", "Just 39/mo on new systems.", "From 59 monthly.", "Up to 60 months on new systems.",
      "Terms up to 120 months.", "Take up to 5 years to repay.", "Plenty of time to repay.", "You get 18 months to pay.", "Little down, low monthly.", "Low down, low monthly.", "Rent to own is available.", "Lease to own a new system.",
      "Rent-to-own plans.", "Easy monthly terms.", "Get approved in minutes.", "You're pre-approved.", "Preapproved customers welcome.", "Ask about pre-approval.",
      "this month's offers", "Any offers?", "Our offer ends Friday.", "You save when you join.", "You save money on every visit."])
      expect(moneyTerms(text), text).toBe(true);
    for (const text of ["Parts warranty up to 10 years.", "A 10-year parts warranty.", "We service 2 units a month.", "We do about 40 installs a month.", "Most jobs take up to 2 hours.",
      "Filters every 3 months.", "We're a family-owned company that offers heating, cooling and plumbing.", "We're a company that offers same-day service.",
      "Do you know a company that offers duct cleaning?", "These offer the best efficiency.", "Can you save me a spot for Tuesday?", "Could you save me a time tomorrow?",
      "Did you save my info?", "We're an approved installer.", "The city approved the permit.", "Owner-approved parts only."])
      expect(moneyTerms(text), text).toBe(false);
  });
  it("touchesTopic holds them: a customer's text hands over before any AI call, and a reply that holds one is a topic", () => {
    for (const text of ["Do you have any specials going on?", "Do you give senior discounts?", "Do you work with lenders?", "Can the job be financed?", "Is the first inspection complimentary?",
      "Can I get it funded?", "Do you do tax credits?"])
      expect([text, beforeCall({ burst: [text], autoToday: 0 })]).toEqual([text, "topic"]);
    for (const reply of ["Yes! 15% off duct cleaning through the end of May.", "Yes, we offer senior and military discounts.", "We work with several lenders, so most jobs can be financed.",
      "Your first inspection is complimentary.", "Half off your second unit this spring.", "We offer 0% APR for 18 months on new systems.",
      "No interest if paid in full within 12 months.", "Zero down on new systems.", "Get a great deal with every tune-up."])
      expect([reply, replyProblem(reply, "Contact: Hi")]).toEqual([reply, "topic"]);
    for (const text of ["Do you offer gutter cleaning?", "Do you guys offer duct cleaning?", "Is there anything special I need to do before you come?", "I'm in Bucks County, do you come out here?"])
      expect([text, beforeCall({ burst: [text], autoToday: 0 })]).toEqual([text, null]);
    for (const reply of ["We don't offer roofing, sorry.", "Nothing special is needed, just clear the area around the unit.", "Yes, we serve all of Bucks County."])
      expect([reply, replyProblem(reply, "Contact: Hi")]).toEqual([reply, null]);
  });
});

describe("beforeCall", () => {
  it("a person first, then a topic, then the day's limit; else none", () => {
    expect(beforeCall({ burst: ["How much?", "Can I talk to a person"], autoToday: 0 })).toBe("person");
    expect(beforeCall({ burst: ["Hi", "How much is it?"], autoToday: 3 })).toBe("topic");
    expect(beforeCall({ burst: ["Thanks!"], autoToday: 3 })).toBe("limit");
    expect(beforeCall({ burst: ["Thanks!"], autoToday: 2 })).toBeNull();
  });
});

describe("replyProblem", () => {
  const thread = "Contact: Can you come Thursday?\nTeam: Your visit is Thursday between 8 and 10 am.";
  it("a day or time the thread does not hold is unsure", () => {
    expect(replyProblem("See you Thursday between 8 and 10 am.", thread)).toBeNull();
    expect(replyProblem("See you Friday.", thread)).toBe("unsure");
    expect(replyProblem("We can come at 3pm.", thread)).toBe("unsure");
    expect(replyProblem("We can come at 3:30 PM.", thread)).toBe("unsure");
    expect(replyProblem("How about December 3?", thread)).toBe("unsure");
    expect(replyProblem("See you tomorrow.", thread)).toBe("unsure");
  });
  it("money or funding in the reply hands over", () => {
    expect(replyProblem("The price depends on the unit.", thread)).toBe("topic");
  });
  // Ruling EN584 (RXc-4 review M1): a day name in the plural is a day too, never taken from the hours
  it("a plural day name the thread does not hold is unsure", () => {
    const hours = "Open now, until 5:00 PM today. Hours (America/Chicago): Monday 8:00 AM to 5:00 PM; Saturday closed; Sunday closed.";
    for (const reply of ["We're closed on Sundays.", "We're closed on Saturdays and Sundays.", "A technician can come out on Saturdays."]) {
      expect([reply, replyProblem(reply, thread)]).toEqual([reply, "unsure"]);
      expect([reply, replyProblem(reply, thread, hours)]).toEqual([reply, "unsure"]);
      // even hours words that hold the plural: a day name is never taken from the hours (mutant D2)
      expect([reply, replyProblem(reply, thread, "Hours: closed Saturdays and Sundays.")]).toEqual([reply, "unsure"]);
    }
    expect(replyProblem("Yes, Thursdays work.", "Contact: Do Thursdays work?")).toBeNull();
  });
  // review m3: relative times count too; the business's own hours are held for times, never for days
  it("a relative time the thread does not hold is unsure", () => {
    for (const reply of ["A technician can come by this afternoon.", "We can be there in an hour.", "See you at noon.", "We'll call you today.", "How about this weekend?", "Back in 20 minutes."])
      expect(replyProblem(reply, thread), reply).toBe("unsure");
  });
  it("the business's own hours count as held for times, not for days", () => {
    const hours = "Open now, until 5:00 PM today. Hours (America/Chicago): Monday 8:00 AM to 5:00 PM; Friday 8:00 AM to 5:00 PM; Sunday closed.";
    expect(replyProblem("We're open until 5:00 PM today.", thread, hours)).toBeNull();
    expect(replyProblem("We open at 8:00 AM on Thursday.", thread, hours)).toBeNull();
    expect(replyProblem("See you Friday.", thread, hours)).toBe("unsure");
    expect(replyProblem("We're open until 5:00 PM today.", thread)).toBe("unsure");
  });
  // re-review r1-1: an hours time is held only where the reply states the hours as hours; a promised visit at that time hands over
  it("a visit promised at an opening time is unsure; the same time stated as hours is held", () => {
    const hours = "Open now, until 5:00 PM today. Hours (America/Chicago): Monday 8:00 AM to 5:00 PM; Friday 8:00 AM to 5:00 PM; Sunday closed.";
    for (const reply of ["A technician can be there at 8:00 AM.", "We can come today at 5:00 PM.", "We open at 8:00 AM, and a technician can come then.", "See you at 8:00 AM today."])
      expect(replyProblem(reply, thread, hours), reply).toBe("unsure");
    expect(replyProblem("Our hours are 8:00 AM to 5:00 PM.", thread, hours)).toBeNull();
    expect(replyProblem("We close at 5:00 PM today. Thanks for asking!", thread, hours)).toBeNull();
    // a time the thread itself holds is still fine for a visit
    expect(replyProblem("See you Thursday between 8 and 10 am.", thread, hours)).toBeNull();
  });
  // Task RXa-2 (spec rx §8.3, NI8): the receptionist passes its own topic test; Auto-pilot's default stays touchesTopic
  it("takes the topic test as a parameter, touchesTopic by default", () => {
    expect(replyProblem("The estimate is free.", thread)).toBe("topic");
    expect(replyProblem("The estimate is free.", thread, "", () => false)).toBeNull();
    expect(replyProblem("Thanks for calling.", thread, "", () => true)).toBe("topic");
    expect(replyProblem("See you Friday.", thread, "", () => false)).toBe("unsure");
  });
  // C178 (RXa-2, NI8): a visit promised as sending someone out, heading over or swinging by is never an hours statement; VISIT feeds only
  // this rule, so a sentence about a visit with no day or time passes
  it("a visit promised in other words at an opening time is unsure; a visit with no time passes", () => {
    const hours = "Open now, until 5:00 PM today. Hours (America/Chicago): Monday 8:00 AM to 5:00 PM; Friday 8:00 AM to 5:00 PM; Sunday closed.";
    for (const reply of ["We open at 8:00 AM and can send someone out.", "We open at 8:00 AM and can head over.", "We open at 8:00 AM, so we can swing by."])
      expect(replyProblem(reply, thread, hours), reply).toBe("unsure");
    expect(VISIT.test("Would you like to book a visit?")).toBe(true);
    expect(replyProblem("Would you like to book a visit?", thread, hours)).toBeNull();
  });
});

describe("pauseOf", () => {
  const now = new Date("2026-10-19T20:00:00Z");
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  it("a pause by a person holds until turned back on", () => {
    expect(pauseOf({ aiPause: "paused", aiPausedAt: ago(100), lastStaffAt: ago(1), now })).toBe("paused");
  });
  it("a handover holds until a team member replies, then that reply's 24 hours", () => {
    expect(pauseOf({ aiPause: "person", aiPausedAt: ago(50), lastStaffAt: null, now })).toBe("handover");
    expect(pauseOf({ aiPause: "person", aiPausedAt: ago(50), lastStaffAt: ago(60), now })).toBe("handover");
    expect(pauseOf({ aiPause: "person", aiPausedAt: ago(50), lastStaffAt: ago(2), now })).toBe("staff");
    expect(pauseOf({ aiPause: "person", aiPausedAt: ago(50), lastStaffAt: ago(30), now })).toBeNull();
  });
  it("a team member's reply pauses it for 24 hours", () => {
    expect(pauseOf({ aiPause: null, aiPausedAt: null, lastStaffAt: ago(23.9), now })).toBe("staff");
    expect(pauseOf({ aiPause: null, aiPausedAt: null, lastStaffAt: ago(24.1), now })).toBeNull();
    expect(pauseOf({ aiPause: null, aiPausedAt: null, lastStaffAt: null, now })).toBeNull();
  });
});

describe("words and ids", () => {
  it("says the count toward the unlock", () => {
    expect(unlockWords(14)).toBe("14 of 20 suggested replies sent");
    expect(unlockWords(1)).toBe("1 of 20 suggested replies sent");
  });
  it("has words for every handover reason, none naming a tool", () => {
    for (const reason of ["person", "unsure", "checks", "limit", "topic", "used_up"] as const) expect(HANDOVER_WORDS[reason]).toMatch(/^[a-z]/);
    expect(Object.values(HANDOVER_WORDS).join(" ")).not.toMatch(/claude|anthropic|haiku|model/i);
  });
  it("one request id per newest text, so a retry never sends twice", () => {
    expect(autoRequestId(7, 42)).toBe(autoRequestId(7, 42));
    expect(autoRequestId(7, 42)).not.toBe(autoRequestId(7, 43));
    expect(autoRequestId(7, 42)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});

describe("what the thread shows staff", () => {
  it("says what an auto reply used, in words", () => {
    expect(sourceWords({ keys: ["thread.messages", "contact.first_name", "stage.name", "business.name", "business.hours"], messages: [3, 2, 1] }, "Ann")).toEqual([
      "The last 3 messages in this conversation",
      "Ann's first name",
      "The deal's stage",
      "The business's name",
      "The business hours",
    ]);
    expect(sourceWords({ keys: ["thread.messages"], messages: [1] }, null)).toEqual(["The last message in this conversation"]);
    // Task RXc-4: the receptionist's knowledge (Settings, Receptionist knowledge)
    expect(sourceWords({ keys: ["thread.messages", "business.knowledge"], messages: [1] }, null)).toEqual(["The last message in this conversation", "The receptionist's knowledge"]);
    expect(sourceWords(null, "Ann")).toEqual([]);
    expect(sourceWords({ keys: ["unknown.key"], messages: [] }, "Ann")).toEqual([]);
  });
  it("says why it is paused here", () => {
    expect(pausedWords("paused", "paused", "Ann")).toBe("Auto-pilot is paused in this conversation. Turn it back on from More.");
    expect(pausedWords("handover", "person", "Ann")).toBe(
      "Auto-pilot handed this conversation to a person: the contact asked for a person. A task is waiting, and Ann has the tag Needs a person. It stays paused until a team member replies, then 24 hours more, or turn it back on from More.",
    );
    expect(pausedWords("staff", null, "Ann")).toBe("Auto-pilot is paused here for 24 hours after a team member's reply.");
  });
});
