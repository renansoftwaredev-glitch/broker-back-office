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
  it("percent and % off, APR, discounts, specials, offers, deals, complimentary, bucks, cents, financing, lenders, payment plans, in their usual forms", () => {
    for (const text of [
      "15% off duct cleaning", "0% for a year", "Save 10 percent", "a percentage of the bill", "ten per cent", "0% APR for 18 months", "what's the apr?",
      "Half off your second unit", "half-off Fridays", "senior discounts", "Any discount?", "discounted visits", "Spring special", "Any specials going on?",
      "a limited-time offer", "Any offers this month?", "The offer ends soon.", "great deals", "Is there a deal?", "Your first inspection is complimentary.",
      "That's about ninety bucks.", "a buck", "50 cents", "Can the job be financed?", "We finance new systems.", "financial help", "our lending partners",
      "Do you work with lenders?", "a lender", "Ask about payment plans.", "a payment plan", "Use the coupon.", "a promo code", "our spring promotion", "mail-in rebates",
    ])
      expect(moneyTerms(text), text).toBe(true);
  });
  it("not the verb offer after its subject or helper, deal with, or other words", () => {
    for (const text of [
      "We offer boiler repair.", "Do you offer gutter cleaning?", "We also offer duct cleaning.", "They offered to come back.", "We are proud to offer same-day visits.",
      "We deal with every brand.", "Should I clear space around the unit?", "Our specialist will call.", "We specialize in boilers.", "April showers", "The apron is in the van.",
      "Vincent will be there.", "a decent unit", "Thanks so much",
    ])
      expect(moneyTerms(text), text).toBe(false);
  });
  it("accepted on the safe side: special anywhere, Apr as April, Bucks County", () => {
    for (const text of ["a special request", "Open Apr 5", "We serve Bucks County."]) expect(moneyTerms(text), text).toBe(true);
  });
  it("touchesTopic holds them: a customer's text hands over before any AI call, and a reply that holds one is a topic", () => {
    for (const text of ["Do you have any specials going on?", "Do you give senior discounts?", "Do you work with lenders?", "Can the job be financed?", "Is the first inspection complimentary?"])
      expect([text, beforeCall({ burst: [text], autoToday: 0 })]).toEqual([text, "topic"]);
    for (const reply of ["Yes! 15% off duct cleaning through the end of May.", "Yes, we offer senior and military discounts.", "We work with several lenders, so most jobs can be financed.",
      "Your first inspection is complimentary.", "Half off your second unit this spring.", "We offer 0% APR for 18 months on new systems.", "That's about ninety bucks."])
      expect([reply, replyProblem(reply, "Contact: Hi")]).toEqual([reply, "topic"]);
    expect(beforeCall({ burst: ["Do you offer gutter cleaning?"], autoToday: 0 })).toBeNull();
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
