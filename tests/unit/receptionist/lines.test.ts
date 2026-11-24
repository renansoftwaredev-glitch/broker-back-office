import { describe, expect, it } from "vitest";
import { wordProblem } from "@/lib/receptionist/checks";
import { FEE_LABELS, LINES, spokenTime, withoutFee } from "@/lib/receptionist/lines";

// Task RXa-2 (spec rx-receptionist-spec.md §16.2, §19): every fixed line passes the receptionist's word checks, and says the spec's words.
// Task DS-1 (demo spec §4.2, EN808): the one exception is the fee line, which holds an amount (and only that; it is said only when the demo
// driver sets Context.fee).

const business = "Harbor Air";
const flags = [true, false];
// every line: the fixed ones, and each line made by a function with each of its choices (a new function line must be added here)
const every = (): string[] => [
  ...Object.values(LINES).flatMap((line) => (typeof line === "string" ? [line as string] : [])),
  ...flags.flatMap((record) => flags.flatMap((emergencies) => flags.map((lawFirm) => LINES.notice(business, { record, emergencies, lawFirm })))),
  LINES.opener(null),
  LINES.opener("Ana"),
  LINES.person(business),
  LINES.ai(business),
  LINES.card(true),
  LINES.card(false),
  LINES.price(true),
  LINES.price(false),
  LINES.deposit(true),
  LINES.deposit(false),
  LINES.goodbye(business),
  LINES.times(["Tuesday at 9 AM", "Tuesday at 2 PM", "Wednesday at 10 AM"]),
  LINES.otherTimes(["Tuesday at 2 PM", "Wednesday at 10 AM"]), // DS-10 (C554)
  LINES.otherTimes(["Tuesday at 2 PM"]),
  LINES.readBack("Tuesday at 9 AM", "Furnace tune-up"),
  LINES.readBack("Tuesday at 9 AM", "Furnace tune-up", "the farm on Route Nine"), // fix round 5 (EN569): with the address the booking carries
  LINES.booked("Tuesday at 9 AM"),
];
const MADE = ["notice", "opener", "person", "ai", "price", "feeQuote", "deposit", "card", "goodbye", "times", "otherTimes", "readBack", "booked"];
// the only line with an amount, kept out of every() (DS-1)
const feeLines = () => [LINES.feeQuote({ cents: 8_900, label: "diagnostic" }), LINES.feeQuote({ cents: 8_950, label: "trip" })];

it("every line made by a function is in the list checked", () => {
  expect(Object.entries(LINES).flatMap(([name, line]) => (typeof line === "function" ? [name] : []))).toEqual(MADE);
});

describe("the fixed lines", () => {
  it("each passes claimProblems and holds no tool word, vendor, bot, amount or link", () => {
    const lines = every();
    expect(lines.length).toBeGreaterThan(40);
    for (const line of lines) expect(wordProblem(line, business), line).toBeNull();
  });

  it("the notice: recorded and written down, automated, not a person, a person at any time; the law-firm line and key 1 when on", () => {
    expect(LINES.notice(business, { record: true, emergencies: false, lawFirm: false })).toBe(
      "Thanks for calling Harbor Air. This call is recorded and written down. I'm Harbor Air's automated assistant, not a person. You can ask for a person at any time.",
    );
    expect(LINES.notice(business, { record: false, emergencies: true, lawFirm: true })).toBe(
      "Thanks for calling Harbor Air. This call is written down. I'm Harbor Air's automated assistant, not a person. I'm not a lawyer and can't give legal advice. You can ask for a person at any time. If this is an emergency, press 1.",
    );
  });

  it('"Is this AI?" gets Yes and "Are you a real person?" gets No, naming the business (EN514 Q4); both offer a person (DS-1)', () => {
    expect(LINES.ai(business)).toBe("Yes, I'm Harbor Air's automated assistant, not a person. I can get you a person if you'd like.");
    expect(LINES.person(business)).toBe("No, I'm Harbor Air's automated assistant, not a person. I can get you a person if you'd like.");
  });

  it("no line says a price (EN514 Q2); the fee line has no amount", () => {
    expect(LINES.price(true)).toBe("I can't give prices on the phone. I can text you our booking page, which shows them.");
    // m7 (EN528): with no text allowed for this caller, no text is offered; the team follows up
    expect(LINES.price(false)).toBe("I can't give prices on the phone. I'll pass your question to the team, and they'll follow up.");
    expect(LINES.deposit(true)).toBe("That visit is booked on our booking page. I can text you the link.");
    expect(LINES.deposit(false)).toBe("That visit is booked on our booking page. I'll pass your request to the team, and they'll follow up.");
    expect(LINES.fee).toBe("There is a fee for this visit.");
    expect(every().some((line) => /\d+\s*(?:dollars?|cents?)|\$\d/.test(line))).toBe(false);
  });

  it("the fee line is the one exception: its amount from Context.fee, and no other word problem (DS-1, EN808)", () => {
    expect(feeLines()).toEqual([
      "Our diagnostic fee is $89. The technician prices the repair once they've seen it. Want me to find a time?",
      "Our trip fee is $89.50. The technician prices the repair once they've seen it. Want me to find a time?",
    ]);
    for (const line of feeLines()) {
      expect(wordProblem(line, business), line).toBe("amount");
      expect(wordProblem(line.replace(/\$[\d.]+/, "the usual"), business), line).toBeNull();
    }
  });

  // fix round 2 (EN815 Minor 4, C522): a fee label added later must not let its amount reach the model
  it("the model's copy of the fee line holds no amount, for every fee label the code knows", () => {
    expect(FEE_LABELS.length).toBeGreaterThan(0);
    for (const label of FEE_LABELS)
      for (const cents of [8_900, 8_950, 125_000, 100_000_000]) {
        const line = withoutFee(LINES.feeQuote({ cents, label }));
        expect(line, `${label} ${cents}`).not.toMatch(/[$\d]/);
        expect(line).toBe(`There is a ${label} fee for the visit. The technician prices the repair once they've seen it. Want me to find a time?`);
      }
  });

  it("the urgent offer and the gas line say the demo spec's words (DS-1, EN808)", () => {
    expect(LINES.urgentOffer).toBe("That sounds urgent. I can put you through to our on-call team now. Should I?");
    expect(LINES.gas).toBe("If you smell gas or a carbon monoxide alarm is going off, hang up now, leave the building, and call 911 or the gas company from outside.");
  });

  it("code reads times aloud in the business's zone", () => {
    const now = new Date("2026-11-02T15:00:00Z");
    expect(spokenTime("2026-11-03T15:00:00Z", "America/Chicago", now)).toBe("Tuesday at 9 AM");
    expect(spokenTime("2026-11-03T20:30:00Z", "America/Chicago", now)).toBe("Tuesday at 2:30 PM");
    expect(spokenTime("2026-11-10T16:00:00Z", "America/Chicago", now)).toBe("Tuesday, November 10 at 10 AM");
    expect(LINES.times(["Tuesday at 9 AM", "Tuesday at 2 PM", "Wednesday at 10 AM"])).toBe("I have Tuesday at 9 AM, Tuesday at 2 PM, or Wednesday at 10 AM.");
    expect(LINES.times(["Tuesday at 9 AM", "Tuesday at 2 PM"])).toBe("I have Tuesday at 9 AM or Tuesday at 2 PM.");
    // DS-10 (C554): the typed demo's other times after a no to the read-back
    expect(LINES.otherTimes(["Tuesday at 2 PM", "Wednesday at 10 AM"])).toBe("No problem. I also have Tuesday at 2 PM or Wednesday at 10 AM. Would one of those work?");
    expect(LINES.otherTimes(["Tuesday at 2 PM"])).toBe("No problem. I also have Tuesday at 2 PM. Would that work?");
    expect(LINES.times(["Tuesday at 9 AM"])).toBe("I have Tuesday at 9 AM.");
    expect(LINES.readBack("Tuesday at 9 AM", "Furnace tune-up")).toBe("That's Tuesday at 9 AM for your Furnace tune-up. Should I book it?");
    // DS-9 fix round 1 (EN846 M5): a name that starts with "your" is not doubled
    expect(LINES.readBack("Tuesday at 9 AM", "Your first visit")).toBe("That's Tuesday at 9 AM for Your first visit. Should I book it?");
    expect(LINES.readBack("Tuesday at 9 AM", "your AC check", "12 Main Street")).toBe("That's Tuesday at 9 AM for your AC check, at 12 Main Street. Should I book it?");
  });
});
