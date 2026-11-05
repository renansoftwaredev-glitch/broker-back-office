import { describe, expect, it } from "vitest";
import { wordProblem } from "@/lib/receptionist/checks";
import { LINES, spokenTime } from "@/lib/receptionist/lines";

// Task RXa-2 (spec rx-receptionist-spec.md §16.2, §19): every fixed line passes the receptionist's word checks, and says the spec's words.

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
  LINES.readBack("Tuesday at 9 AM", "Furnace tune-up"),
  LINES.readBack("Tuesday at 9 AM", "Furnace tune-up", "the farm on Route Nine"), // fix round 5 (EN569): with the address the booking carries
  LINES.booked("Tuesday at 9 AM"),
];
const MADE = ["notice", "opener", "person", "ai", "price", "deposit", "card", "goodbye", "times", "readBack", "booked"];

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

  it('"Is this AI?" gets Yes and "Are you a real person?" gets No, naming the business (EN514 Q4)', () => {
    expect(LINES.ai(business)).toBe("Yes, I'm Harbor Air's automated assistant, not a person.");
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

  it("code reads times aloud in the business's zone", () => {
    const now = new Date("2026-11-02T15:00:00Z");
    expect(spokenTime("2026-11-03T15:00:00Z", "America/Chicago", now)).toBe("Tuesday at 9 AM");
    expect(spokenTime("2026-11-03T20:30:00Z", "America/Chicago", now)).toBe("Tuesday at 2:30 PM");
    expect(spokenTime("2026-11-10T16:00:00Z", "America/Chicago", now)).toBe("Tuesday, November 10 at 10 AM");
    expect(LINES.times(["Tuesday at 9 AM", "Tuesday at 2 PM", "Wednesday at 10 AM"])).toBe("I have Tuesday at 9 AM, Tuesday at 2 PM, or Wednesday at 10 AM.");
    expect(LINES.times(["Tuesday at 9 AM", "Tuesday at 2 PM"])).toBe("I have Tuesday at 9 AM or Tuesday at 2 PM.");
    expect(LINES.times(["Tuesday at 9 AM"])).toBe("I have Tuesday at 9 AM.");
    expect(LINES.readBack("Tuesday at 9 AM", "Furnace tune-up")).toBe("That's Tuesday at 9 AM for Furnace tune-up. Should I book it?");
  });
});
