import { expect, test } from "vitest";
import { callRefusal, callStateWords, cellE164, MY_CALLS_WORDS, OUTCOMES, outcomeLocked, outcomeOffered, placedWords } from "@/lib/calls/words";
import { maskPhone } from "@/lib/contacts/phone";
import { claimProblems } from "@/lib/funding/claims";

// Task R4b-1: the rules and words of calls out (ring-my-phone), their outcomes and each person's My calls settings. The outcome rules are
// call_outcome_set's (calls_outbound.test.sql): five outcomes, offered on a call made or answered, changeable for 15 minutes after the first.

test("five outcomes, in the order the buttons show them", () => {
  expect(OUTCOMES.map((o) => [o.key, o.words])).toEqual([
    ["connected", "Connected"],
    ["left_voicemail", "Left voicemail"],
    ["no_answer", "No answer"],
    ["wrong_number", "Wrong number"],
    ["booked", "Booked"],
  ]);
});

test("an outcome is offered on a call made, or one in that was answered, never on a missed call", () => {
  expect(outcomeOffered({ direction: "out", answered: null })).toBe(true);
  expect(outcomeOffered({ direction: "out", answered: false })).toBe(true);
  expect(outcomeOffered({ direction: "in", answered: true })).toBe(true);
  expect(outcomeOffered({ direction: "in", answered: false })).toBe(false);
  expect(outcomeOffered({ direction: "in", answered: null })).toBe(false);
});

test("an outcome can change for 15 minutes after it was first chosen, then it stays", () => {
  const now = new Date("2026-10-17T15:00:00Z");
  expect(outcomeLocked(null, now)).toBe(false);
  expect(outcomeLocked("2026-10-17T14:45:01Z", now)).toBe(false);
  expect(outcomeLocked("2026-10-17T14:45:00Z", now)).toBe(false);
  expect(outcomeLocked("2026-10-17T14:44:59Z", now)).toBe(true);
});

test("a cell is a US or Canada number, stored as E.164", () => {
  expect(cellE164("(312) 555-0190")).toBe("+13125550190");
  expect(cellE164("312.555.0190")).toBe("+13125550190");
  expect(cellE164("+1 416 555 0190")).toBe("+14165550190"); // Toronto
  expect(cellE164("+44 20 7946 0958")).toBeNull(); // another country
  expect(cellE164("555-0190")).toBeNull();
  expect(cellE164("call me")).toBeNull();
});

test("a number in a log keeps its country code and last four digits only", () => {
  expect(maskPhone("+13125550190")).toBe("+1******0190");
  expect(maskPhone("+442079460958")).toBe("+4*******0958");
  expect(maskPhone("12")).toBe("****");
  expect(maskPhone(null)).toBe("none");
});

test("who made a call, in words", () => {
  expect(placedWords({ direction: "out", placedBy: "u1" }, "u1", new Map())).toBe("Outgoing call by you");
  expect(placedWords({ direction: "out", placedBy: "u2" }, "u1", new Map([["u2", "sam@example.com"]]))).toBe("Outgoing call by sam@example.com");
  expect(placedWords({ direction: "out", placedBy: "u3" }, "u1", new Map())).toBe("Outgoing call by someone no longer on this client");
  expect(placedWords({ direction: "out", placedBy: null }, "u1", new Map())).toBe("Outgoing call");
  expect(placedWords({ direction: "in", placedBy: null }, "u1", new Map())).toBe("Incoming call");
});

test("where a call stands, in words", () => {
  const out = (status: string, answered: boolean | null = null) => callStateWords({ direction: "out", status, answered });
  expect([out("demo"), out("ringing_agent"), out("connecting"), out("connecting", true), out("ended", true), out("ended", false), out("not_connected", false)]).toEqual([
    "Demo: not called",
    "starting",
    "connecting",
    "answered",
    "answered",
    "not answered",
    "not connected",
  ]);
  expect([true, false, null].map((answered) => callStateWords({ direction: "in", status: null, answered }))).toEqual(["answered", "not answered", "in progress"]);
});

test("a call the voice gate does not let go says why, in words", () => {
  expect(callRefusal("DND", undefined, "America/Chicago")).toBe("Do not disturb is on for calls to this contact.");
  expect(callRefusal("OPTED_OUT", undefined, "America/Chicago")).toBe("This contact asked not to be called.");
  expect(callRefusal("COUNSEL_HOLD", undefined, "America/Chicago")).toBe("Messages and calls for this business are paused by the owner.");
  expect(callRefusal("CLOSED_DAY", "2026-10-19 05:00:00+00", "America/Chicago")).toBe("Today is a closed day for this business. Calls can start again Mon, Oct 19, 12:00 AM.");
  expect(callRefusal("GATE_ERROR", undefined, "America/Chicago")).toBe("This call cannot start right now. Try again in a few minutes.");
});

test("the words name no provider, promise nothing and pass the claims check", () => {
  const all = [
    ...Object.values(MY_CALLS_WORDS),
    ...OUTCOMES.map((o) => o.words),
    ...["DND", "OPTED_OUT", "COUNSEL_HOLD", "CLOSED_DAY", "GATE_ERROR"].map((code) => callRefusal(code, "2026-10-19 05:00:00+00", "America/Chicago")),
  ];
  expect(MY_CALLS_WORDS.how).toBe("When you press Call, we ring your cell first. Answer, and we connect you to the contact from the business number.");
  for (const words of all) {
    expect(words).not.toMatch(/twilio|\bAI\b|openai|claude/i);
    expect(claimProblems(words), words).toEqual([]);
  }
});
